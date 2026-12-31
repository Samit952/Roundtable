// Programs that end but leave something running that still holds their output:
// a seat, the Chair, the check command, an install, and git.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runShell } from "../chair/check-command.js";
import { claudeChairCall } from "../chair/runner.js";
import { openDb } from "../db/index.js";
import { listRunEvents } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { RunManager } from "../runs/manager.js";
import { leftoversScript } from "./ending.js";
import { runProgram } from "./which.js";

const root = mkdtempSync(path.join(tmpdir(), "rt ending "));
const repo = path.join(root, "Demo Site");
const script = path.join(root, "starts.mjs");
let n = 0;
const isWin = process.platform === "win32";

/**
 * Arguments for a program that says `answer`, leaves a server running with its output, and
 * ends. The server's id is in `pidFile`. On Windows a server that isn't on its own ends by
 * itself with a program made in Node, so there it always is. `stays`: how long the program
 * goes on after that (ms).
 */
function leaves(answer: string, own = false, stays = 0): { args: string[]; pidFile: string } {
  const pidFile = path.join(root, `left-${n++}`);
  return { args: [script, pidFile, answer, own || isWin ? "own" : "", String(stays)], pidFile };
}
const pidIn = (file: string) => Number(readFileSync(file, "utf8"));
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // A killed process whose parent is gone may stay listed for a moment.
  return process.platform !== "linux" || !/\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
}
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 400 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
}
async function timed<T>(p: Promise<T>): Promise<{ value: T; ms: number }> {
  const from = Date.now();
  const value = await p;
  return { value, ms: Date.now() - from };
}
const quoted = (args: string[]) => [process.execPath, ...args].map((a) => `"${a}"`).join(" ");
const RESULT = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.", num_turns: 1 });

beforeAll(() => {
  writeFileSync(
    script,
    `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
const [, , pidFile, answer, own, stays] = process.argv;
const left = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "inherit"], detached: own === "own" });
writeFileSync(pidFile, String(left.pid));
console.log(answer);
if (answer === "wait") setInterval(() => {}, 1000);
else setTimeout(() => process.exit(0), Number(stays));`,
  );
  for (const args of [["init", "-q", "-b", "main", repo], ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init"]]) spawnSync("git", args);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.concurrent("a program that leaves something running", () => {
  it("is done: a check command, with its result kept and the leftover ended", async () => {
    // Long enough for a look at who started whom, also on a busy PC: on Windows nothing else says so afterwards.
    const { args, pidFile } = leaves("3 tests passed", false, isWin ? 15_000 : 0);
    const { value, ms } = await timed(runShell(quoted(args), root, { timeoutMs: 60_000 }));
    expect(value).toMatchObject({ passed: true, code: 0, timedOut: false });
    expect(value.output).toContain("3 tests passed");
    expect(value.output).toContain("still running");
    expect(ms).toBeLessThan(isWin ? 50_000 : 15_000);
    expect(await gone(pidIn(pidFile))).toBe(true);
  });

  it("is done: the Chair", async () => {
    const { args } = leaves(RESULT);
    const call = claudeChairCall(() => ({ file: process.execPath, prefixArgs: args }));
    const { value, ms } = await timed(call({ input: "x", model: "opus", cwd: root, timeoutMs: 60_000 }));
    expect(value).toEqual({ ok: true, text: "Done." });
    expect(ms).toBeLessThan(15_000);
  });

  it("is done: a program like git, whose own helpers may stay", async () => {
    const { args, pidFile } = leaves("fetched");
    const { value, ms } = await timed(runProgram(process.execPath, args, { timeoutMs: 60_000 }));
    expect(value).toMatchObject({ code: 0, timedOut: false });
    expect(ms).toBeLessThan(15_000);
    const pid = pidIn(pidFile);
    expect(alive(pid)).toBe(true);
    process.kill(pid, "SIGKILL");
  });

  it("is done: a seat, whose task goes on", async () => {
    const db = openDb(":memory:");
    const { args, pidFile } = leaves(RESULT);
    const runs = new RunManager(db, new EventBus(), { dataDir: path.join(root, "data"), findClaude: () => ({ file: process.execPath, prefixArgs: args }), findAgy: () => null, findCodex: () => null, publishDelayMs: 5 });
    const tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
    const task = createTask(db, { tableId, title: "Work", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    const { run } = runs.start(task.id);
    const { ms } = await timed(runs.whenDone(task.id));
    expect(ms).toBeLessThan(20_000);
    expect(getTask(db, task.id)?.state).toBe("needs_you");
    expect(listRunEvents(db, run.id).map((e) => ("text" in e ? e.text : "")).join("\n")).toContain("still running. Roundtable ended it");
    expect(await gone(pidIn(pidFile))).toBe(true);
    db.close();
  });

  it("stops at once when asked, also after the program itself has ended", async () => {
    const { args, pidFile } = leaves("bye", true);
    const abort = new AbortController();
    const running = runShell(quoted(args), root, { timeoutMs: 60_000, signal: abort.signal });
    await vi.waitFor(() => expect(readFileSync(pidFile, "utf8")).not.toBe(""), { timeout: 60_000 });
    // It ends right after it wrote that, and then its output gets three seconds.
    await new Promise((r) => setTimeout(r, 400));
    abort.abort();
    expect((await timed(running)).ms).toBeLessThan(2000);
    if (alive(pidIn(pidFile))) process.kill(pidIn(pidFile), "SIGKILL");
  });

  it("ends at the time limit with everything it started", async () => {
    const { args, pidFile } = leaves("wait");
    const { value, ms } = await timed(runShell(quoted(args), root, { timeoutMs: isWin ? 6000 : 1500 }));
    expect(value).toMatchObject({ passed: false, timedOut: true });
    expect(ms).toBeLessThan(isWin ? 20_000 : 10_000);
    expect(await gone(pidIn(pidFile))).toBe(true);
  });
});

describe("ending leftovers on Windows", () => {
  it("looks only at children of that program, made while it ran", () => {
    const text = leftoversScript(4242, 1_000_000, 1_005_000);
    expect(text).toContain('"ParentProcessId=4242"');
    expect(text).toContain("$t -ge 999000 -and $t -le 1005050");
  });

  it.runIf(process.platform !== "win32")("leaves other programs alone", async () => {
    const mine = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const { args } = leaves("ok");
    await runShell(quoted(args), root, { timeoutMs: 60_000 });
    expect(alive(mine.pid as number)).toBe(true);
    mine.kill("SIGKILL");
  });
});
