// End-to-end runs with real git, in folders whose paths have spaces, and a fake
// `claude` (node replaying recorded output), so no AI usage is spent.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RunEvent, RunInfo, ServerEvent, TaskInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { createRun, getRun, latestNotes, listNotes, listRunEvents, listRuns, taskWorktree } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import { PLAIN_TAIL } from "../seats/agy.js";
import { FIXED_PROMPT } from "./task-files.js";
import { RunError, RunManager, limitEvidence } from "./manager.js";

// Real git and real processes: slower than the unit tests.
vi.setConfig({ testTimeout: 30_000 });

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeClaude = path.join(here, "..", "seats", "fixtures", "fake-claude.mjs");
const fixture = path.join(here, "..", "seats", "fixtures", "claude-add-line.jsonl");
const agyFixture = path.join(here, "..", "seats", "fixtures", "agy-add-line.jsonl");
const codexFixture = path.join(here, "..", "seats", "fixtures", "codex-add-line.jsonl");

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt runs "));
const repo = path.join(root, "Demo Site");
const dataDir = path.join(root, "data dir");
const db = openDb(":memory:");
const bus = new EventBus();
let mode = "replay";
const runs = new RunManager(db, bus, {
  dataDir,
  findClaude: () => ({ file: process.execPath, prefixArgs: [fakeClaude, fixture, mode] }),
  findAgy: () => ({ file: process.execPath, prefixArgs: [fakeClaude, agyFixture, mode] }),
  findCodex: () => ({ file: process.execPath, prefixArgs: [fakeClaude, codexFixture, mode] }),
  publishDelayMs: 5,
});
let tableId = 0;

beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
});

