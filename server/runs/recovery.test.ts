// Runs cut off by a restart, a stop or a sleep: what still runs, what is picked up and
// what isn't. Real git and real processes, with a scripted seat.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runShell } from "../chair/check-command.js";
import { createRun, getRun, listRunEvents, listRuns, runningRuns, setRunPid, setTaskWorktree } from "../db/runs.js";
import { updateTask } from "../db/tasks.js";
import { exists } from "../system/processes.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { git, world } from "../world.kit.js";
import { RunManager } from "./manager.js";
import { endOldPrograms } from "./old-programs.js";
import { FIXED_PROMPT } from "./task-files.js";

let w: ReturnType<typeof world>;
const started: ChildProcess[] = [];
afterEach(() => {
  for (const p of started.splice(0)) p.kill("SIGKILL");
  w.close();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: () => boolean): Promise<void> {
  for (let i = 0; i < 3000 && !what(); i++) await sleep(20);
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

  it("is found on Windows below the cmd.exe that started it, which ends with Roundtable", () => {
    w = world();
    const [ai, other, later] = [program("exec", FIXED_PROMPT), program("my own server"), program("exec", FIXED_PROMPT)];
    const cmd = 3_999_999;
    const { runId } = cutOff("npm's codex.cmd", cmd);
    const at = Date.now();
    const row = (pid: number, startedAt: number, command: string) => ({ pid, parent: cmd, startedAt, command });
    const list = [row(ai, at, `"node.exe" "codex.js" exec "${FIXED_PROMPT}"`), row(other, at, '"node.exe" server.js'), row(later, at + 3_600_000, `"node.exe" "codex.js" exec "${FIXED_PROMPT}"`)];
    expect(endOldPrograms(runningRuns(w.db), () => list, "win32").get(runId)).toBe("ended");
    expect([ai, other, later].map(exists)).toEqual([false, true, true]);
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

describe("an AI that had finished when Roundtable was closed", () => {
  it("isn't run again: its work is committed and checked", async () => {
    w = world();
    const id = w.task("Finished").id;
    await w.run(id, 'put("a.txt", "a");');
    // As it was right after the AI's last words: nothing committed, no note, no check.
    const runId = w.get(id).runId ?? 0;
    git(w.folder(id), "reset", "--mixed", "HEAD~1");
    w.db.prepare("DELETE FROM checks").run();
    w.db.prepare("DELETE FROM notes").run();
    w.db.prepare("DELETE FROM run_outcomes").run();
    w.db.prepare("DELETE FROM run_events WHERE run_id = ? AND id > (SELECT id FROM run_events WHERE run_id = ? AND kind = 'result')").run(runId, runId);
    w.db.prepare("UPDATE runs SET status = 'running', head_sha = NULL, files = '[]', ended_at = NULL WHERE id = ?").run(runId);
    w.db.prepare("UPDATE tasks SET state = 'working', pr_url = NULL WHERE id = ?").run(id);
    const asked = w.asked.length;

    expect(w.runs.resumeAfterRestart(w.runs.recover())).toBe(1);
    expect((await w.settle(id)).state).toBe("review");
    expect(listRuns(w.db, id)).toHaveLength(1);
    expect(listRuns(w.db, id)[0]).toMatchObject({ status: "finished", files: [{ path: "a.txt" }], note: "Done." });
    expect(w.asked).toHaveLength(asked + 1);
    expect(git(w.folder(id), "show", "HEAD:a.txt")).toBe("a");
    expect(w.log(id)).toMatch(/Claude Code had finished when Roundtable stopped, so its work is saved and checked now/);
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
    // On Windows one that isn't on its own ends with the program that started it, when that is made in Node.
    for (const detached of process.platform === "win32" ? [true] : [false, true]) {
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
    writeFileSync(path.join(root, "check.mjs"), `import fs from "node:fs"; ${files.map((f, i) => `{ ${server(f, i === 1)} }`).join(" ")} console.log("ok");${process.platform === "win32" ? " setTimeout(() => {}, 15000);" : ""}`);
    expect(await runShell(`"${process.execPath}" check.mjs`, root, { timeoutMs: 120_000 })).toMatchObject({ passed: true });
    // Soon after, not some time later: they could still write in the folder, which is put back next.
    await sleep(500);
    for (const f of files) expect(exists(Number(readFileSync(f, "utf8")))).toBe(false);
    rmSync(root, { recursive: true, force: true });
    w = world();
  });
});

describe("a run that was cut off goes on where it was", () => {
  /** Notes how the seat was started, then does `js`. */
  const noted = (js: string) => `fs.appendFileSync(${JSON.stringify(path.join(w.root, "calls.jsonl"))}, JSON.stringify({ args: process.argv.slice(2), task }) + "\\n");\n${js}`;
  const calls = () =>
    readFileSync(path.join(w.root, "calls.jsonl"), "utf8").trim().split("\n").map((l) => {
      const c = JSON.parse(l) as { args: string[]; task: string };
      const at = (flag: string) => (c.args.includes(flag) ? c.args[c.args.indexOf(flag) + 1] : null);
      return { task: c.task, resumed: at("--resume"), model: at("--model"), effort: at("--effort") };
    });
  const fails = (text: string) => `console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: ${JSON.stringify(text)}, num_turns: 1 })); process.exit(1);`;

  it("a later round that fails isn't run again from the start, and Retry resumes its session", async () => {
    w = world();
    const id = w.task("Rounds").id;
    await w.run(id, noted('put("a.txt", "a");'));
    w.seat(noted(fails("API Error: 529 Overloaded")));
    await w.checks.feedback(id, "Make it blue");
    expect((await w.settle(id)).state).toBe("failed");
    expect(calls()).toHaveLength(2);
    expect(w.log(id)).not.toMatch(/Couldn't resume/);

    expect((await w.run(id, noted('put("a.txt", "blue");'))).state).toBe("review");
    const last = calls().at(-1);
    expect(last?.resumed).toBe("s1");
    expect(last?.task).toMatch(/## You were interrupted[\s\S]*Make it blue/);
    expect(w.log(id)).toMatch(/The last run was cut off, so this one goes on where it left off/);
  });

  it("a session that breaks off twice is left, and another AI is told that work has begun", async () => {
    const seat = path.join(tmpdir(), "unused");
    w = world({ runs: { findCodex: () => ({ file: process.execPath, prefixArgs: [path.join(w.root, "seat.mjs"), seat] }) } });
    const id = w.task("Stuck").id;
    for (let i = 0; i < 3; i++) await w.run(id, noted(fails("Something odd")));
    expect(calls().map((c) => c.resumed)).toEqual([null, "s1", null]);
    expect(calls()[2]?.task).toMatch(/You were interrupted/);
    w.db.prepare("UPDATE tasks SET seat = 'codex' WHERE id = ?").run(id);
    await w.run(id, noted(""));
    expect(calls()[3]?.task).toMatch(/## Work on this has begun\nAnother AI started on this task/);
    expect(calls()[3]?.task).not.toMatch(/You were interrupted/);
  });

  it("goes on in its session after a usage limit", async () => {
    w = world();
    const usage = new UsageService(w.db, w.bus, { readAgy: () => Promise.resolve(null), codexSessionsDir: null });
    const limits = new LimitService(w.db, w.bus, usage, { intervalMs: 0 });
    w.runs.setLimitHook((taskId, s, text) => limits.runFailed(taskId, s, text));
    const id = w.task("Limited").id;
    expect((await w.run(id, noted(`put("half.txt", "half"); ${fails("You've hit your session limit")}`))).state).toBe("waiting_for_limit");
    limits.setOut("claude", null);
    expect((await w.run(id, noted(""))).state).toBe("review");
    expect(calls()[1]).toMatchObject({ resumed: "s1", task: expect.stringContaining("You were interrupted") as string });
  });

  it("knows a limit from any line of the error output", async () => {
    w = world();
    const heard: string[] = [];
    w.runs.setLimitHook((_task, _seat, text) => (heard.push(text), null));
    const id = w.task("Long error").id;
    await w.run(id, `for (let i = 0; i < 250; i++) console.error("note " + i); console.error("Error: usage limit reached. Try again in 3 hours."); console.error("  at a (x.js:1)\\n  at b (x.js:2)\\n  at c (x.js:3)"); await new Promise((r) => setTimeout(r, 50)); process.exit(1);`);
    expect(heard).toEqual([expect.stringContaining("usage limit reached. Try again in 3 hours.")]);
    expect(w.log(id)).toMatch(/Last output: at a \(x\.js:1\) at b \(x\.js:2\) at c \(x\.js:3\)/);
  });

  it("after a sleep, waits for the internet and tries once more", async () => {
    w = world({ runs: { pickupWaitMs: 400 } });
    const id = w.task("Sleepy").id;
    w.seat(noted(`await new Promise((r) => setTimeout(r, 300)); if (!fs.existsSync(${JSON.stringify(path.join(w.root, "online"))})) { ${fails("API Error: Connection error.")} }`));
    w.starter.start(id);
    await until(() => existsSync(path.join(w.root, "calls.jsonl")));
    w.runs.noteWake();
    await until(() => listRuns(w.db, id).length === 2 && listRuns(w.db, id)[0]?.status === "failed");
    writeFileSync(path.join(w.root, "online"), "");
    await until(() => w.get(id).state === "review");
    expect(calls()).toHaveLength(3);
    expect(w.log(id)).toMatch(/maybe because the internet isn't back yet/);
  });

  it("tries once more after a restart too, when Roundtable was closed while it waited", async () => {
    w = world({ runs: { pickupWaitMs: 60_000 } });
    const ids = ["Sleepy", "Taken back"].map((t) => w.task(t).id);
    w.seat(noted(`await new Promise((r) => setTimeout(r, 300)); ${fails("API Error: Connection error.")}`));
    for (const id of ids) {
      w.starter.start(id);
      await until(() => listRuns(w.db, id)[0]?.sessionId === "s1");
      w.runs.noteWake();
      await until(() => w.log(id).includes("tries once more"));
      await w.settle(id);
    }
    const [id = 0, moved = 0] = ids;
    w.db.prepare("UPDATE tasks SET state = 'todo' WHERE id = ?").run(moved);
    w.runs.shutdown();
    w.seat(noted(""));
    const recovered = w.runs.recover();
    expect(recovered.map((r) => r.taskId)).toEqual([id]);
    expect(w.runs.resumeAfterRestart(recovered)).toBe(1);
    await until(() => listRuns(w.db, id).length === 3 && w.get(id).state === "review");
    expect(w.get(moved).state).toBe("todo");
    expect(w.runs.recover()).toEqual([]);
  });

  it("uses the model you set before you sent feedback", async () => {
    w = world();
    const id = w.task("Better model").id;
    await w.run(id, noted('put("a.txt", "a");'));
    const first = calls()[0];
    w.seat(noted(""));
    await w.checks.feedback(id, "Again");
    await w.settle(id);
    expect(calls()[1]).toMatchObject({ model: first?.model, effort: first?.effort });
    updateTask(w.db, id, { model: "claude-opus-4-6", effort: "high" });
    await w.checks.feedback(id, "And again");
    await w.settle(id);
    expect(calls()[2]).toMatchObject({ resumed: "s1", model: "claude-opus-4-6", effort: "high" });
    updateTask(w.db, id, { effort: "low" });
    await w.checks.feedback(id, "Once more");
    await w.settle(id);
    expect(calls()[3]).toMatchObject({ model: "claude-opus-4-6", effort: "low" });
  });
});

describe("a run that ends the moment the computer wakes up", () => {
  it("is picked up although nothing had noticed the sleep yet", async () => {
    w = world();
    const once = path.join(w.root, "once");
    w.seat(`if (!fs.existsSync(${JSON.stringify(once)})) { fs.writeFileSync(${JSON.stringify(once)}, ""); process.exit(1); }`);
    // Asked when a run ends without finishing: only now it sees the gap.
    let slept = true;
    w.runs.setWakeLook(() => {
      if (slept) w.runs.noteWake();
      slept = false;
    });
    const id = w.task("Slept through").id;
    w.starter.start(id);
    await until(() => listRuns(w.db, id).length === 2);
    expect((await w.settle(id)).state).toBe("review");
    expect(w.db.prepare("SELECT resumed_after FROM runs WHERE task_id = ? ORDER BY id").pluck().all(id)).toEqual([null, "wake"]);
  });
});

describe("a run that goes on after a wake", () => {
  it("gets the whole wait again when the computer sleeps a second time", async () => {
    w = world({ runs: { stallMs: 6_000 } });
    const go = path.join(w.root, "go");
    w.seat(`while (!fs.existsSync(${JSON.stringify(go)})) await new Promise((r) => setTimeout(r, 20)); put("a.txt", "a");`);
    const id = w.task("Thinks long").id;
    w.starter.start(id);
    await until(() => listRuns(w.db, id)[0]?.sessionId === "s1");
    w.runs.noteWake();
    await sleep(4_000);
    w.runs.noteWake();
    await sleep(3_000);
    expect(w.log(id)).not.toMatch(/No output since the computer woke up/);
    writeFileSync(go, "");
    expect((await w.settle(id)).state).toBe("review");
    expect(listRuns(w.db, id)).toHaveLength(1);
  });

  it("is left alone while it prints, also when the clock is set back after the wake", async () => {
    w = world({ runs: { stallMs: 1_500 } });
    const go = path.join(w.root, "go");
    w.seat(`while (!fs.existsSync(${JSON.stringify(go)})) { console.log(JSON.stringify({ type: "system", subtype: "thinking" })); await new Promise((r) => setTimeout(r, 20)); }`);
    const id = w.task("Prints").id;
    w.starter.start(id);
    await until(() => listRuns(w.db, id)[0]?.sessionId === "s1");
    // The clock was ten minutes ahead when it woke up.
    w.runs.noteWake(Date.now() + 600_000);
    await sleep(2_500);
    expect(w.log(id)).not.toMatch(/No output since the computer woke up/);
    writeFileSync(go, "");
    expect((await w.settle(id)).state).toBe("review");
    expect(listRuns(w.db, id)).toHaveLength(1);
  });
});
