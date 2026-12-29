// Runs cut off by a restart, a stop or a sleep: what still runs, what is picked up and
// what isn't. Real git and real processes, with a scripted seat.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runShell } from "../chair/check-command.js";
import { createRun, getRun, listRunEvents, listRuns, setRunPid, setTaskWorktree } from "../db/runs.js";
import { exists } from "../system/processes.js";
import { git, world } from "../world.kit.js";
import { RunManager } from "./manager.js";
import { FIXED_PROMPT } from "./task-files.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
const started: ChildProcess[] = [];
afterEach(() => {
  for (const p of started.splice(0)) p.kill("SIGKILL");
  w.close();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !what(); i++) await sleep(20);
  if (!what()) throw new Error("timed out");
}
const lines = (runId: number) => listRunEvents(w.db, runId).map((e) => ("text" in e ? e.text : "")).join("\n");

/** A program that waits, as a crash of Roundtable leaves one behind. */
function program(...args: string[]): number {
  const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", ...args], { stdio: "ignore", detached: true });
  started.push(p);
  return p.pid as number;
}
/** A run that was going when Roundtable stopped, with this program as its AI. */
function cutOff(title: string, pid: number, at = new Date().toISOString()): { id: number; runId: number } {
  const id = w.task(title).id;
  const folder = path.join(w.root, `folder ${id}`);
  mkdirSync(folder);
  setTaskWorktree(w.db, id, folder, `rt/${id}`);
  w.db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").run(id);
  const run = createRun(w.db, { taskId: id, seat: "claude", round: 1 });
  setRunPid(w.db, run.id, pid, at);
  return { id, runId: run.id };
}

describe("an AI that still works after Roundtable was closed", () => {
  it("is ended before its task is picked up; any other program with the number stays", () => {
    w = world();
    const ai = program("-p", FIXED_PROMPT);
    const other = program("my own server");
    const later = program("-p", FIXED_PROMPT);
    const a = cutOff("Old AI", ai);
    const b = cutOff("Number of another program", other);
    const c = cutOff("Number used again", later, new Date(Date.now() - 3_600_000).toISOString());
    const recovered = w.runs.recover();
    expect(recovered.map((r) => [r.taskId, r.blocked])).toEqual([[a.id, undefined], [b.id, undefined], [c.id, undefined]]);
    expect([ai, other, later].map(exists)).toEqual([false, true, true]);
    expect(lines(a.runId)).toMatch(/Claude Code was still working from before Roundtable stopped\. Roundtable ended it\./);
    expect(lines(b.runId)).not.toMatch(/still working/);
  });

  it("isn't joined by a second one when Roundtable can't tell what still runs", () => {
    w = world();
    const pid = program("-p", FIXED_PROMPT);
    const { id, runId } = cutOff("Can't tell", pid);
    const runs = new RunManager(w.db, w.bus, { dataDir: w.dataDir, listProcesses: () => null });
    expect(runs.resumeAfterRestart(runs.recover())).toBe(0);
    expect(exists(pid)).toBe(true);
    expect(w.get(id).state).toBe("failed");
    expect(lines(runId)).toMatch(new RegExp(`Not picking it back up: the program from before may still be working in the task's folder \\(process ${pid}\\)`));
  });
});

describe("Stop", () => {
  it("still counts when Roundtable is closed before the run has ended", async () => {
    w = world();
    const id = w.task("Stopped").id;
    await w.run(id, 'put("a.txt", "a");');
    // The next run is still getting its folder ready.
    w.starter.start(id);
    const runId = w.get(id).runId ?? 0;
    expect(w.starter.stop(id)).toBe(true);
    const next = new RunManager(w.db, w.bus, { dataDir: w.dataDir });
    expect(next.recover()).toEqual([]);
    expect(getRun(w.db, runId)?.status).toBe("stopped");
    expect(w.get(id).state).toBe("failed");
    await w.runs.whenDone(id);
    expect(listRuns(w.db, id)).toHaveLength(2);
  });

  it("holds the work back when it comes while the finished work is being saved", async () => {
    w = world();
    const hook = path.join(w.repo, ".git", "hooks", "pre-commit");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\necho x > "${w.root.replace(/\\/g, "/")}/saving"\nsleep 1\n`);
    chmodSync(hook, 0o755);
    const id = w.task("Too late").id;
    w.seat('put("page.txt", "new");');
    w.starter.start(id);
    await until(() => existsSync(path.join(w.root, "saving")));
    expect(w.starter.stop(id)).toBe(true);
    expect((await w.settle(id)).state).toBe("failed");
    expect(getRun(w.db, w.get(id).runId ?? 0)?.status).toBe("stopped");
    expect(w.asked).toEqual([]);
    expect(w.prs).toEqual([]);
    // What the AI did is kept.
    expect(git(w.folder(id), "show", "HEAD:page.txt")).toBe("new");
  });
});

describe("a server an AI started", () => {
  /** Starts a server that holds none of the AI's output, and writes its number to `file`. */
  const server = (file: string, detached: boolean) => `
    const { spawn } = await import("node:child_process");
    const s = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "server"], { stdio: "ignore", detached: ${detached} });
    s.unref();
    fs.writeFileSync(${JSON.stringify(file)}, String(s.pid));`;
  const gone = (pid: number) => until(() => !exists(pid));

  it("is ended with its run, before the work is checked", async () => {
    for (const detached of [false, true]) {
      w = world();
      const file = path.join(w.root, "server.pid");
      const mine = program("my own server");
      const done = await w.run(w.task("Look at the site").id, `put("a.txt", "a"); ${server(file, detached)}`);
      expect(done.state).toBe("review");
      expect(exists(Number(readFileSync(file, "utf8")))).toBe(false);
      expect(exists(mine)).toBe(true);
      expect(w.log(done.id)).toMatch(detached ? /Ended what Claude Code left running: .*server/ : /A program Claude Code started was still running\. Roundtable ended it/);
      expect(readFileSync(path.join(w.folder(done.id), ".roundtable", "TASK.md"), "utf8")).toMatch(/Stop every server, watcher or other program you start/);
      if (!detached) w.close();
    }
  });

  it("is ended when Roundtable is closed in the middle", async () => {
    w = world();
    const file = path.join(w.root, "server.pid");
    w.seat(`${server(file, true)} await new Promise(() => setInterval(() => {}, 1000));`);
    w.starter.start(w.task("Long").id);
    await until(() => existsSync(file) && readFileSync(file, "utf8") !== "");
    w.runs.shutdown();
    await gone(Number(readFileSync(file, "utf8")));
  });

  it("is ended after a check command that left one", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "rt left "));
    const files = ["a.pid", "b.pid"].map((f) => path.join(root, f));
    writeFileSync(path.join(root, "check.mjs"), `import fs from "node:fs"; ${files.map((f, i) => `{ ${server(f, i === 1)} }`).join(" ")} console.log("ok");`);
    expect(await runShell(`"${process.execPath}" check.mjs`, root, { timeoutMs: 20_000 })).toMatchObject({ passed: true });
    for (const f of files) await gone(Number(readFileSync(f, "utf8")));
    rmSync(root, { recursive: true, force: true });
    w = world();
  });
});