afterAll(() => {
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function newTask(title: string, seat: TaskInfo["seat"] = "claude", extra: { chairFills?: boolean } = {}): TaskInfo {
  return createTask(db, { tableId, title, details: "", seat, acceptance: [], dependsOn: [], ...extra });
}

function events(runId: number): RunEvent[] {
  return listRunEvents(db, runId);
}

/** A run's log lines (status, error, text...). */
function texts(runId: number): (string | null)[] {
  return events(runId).map((e) => ("text" in e ? e.text : null));
}

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("RunManager with Claude Code", () => {
  it("runs a task in a worktree, logs it, saves the note and commits on the rt/ branch", async () => {
    mode = "replay";
    const seen: ServerEvent[] = [];
    const off = bus.subscribe((e) => seen.push(e));
    const task = newTask("Add a line to README");

    const { task: started, run } = runs.start(task.id);
    expect(started.state).toBe("working");
    expect(started.running).toBe(true);
    expect(runs.isActive(task.id)).toBe(true);
    await runs.whenDone(task.id);
    off();

    const done = getTask(db, task.id);
    expect(done).toMatchObject({ state: "needs_you", running: false, runId: run.id, branch: `rt/${task.id}-add-a-line-to-readme` });
    const finished = getRun(db, run.id) as RunInfo;
    expect(finished).toMatchObject({
      status: "finished",
      exitCode: 0,
      sessionId: "3ce7b656-5aaf-4165-8209-0fb2920c763f",
      branch: `rt/${task.id}-add-a-line-to-readme`,
      files: [{ status: "M", path: "README.md" }],
      error: null,
      note: expect.stringContaining("appended the line"),
    });
    expect(finished.summary).toContain("## For the team");

    // The worktree is outside the repo, under the data folder.
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    expect(finished.worktreePath).toBe(wt);

    // The fake claude saw the fixed prompt, the scoped flags, and the task files.
    const seenArgs = JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[]; taskFile: boolean; contextFile: boolean };
    expect(seenArgs.taskFile && seenArgs.contextFile).toBe(true);
    expect(seenArgs.args.slice(0, 2)).toEqual(["-p", FIXED_PROMPT]);
    expect(seenArgs.args).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "Bash(git:*)"]));
    expect(seenArgs.args).not.toContain("--dangerously-skip-permissions");
    expect(readFileSync(path.join(wt, ".roundtable", "TASK.md"), "utf8")).toContain("## For the team");

    // The leftover change is committed on the rt/ branch; .roundtable/ is not.
    const branch = done?.branch ?? "";
    expect(git(repo, "log", "-1", "--format=%s", branch)).toBe("rt(claude): Add a line to README");
    expect(git(repo, "show", `${branch}:README.md`)).toBe("# Demo\nHello from Roundtable.");
    expect(git(repo, "show", "--name-only", "--format=", branch)).toBe("README.md");
    expect(readFileSync(path.join(git(repo, "rev-parse", "--git-common-dir").replace(/^\.git$/, path.join(repo, ".git")), "info", "exclude"), "utf8")).toContain(".roundtable/");

    // The user's own folder is untouched.
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(git(repo, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(readFileSync(path.join(repo, "README.md"), "utf8")).toBe("# Demo\n");

    // The log and the note.
    const log = events(run.id);
    const kinds = log.map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["status", "session", "tool", "tool_result", "rate_limit", "text", "result", "note", "stderr"]));
    expect(log.some((e) => e.kind === "status" && /Committed the leftover changes/.test(e.text))).toBe(true);
    expect(log.some((e) => e.kind === "status" && /has 1 new commit/.test(e.text))).toBe(true);
    const notes = latestNotes(db, tableId);
    expect(notes.at(-1)).toMatchObject({ seat: "claude", taskId: task.id, text: expect.stringContaining("appended the line") });
    expect(listNotes(db, tableId)[0]).toMatchObject({ runId: run.id, taskId: task.id, seat: "claude" });
    expect(seen).toContainEqual({ type: "notes", tableId });

    // The page heard about the task moves and the log.
    expect(seen).toContainEqual({ type: "tasks", tableId });
    expect(seen).toContainEqual({ type: "run", tableId, taskId: task.id, runId: run.id });
  });

  it("stops a run by killing its process tree, then starts again in the same worktree", async () => {
    mode = "hang";
    const task = newTask("Long job");
    const { run } = runs.start(task.id);
    await waitFor(() => events(run.id).some((e) => e.kind === "session"));
    expect(runs.stop(task.id)).toBe(true);
    await runs.whenDone(task.id);

    expect(getRun(db, run.id)?.status).toBe("stopped");
    expect(getTask(db, task.id)).toMatchObject({ state: "failed", running: false });
    expect(events(run.id).at(-1)).toMatchObject({ kind: "status", text: expect.stringContaining("Stopped") });
    expect(runs.stop(task.id)).toBe(false);

    // Failed tasks can start again; the worktree from the first run is reused.
    mode = "replay";
    const again = runs.start(task.id);
    await runs.whenDone(task.id);
    expect(getRun(db, again.run.id)?.status).toBe("finished");
    expect(events(again.run.id).some((e) => e.kind === "status" && /Reusing this task's worktree/.test(e.text))).toBe(true);
    expect(listRuns(db, task.id).map((r) => r.status)).toEqual(["finished", "stopped"]);
  });

  it("starts a finished task again from Needs you, in the same worktree", async () => {
    mode = "replay";
    const task = newTask("Twice over");
    runs.start(task.id);
    await runs.whenDone(task.id);
    expect(getTask(db, task.id)?.state).toBe("needs_you");
    const again = runs.start(task.id);
    expect(again.task.state).toBe("working");
    await runs.whenDone(task.id);
    expect(getTask(db, task.id)?.state).toBe("needs_you");
    expect(events(again.run.id).some((e) => e.kind === "status" && /Reusing this task's worktree/.test(e.text))).toBe(true);
    expect(events(again.run.id).some((e) => e.kind === "status" && /has 2 new commits/.test(e.text))).toBe(true);
  });

  it("writes a short note from the changed files when the reply has no For the team block", async () => {
    mode = "quiet";
    const task = newTask("Quiet change");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);
    mode = "replay";
    expect(getTask(db, task.id)?.state).toBe("needs_you");
    expect(getRun(db, run.id)?.note).toBe(`Finished "Quiet change" on \`rt/${task.id}-quiet-change\` (no "For the team" note). It changed \`README.md\`.`);
    expect(events(run.id).some((e) => e.kind === "status" && /wrote a short one/.test(e.text))).toBe(true);
  });

  it("marks the task Failed when Claude Code reports an error", async () => {
    mode = "fail";
    const task = newTask("Doomed");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);
    expect(getRun(db, run.id)).toMatchObject({ status: "failed", exitCode: 1, error: expect.stringContaining("Something broke") });
    expect(getTask(db, task.id)?.state).toBe("failed");
    expect(events(run.id).at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("error_during_execution") });
  });

  it("hands a failed run's error text to the limit hook and logs its line", async () => {
    mode = "fail";
    const heard: string[] = [];
    runs.setLimitHook((_taskId, seat, text) => {
      heard.push(`${seat}: ${text}`);
      return "Claude Code hit its usage limit. Out until 4:00 PM.";
    });
    const task = newTask("Limited");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);
    runs.setLimitHook(null);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^claude: .*Something broke/s);
    expect(events(run.id).at(-1)).toMatchObject({ kind: "status", text: "Claude Code hit its usage limit. Out until 4:00 PM." });
  });

  it("starts a one-line task with no seat when Claude Code is picked, and clears the Chair tag", async () => {
    mode = "replay";
    const task = newTask("Quick one", null, { chairFills: true });
    expect(() => runs.start(task.id)).toThrow(/Pick a seat/);
    const { task: started } = runs.start(task.id, "claude");
    expect(started).toMatchObject({ seat: "claude", chairFills: false, state: "working" });
    await runs.whenDone(task.id);
  });

  it("refuses what it can't start", () => {
    const checking = newTask("Already checked");
    updateTask(db, checking.id, { state: "working" });
    expect(() => runs.start(checking.id)).toThrow(RunError);
    expect(() => runs.start(99999)).toThrow(/No such task/);
  });

  it("on startup, marks runs cut off by a restart as interrupted and their tasks Failed", () => {
    const task = newTask("Cut off");
    updateTask(db, task.id, { state: "working" });
    const run = createRun(db, { taskId: task.id, seat: "claude", round: 1 });
    const recovered = runs.recover();
    expect(recovered).toEqual([{ taskId: task.id, tableId, runId: run.id, seat: "claude" }]);
    expect(getRun(db, run.id)).toMatchObject({ status: "interrupted", error: expect.stringContaining("Roundtable stopped") });
    expect(getTask(db, task.id)?.state).toBe("failed");
    expect(runs.recover()).toEqual([]);
    // No worktree yet, so there is nothing to pick back up.
    expect(runs.resumeAfterRestart(recovered)).toBe(0);
    expect(texts(run.id).at(-1)).toMatch(/Not picking it back up: it has no worktree/);
  });
});

describe("RunManager picking up interrupted runs (A13)", () => {
  // Each spawn takes the next mode, so a test can make the first run fail and the resumed one finish.
  const modes: string[] = [];
  const resumer = new RunManager(db, bus, {
    dataDir,
    findClaude: () => ({ file: process.execPath, prefixArgs: [fakeClaude, fixture, modes.shift() ?? "replay"] }),
    publishDelayMs: 5,
    stallMs: 80,
  });
  afterAll(() => resumer.shutdown());

  function seen(taskId: number): { args: string[] } {
    const wt = taskWorktree(db, taskId).path as string;
    return JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[] };
  }
  function taskFile(taskId: number): string {
    return readFileSync(path.join(taskWorktree(db, taskId).path as string, ".roundtable", "TASK.md"), "utf8");
  }

  it("after a restart, resumes the seat's session with \"You were interrupted\"", async () => {
    const task = newTask("Picked back up");
    modes.push("fail");
    resumer.start(task.id);
    await resumer.whenDone(task.id);
    expect(getTask(db, task.id)?.state).toBe("failed");
    const session = listRuns(db, task.id)[0]?.sessionId;
    expect(session).toBeTruthy();

    // Roundtable stopped while a second run was going.
    updateTask(db, task.id, { state: "working" });
    const cut = createRun(db, { taskId: task.id, seat: "claude", round: 1 });
    const recovered = resumer.recover();
    expect(recovered.map((r) => r.runId)).toEqual([cut.id]);
    expect(resumer.resumeAfterRestart(recovered)).toBe(1);
    await resumer.whenDone(task.id);

    expect(getTask(db, task.id)?.state).toBe("needs_you");
    expect(seen(task.id).args).toEqual(expect.arrayContaining(["--resume", session as string]));
    expect(taskFile(task.id)).toContain("## You were interrupted\nYou were interrupted. Check the worktree and continue where you left off.");
    expect(texts(cut.id).at(-1)).toBe("Picking it back up in a new run.");
    const latest = listRuns(db, task.id).find((r) => r.id > cut.id) as RunInfo;
    expect(texts(latest.id)).toEqual(expect.arrayContaining([expect.stringContaining("Roundtable stopped while the last run was going")]));
  });

  it("stops after two resumes in a row, and a plain start ends the streak", () => {
    const task = newTask("Keeps getting cut off");
    modes.push("fail");
    resumer.start(task.id);
    return resumer.whenDone(task.id).then(() => {
      expect(resumer.resumable(task.id, "restart")).toEqual({ resume: true });
      createRun(db, { taskId: task.id, seat: "claude", round: 1, resumedAfter: "restart" });
      createRun(db, { taskId: task.id, seat: "claude", round: 1, resumedAfter: "wake" });
      expect(resumer.resumable(task.id, "restart")).toMatchObject({ resume: false, why: expect.stringContaining("2 times in a row") });
      expect(resumer.resumable(task.id, "restart", undefined, true)).toMatchObject({ resume: false, why: "it was stopped" });
      createRun(db, { taskId: task.id, seat: "claude", round: 1 });
      expect(resumer.resumable(task.id, "restart").resume).toBe(true);
    });
  });

  it("after a wake, restarts a run that went quiet", async () => {
    const task = newTask("Quiet after sleep");
    modes.push("hang");
    const { run } = resumer.start(task.id);
    await waitFor(() => getRun(db, run.id)?.sessionId !== null);
    await new Promise((r) => setTimeout(r, 20));
    resumer.noteWake();
    await waitFor(() => getTask(db, task.id)?.state === "needs_you");
    expect(texts(run.id)).toEqual(expect.arrayContaining([expect.stringContaining("No output since the computer woke up"), expect.stringContaining("picks it back up in a new run")]));
    expect(seen(task.id).args).toEqual(expect.arrayContaining(["--resume", getRun(db, run.id)?.sessionId as string]));
    expect(taskFile(task.id)).toContain("You were interrupted");
    // Nothing is learned about the model from a run the sleep cut off.
    expect(db.prepare("SELECT result FROM run_outcomes WHERE run_id = ?").all(run.id)).toEqual([]);
  });

  it("after a wake, gives a run with a tool call still going longer before calling it stuck", async () => {
    const task = newTask("Long test run after sleep");
    modes.push("busy");
    const { run } = resumer.start(task.id);
    await waitFor(() => listRunEvents(db, run.id).some((e) => e.kind === "tool"));
    await new Promise((r) => setTimeout(r, 20));
    resumer.noteWake();
    // Past the 80 ms stall time, well short of 5 times it.
    await new Promise((r) => setTimeout(r, 200));
    expect(resumer.isActive(task.id)).toBe(true);
    expect(texts(run.id).some((t) => t?.includes("No output since the computer woke up"))).toBe(false);
    resumer.stop(task.id);
    await resumer.whenDone(task.id);
  });

  it("after a wake, resumes a run that failed, but never one the user stopped", async () => {
    const task = newTask("Died in its sleep");
    modes.push("fail");
    resumer.start(task.id);
    resumer.noteWake(Date.now() + 1);
    await resumer.whenDone(task.id);
    // In Failed for a moment only, so nobody is told.
    expect(getTask(db, task.id)?.state).toBe("failed");
    expect(resumer.picksUp(task.id)).toBe(true);
    await waitFor(() => getTask(db, task.id)?.state === "needs_you");
    expect(listRuns(db, task.id).map((r) => r.status).sort()).toEqual(["failed", "finished"]);
    expect(resumer.picksUp(task.id)).toBe(false);

    const stopped = newTask("Stopped after sleep");
    modes.push("hang");
    const { run } = resumer.start(stopped.id);
    resumer.noteWake(Date.now() + 1);
    await waitFor(() => getRun(db, run.id)?.sessionId !== null);
    resumer.stop(stopped.id);
    await resumer.whenDone(stopped.id);
    await new Promise((r) => setTimeout(r, 150));
    expect(getTask(db, stopped.id)?.state).toBe("failed");
    expect(listRuns(db, stopped.id)).toHaveLength(1);
  });
});

describe("RunManager with the Antigravity CLI", () => {
  it("runs a task with the settings file, the fixed prompt and the conversation id, and commits on the rt/ branch", async () => {
    mode = "replay";
    const task = newTask("Add an agy line", "agy");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);

    expect(getTask(db, task.id)).toMatchObject({ state: "needs_you", running: false });
    const finished = getRun(db, run.id) as RunInfo;
    expect(finished).toMatchObject({
      status: "finished",
      exitCode: 0,
      seat: "agy",
      sessionId: "b488e917-0533-41fc-9924-87dbda66650c",
      files: [{ status: "M", path: "README.md" }],
      error: null,
      note: expect.stringContaining("Hello from agy"),
    });

    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    const seenArgs = JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[]; taskFile: boolean; contextFile: boolean };
    expect(seenArgs.taskFile && seenArgs.contextFile).toBe(true);
    expect(seenArgs.args.slice(0, 2)).toEqual(["-p", FIXED_PROMPT]);
    expect(seenArgs.args).toEqual(
      expect.arrayContaining(["--output-format", "stream-json", "--mode", "accept-edits", "--settings", ".roundtable/agy-settings.json"]),
    );
    expect(seenArgs.args).not.toContain("--dangerously-skip-permissions");

    // The scoped permissions are in the worktree's settings file, which stays out of git.
    const settings = JSON.parse(readFileSync(path.join(wt, ".roundtable", "agy-settings.json"), "utf8")) as { permissions: { allow: string[]; deny: string[] } };
    expect(settings.permissions.allow).toContain(`command(regex:git( ${PLAIN_TAIL})?)`);
    expect(settings.permissions.deny.join(" ")).toMatch(/git.* push.*git.* stash/);
    expect(git(repo, "show", "--name-only", "--format=", getTask(db, task.id)?.branch ?? "")).toBe("README.md");
    expect(git(repo, "log", "-1", "--format=%s", getTask(db, task.id)?.branch ?? "")).toBe(`rt(agy): Add an agy line`);
    expect(git(repo, "status", "--porcelain")).toBe("");

    const kinds = events(run.id).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["session", "tool", "tool_result", "text", "result", "note", "stderr"]));
    expect(latestNotes(db, tableId).at(-1)).toMatchObject({ seat: "agy", taskId: task.id });

    // Step 8's Done when: agy's CONTEXT.md tells it what Claude Code just did (the note from the first test).
    const context = readFileSync(path.join(wt, ".roundtable", "CONTEXT.md"), "utf8");
    expect(context).toMatch(/- Claude Code \(task \d+\), .* UTC:\n {2}.*appended the line/);
  });

  it("only passes --dangerously-skip-permissions when the table has opted in", async () => {
    mode = "replay";
    db.prepare("UPDATE tables SET skip_permissions = 1 WHERE id = ?").run(tableId);
    try {
      const task = newTask("Opted in", "agy");
      runs.start(task.id);
      await runs.whenDone(task.id);
      const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
      const seenArgs = JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[] };
      expect(seenArgs.args).toContain("--dangerously-skip-permissions");
    } finally {
      db.prepare("UPDATE tables SET skip_permissions = 0 WHERE id = ?").run(tableId);
    }
  });

  it("marks the task Failed when the Antigravity CLI reports an error, and stops it on request", async () => {
    mode = "fail";
    const doomed = newTask("Doomed agy", "agy");
    const { run } = runs.start(doomed.id);
    await runs.whenDone(doomed.id);
    expect(getRun(db, run.id)).toMatchObject({ status: "failed", exitCode: 1, error: expect.stringContaining("Something broke") });
    expect(getTask(db, doomed.id)?.state).toBe("failed");

    mode = "hang";
    const long = newTask("Long agy job", "agy");
    const started = runs.start(long.id);
    await waitFor(() => events(started.run.id).some((e) => e.kind === "session"));
    expect(runs.stop(long.id)).toBe(true);
    await runs.whenDone(long.id);
    expect(getRun(db, started.run.id)?.status).toBe("stopped");
    expect(getTask(db, long.id)?.state).toBe("failed");
  });
});

describe("RunManager with the Codex CLI", () => {
  it("runs codex exec in the sandbox with the fixed prompt, saves the thread id and commits on the rt/ branch", async () => {
    mode = "replay";
    const task = newTask("Add a codex line", "codex");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);

    expect(getTask(db, task.id)).toMatchObject({ state: "needs_you", running: false });
    expect(getRun(db, run.id)).toMatchObject({
      status: "finished",
      seat: "codex",
      sessionId: "0199a213-81c0-7800-8aa1-bbab2a035a53",
      files: [{ status: "M", path: "README.md" }],
      note: expect.stringContaining("README.md has a new line"),
    });
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    const seen = JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[] };
    // Roundtable picked the model and effort for the run; they go before the prompt.
    expect(seen.args).toEqual(["exec", "--json", "--sandbox", "workspace-write", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=low", FIXED_PROMPT]);
    expect(db.prepare("SELECT model, effort FROM runs WHERE id = ?").get(run.id)).toEqual({ model: "gpt-6.2-sol", effort: "low" });
    expect(git(repo, "log", "-1", "--format=%s", getTask(db, task.id)?.branch ?? "")).toBe("rt(codex): Add a codex line");
    expect(events(run.id).map((e) => e.kind)).toEqual(expect.arrayContaining(["session", "tool", "tool_result", "text", "result", "note"]));
  });

  it("a failed turn fails the run with Codex's words", async () => {
    mode = "fail";
    const task = newTask("Codex breaks", "codex");
    const { run } = runs.start(task.id);
    await runs.whenDone(task.id);
    expect(getTask(db, task.id)?.state).toBe("failed");
    expect(getRun(db, run.id)?.error).toMatch(/Codex CLI reported an error \(error\)\. It said: Something broke/);
  });
});

describe("runs API", () => {
  const token = generateToken();
  const app = createApp({ token, hosts: allowedHosts(4545), version: "test", db, bus, runs });
  const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as T };
  };

  it("starts a task made with start: true at once, and says why when it can't", async () => {
    mode = "replay";
    const made = await call<TaskInfo & { startError?: string }>("POST", "/tasks", { tableId, title: "Quick from chat", seat: "claude", chairFills: true, start: true });
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ state: "working", running: true, chairFills: false });
    expect(made.json.startError).toBeUndefined();
    await runs.whenDone(made.json.id);
    expect(getTask(db, made.json.id)?.state).toBe("needs_you");

    // The task is kept even when it can't start: no seat yet, so there is nothing to start.
    const seatless = await call<TaskInfo & { startError?: string }>("POST", "/tasks", { tableId, title: "No seat yet", seat: null, start: true });
    expect(seatless.status).toBe(201);
    expect(seatless.json.state).toBe("todo");
    expect(seatless.json.startError).toMatch(/Pick a seat/);
  });

  it("starts, guards and stops a run, and serves its log", async () => {
    mode = "hang";
    const task = newTask("Over the API", null);
    expect((await call("POST", `/tasks/${task.id}/start`, { seat: "nobody" })).status).toBe(400);
    const started = await call<{ task: TaskInfo; run: RunInfo }>("POST", `/tasks/${task.id}/start`, { seat: "claude" });
    expect(started.status).toBe(202);
    expect((await call("POST", `/tasks/${task.id}/start`)).status).toBe(409);
    // A running task can't be moved or deleted.
    expect((await call("PATCH", `/tasks/${task.id}`, { state: "failed" })).status).toBe(409);
    expect((await call("DELETE", `/tasks/${task.id}`)).status).toBe(409);
    // The seat at work and the check go by the task's seat and text, so those hold until it is done.
    for (const change of [{ seat: "codex" }, { seat: null }, { title: "Something else" }, { details: "More" }, { acceptance: ["New point"] }]) {
      const refused = await call<{ error: string }>("PATCH", `/tasks/${task.id}`, change);
      expect(refused).toMatchObject({ status: 409, json: { error: expect.stringMatching(/once that's done, or stop it first/) as string } });
    }
    expect(getTask(db, task.id)).toMatchObject({ seat: "claude", title: "Over the API", details: "", acceptance: [] });
    // What it waits for, or a model for the next round, can change; the form sends the rest along unchanged.
    expect((await call("PATCH", `/tasks/${task.id}`, { title: "Over the API", details: "", seat: "claude", acceptance: [], model: "opus" })).status).toBe(200);

    await waitFor(() => events(started.json.run.id).some((e) => e.kind === "session"));
    expect((await call("POST", `/tasks/${task.id}/stop`)).status).toBe(200);
    await runs.whenDone(task.id);
    expect((await call("POST", `/tasks/${task.id}/stop`)).status).toBe(409);

    const list = await call<{ runs: RunInfo[] }>("GET", `/tasks/${task.id}/runs`);
    expect(list.json.runs[0]).toMatchObject({ id: started.json.run.id, status: "stopped" });
    const all = await call<{ events: RunEvent[] }>("GET", `/runs/${started.json.run.id}/events`);
    expect(all.json.events.length).toBeGreaterThan(2);
    const second = all.json.events[1]?.id ?? 0;
    const tail = await call<{ events: RunEvent[] }>("GET", `/runs/${started.json.run.id}/events?after=${second}`);
    expect(tail.json.events).toEqual(all.json.events.slice(2));
    expect((await call("GET", "/runs/99999/events")).status).toBe(404);

    const feed = await call<{ notes: { runId: number | null; text: string }[] }>("GET", `/notes?tableId=${tableId}`);
    expect(feed.status).toBe(200);
    expect(feed.json.notes.length).toBeGreaterThan(0);
    expect(feed.json.notes[0]?.text).toContain("appended the line");
    expect((await call("GET", "/notes")).status).toBe(400);
    expect(existsSync(dataDir)).toBe(true);
  });
});

describe("limitEvidence", () => {
  it("passes on the program's errors and a failed result's error", () => {
    expect(limitEvidence("claude", { ok: false, text: "Claude AI usage limit reached|1765555200" }, "")).toContain("usage limit reached");
    expect(limitEvidence("codex", null, "stream error: 429 Too Many Requests")).toContain("429");
  });

  it("goes by the program's own reason, not by what else it printed", () => {
    const failed = { ok: false, text: "stream disconnected before completion" };
    expect(limitEvidence("codex", failed, "FAIL api.test.ts > says rate limit exceeded")).toBe(failed.text);
    // Its words for a limit aren't known, so everything counts.
    expect(limitEvidence("agy", failed, "RESOURCE_EXHAUSTED")).toContain("RESOURCE_EXHAUSTED");
  });

  it("never passes on the seat's words from a result that went fine", () => {
    expect(limitEvidence("claude", { ok: true, text: "Added rate limit handling for 429 Too Many Requests." }, "")).toBe("");
  });
});
