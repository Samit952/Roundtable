// The check loop end to end (Step 9): real git with a local bare repo as origin,
// a fake Claude Code seat, a fake Chair, and a fake `gh`. No usage spent, nothing
// pushed anywhere but a folder in the temp dir.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CheckInfo, TaskInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { listRunEvents } from "../db/runs.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { isRtBranch, parsePrUrl, trimDiff } from "../git/github.js";
import { RunManager } from "../runs/manager.js";
import { makeStarter } from "../runs/starter.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import type { RunResult } from "../system/which.js";
import { CheckLoop, prBody, saysNothingToChange } from "./check.js";
import { checkPrompt } from "./prompts.js";
import { readCheckAnswer } from "./schemas.js";
import { claudeChairCall } from "./runner.js";
import { quickDraft } from "../../shared/chat.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "seats", "fixtures");

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt check "));
const origin = path.join(root, "origin.git");
const repo = path.join(root, "Demo Site");
const dataDir = path.join(root, "data dir");
const db = openDb(":memory:");
const bus = new EventBus();

let answersFile = "";
let scenario = 0;
function answers(list: unknown[]): string {
  const dir = path.join(root, `answers ${scenario++}`);
  mkdirSync(dir, { recursive: true });
  answersFile = path.join(dir, "answers.json");
  writeFileSync(answersFile, JSON.stringify(list));
  return dir;
}
const verdict = (v: unknown) => ({ result: JSON.stringify(v) });

/** A fake gh: records every call; PR #5 is open until `merged` is set (or auto-merge merges it). */
const ghCalls: string[][] = [];
let merged = false;
/** What GitHub says about PR #5 and its checks, for the auto-merge test. */
let mergeableState = "clean";
/** The branch PR #5 was opened for last, and the commit it points at. */
let prBranch = "";
const prHead = () => git(origin, "rev-parse", prBranch);
let ciRuns: { name: string; status: string; conclusion: string | null }[] = [];
const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: "", timedOut: false });
async function fakeGh(args: string[]): Promise<RunResult> {
  ghCalls.push(args);
  const endpoint = args.find((a) => a.startsWith("repos/") || a === "user") ?? "";
  if (endpoint.includes("pulls?state=open")) return ok("[]");
  if (endpoint === "repos/me/demo/pulls") prBranch = (JSON.parse(readFileSync(args[args.indexOf("--input") + 1] ?? "", "utf8")) as { head: string }).head;
  if (endpoint === "repos/me/demo/pulls") return ok(JSON.stringify({ html_url: "https://github.com/me/demo/pull/5", number: 5 }));
  if (endpoint === "user") return ok("me\n");
  if (endpoint.endsWith("requested_reviewers")) return { code: 1, stdout: "", stderr: "Review cannot be requested from pull request author.", timedOut: false };
  if (endpoint === "repos/me/demo/pulls/5") return ok(JSON.stringify({ state: merged ? "closed" : "open", merged, head: { sha: prHead() }, mergeable_state: mergeableState }));
  if (endpoint === "repos/me/demo/pulls/5/merge") {
    merged = true;
    return ok(JSON.stringify({ merged: true, sha: "def5678" }));
  }
  if (endpoint.includes("/reviews?")) return ok("[]");
  if (endpoint.startsWith(`repos/me/demo/commits/${prHead()}/check-runs`)) return ok(JSON.stringify({ total_count: ciRuns.length, check_runs: ciRuns }));
  if (endpoint.startsWith(`repos/me/demo/commits/${prHead()}/status`)) return ok(JSON.stringify({ state: "pending", statuses: [] }));
  return { code: 1, stdout: "", stderr: "unknown", timedOut: false };
}

/** How the fake Claude Code seat behaves: "replay", or "wait" (sets README.md aside). */
let claudeMode = "replay";
const runs = new RunManager(db, bus, {
  dataDir,
  findClaude: () => ({ file: process.execPath, prefixArgs: [path.join(fixtures, "fake-claude.mjs"), path.join(fixtures, "claude-add-line.jsonl"), claudeMode] }),
  // Never the real programs: a test must not spend anyone's usage.
  findAgy: () => null,
  findCodex: () => null,
  publishDelayMs: 5,
});
const checks = new CheckLoop(db, bus, runs, {
  dataDir,
  call: claudeChairCall(() => ({ file: process.execPath, prefixArgs: [path.join(fixtures, "fake-chair.mjs"), answersFile] })),
  gh: (args) => fakeGh(args),
  timeoutMs: 10_000,
});
const starter = makeStarter(runs, checks);
checks.attach(starter);

const token = generateToken();
const app = createApp({ token, hosts: allowedHosts(4545), version: "test", db, bus, runs, checks });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };
async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

let tableId = 0;
beforeAll(() => {
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  // Fails on one line from the seat, and passes on two: so main is fine, round 1 fails and round 2 passes.
  writeFileSync(path.join(repo, "check.mjs"), 'import { readFileSync } from "node:fs";\nconst n = readFileSync("README.md", "utf8").split("Hello from Roundtable.").length - 1;\nconsole.log(`hello lines: ${n}`);\nprocess.exit(n !== 1 ? 0 : 1);\n');
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  tableId = createTable(db, { root: repo, githubRepo: "me/demo", baseBranch: "main" }, "Demo Site").table.id;
});

afterAll(() => {
  checks.shutdown();
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function newTask(title: string, extra: Partial<{ acceptance: string[] }> = {}): TaskInfo {
  return createTask(db, { tableId, title, details: "Add the hello line.", seat: "claude", acceptance: extra.acceptance ?? ["README has the hello line"], dependsOn: [] });
}

/** Waits until the task is out of Working and Checking, with nothing running. */
async function settle(taskId: number): Promise<TaskInfo> {
  const until = Date.now() + 90_000;
  for (;;) {
    await runs.whenDone(taskId);
    await checks.whenDone(taskId);
    const t = getTask(db, taskId);
    if (t && t.state !== "working" && t.state !== "checking" && !runs.isActive(taskId) && !checks.isChecking(taskId)) return t;
    if (Date.now() > until) throw new Error(`still ${t?.state}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function logText(runId: number): string {
  return listRunEvents(db, runId)
    .map((e) => ("text" in e ? e.text : ""))
    .join("\n");
}

describe("the check loop", () => {
  it("fails round 1 on the check command, resumes the same session with feedback, passes round 2, opens a PR, and moves to Done once merged", async () => {
    updateTable(db, tableId, { checkCommand: "node check.mjs", checker: "chair", maxRounds: 3 });
    const dir = answers([verdict({ pass: false, problems: ["The check command fails"], feedback_for_seat: "Add one more hello line." }), verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = newTask("Hello twice");
    runs.start(task.id);
    const done = await settle(task.id);

    expect(done).toMatchObject({ state: "review", round: 2, prUrl: "https://github.com/me/demo/pull/5" });
    const history = checks.checks(task.id);
    expect(history.map((c) => [c.round, c.commandPassed, c.pass])).toEqual([
      [2, true, true],
      [1, false, false],
    ]);
    expect(history[1]?.commandOutput).toContain("hello lines: 1");

    // Round 2 resumed the same session, with the feedback in TASK.md.
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    const seen = JSON.parse(readFileSync(path.join(wt, ".roundtable", "seen.json"), "utf8")) as { args: string[] };
    expect(seen.args).toEqual(expect.arrayContaining(["--resume", "3ce7b656-5aaf-4165-8209-0fb2920c763f"]));
    expect(readFileSync(path.join(wt, ".roundtable", "TASK.md"), "utf8")).toMatch(/Feedback from the last check[\s\S]*Add one more hello line[\s\S]*The check command fails/);

    // The Chair saw the task, the failing command and the diff; secrets and git steps aside.
    const first = JSON.parse(readFileSync(path.join(dir, "call-0.json"), "utf8")) as { input: string; args: string[] };
    expect(first.input).toContain("README has the hello line");
    expect(first.input).toContain("`node check.mjs` FAILED");
    expect(first.input).toContain("+Hello from Roundtable.");
    expect(first.args).toEqual(expect.arrayContaining(["--model", "sonnet", "--tools", ""]));
    expect(first.input).not.toContain("What you asked for last time");
    // Round 2's check is told what round 1 asked for, so it checks that and doesn't move the goalposts.
    const second = JSON.parse(readFileSync(path.join(dir, "call-1.json"), "utf8")) as { input: string };
    expect(second.input).toMatch(/What you asked for last time \(round 1\)\n- The check command fails\n\nAdd one more hello line\./);

    // The branch went to origin (only the rt/ branch), and the PR was opened from a file.
    const branch = done.branch ?? "";
    expect(git(origin, "branch", "--list", branch)).toContain(branch);
    expect(git(origin, "log", "-1", "--format=%s", "main")).toBe("init");
    const create = ghCalls.find((a) => a.includes("repos/me/demo/pulls") && a.includes("POST")) ?? [];
    const prFile = create[create.indexOf("--input") + 1] ?? "";
    const pr = JSON.parse(readFileSync(prFile, "utf8")) as { title: string; head: string; base: string; body: string };
    expect(pr).toMatchObject({ title: "Hello twice", head: branch, base: "main" });
    expect(pr.body).toContain("Made with [Roundtable]");
    expect(logText(done.runId ?? 0)).toMatch(/doesn't let you request your own review/);

    // Not merged yet: stays in Review. Merged: Done, and the worktree is gone.
    expect(await checks.tick()).toBe(0);
    merged = true;
    expect(await checks.tick()).toBe(1);
    expect(getTask(db, task.id)?.state).toBe("done");
    expect(existsSync(wt)).toBe(false);
    merged = false;
  });

  it("stops after the last round and waits for the user, who can send feedback or approve", async () => {
    updateTable(db, tableId, { checkCommand: null, maxRounds: 1 });
    answers([verdict({ pass: false, problems: ["Wrong line"], feedback_for_seat: "Use a different line." })]);
    const task = newTask("One round only");
    runs.start(task.id);
    let t = await settle(task.id);
    expect(t).toMatchObject({ state: "needs_you", round: 1 });

    // Feedback from the user starts round 2 (resuming), then the Chair's fail sends it back to Needs you.
    const fb = await call<TaskInfo>("POST", `/tasks/${task.id}/feedback`, { text: "Please also mention the date." });
    expect(fb.status).toBe(202);
    expect(fb.json.state).toBe("working");
    t = await settle(task.id);
    expect(t).toMatchObject({ state: "needs_you", round: 2 });
    const history = (await call<{ checks: CheckInfo[] }>("GET", `/tasks/${task.id}/checks`)).json.checks;
    expect(history.map((c) => c.source)).toEqual(["check", "user", "check"]);

    // Approve pushes and opens the PR.
    const approved = await call<TaskInfo>("POST", `/tasks/${task.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.json).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/5" });
    expect((await call("POST", `/tasks/${task.id}/approve`)).status).toBe(400);
  });

  it("with Checker = Me, waits in Needs you after the check command, without asking the Chair", async () => {
    updateTable(db, tableId, { checkCommand: "node check.mjs", checker: "me", maxRounds: 3 });
    const dir = answers([verdict({ pass: true })]);
    const task = newTask("Checked by me");
    runs.start(task.id);
    const t = await settle(task.id);
    expect(t.state).toBe("needs_you");
    expect(checks.checks(task.id)[0]).toMatchObject({ checker: "me", pass: null, commandPassed: false });
    expect(existsSync(path.join(dir, "call-0.json"))).toBe(false);
    updateTable(db, tableId, { checker: "chair" });
  });

  it("when the Chair can't answer, the task waits for the user with the reason", async () => {
    updateTable(db, tableId, { checkCommand: null, maxRounds: 3 });
    answers([{ exit: 1, stderr: "boom" }]);
    const task = newTask("Chair down");
    runs.start(task.id);
    const t = await settle(task.id);
    expect(t.state).toBe("needs_you");
    expect(checks.checks(task.id)[0]).toMatchObject({ pass: null, error: expect.stringContaining("boom") });
  });

  it("auto-merge: waits for GitHub's checks, won't merge on a failure, and merges once they're green", async () => {
    // Earlier tests left tasks in Review on the same fake PR: move them on so only this one is looked at.
    db.prepare("UPDATE tasks SET state = 'done' WHERE state = 'review'").run();
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3, autoMerge: true });
    answers([verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = newTask("Merge me");
    runs.start(task.id);
    const done = await settle(task.id);
    expect(done).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/5" });
    expect(logText(done.runId ?? 0)).toMatch(/Auto-merge is on/);

    ciRuns = [{ name: "check", status: "in_progress", conclusion: null }];
    await checks.tick();
    expect(getTask(db, task.id)?.state).toBe("review");
    expect(logText(done.runId ?? 0)).toMatch(/waiting for GitHub's checks/);

    ciRuns = [{ name: "check", status: "completed", conclusion: "failure" }];
    await checks.tick();
    expect(getTask(db, task.id)?.state).toBe("review");
    expect(logText(done.runId ?? 0)).toMatch(/GitHub's checks failed \(check\), so it won't merge/);
    expect(ghCalls.some((a) => a.includes("repos/me/demo/pulls/5/merge"))).toBe(false);

    ciRuns = [{ name: "check", status: "completed", conclusion: "success" }];
    // "dirty" with nothing to resolve (main hasn't moved): there is nothing to merge or push, and no seat run.
    mergeableState = "dirty";
    await checks.tick();
    expect(getTask(db, task.id)?.state).toBe("review");
    expect(logText(done.runId ?? 0)).toMatch(/conflicts with main\. The branch has the latest main already/);

    mergeableState = "clean";
    expect(await checks.tick()).toBe(1);
    expect(getTask(db, task.id)?.state).toBe("done");
    const mergeCall = ghCalls.find((a) => a.includes("repos/me/demo/pulls/5/merge")) ?? [];
    expect(mergeCall).toEqual(expect.arrayContaining(["-X", "PUT", "merge_method=squash", `sha=${prHead()}`]));
    expect(logText(done.runId ?? 0)).toMatch(/Merged the pull request \(squash\)/);
    expect(logText(done.runId ?? 0)).toContain(`merges cleanly with no conflicts (clean, commit ${prHead().slice(0, 7)})`);

    updateTable(db, tableId, { autoMerge: false });
    merged = false;
    ciRuns = [];
  });

  it("never turns a fail into a pass: one that says only that nothing needs to change is asked about once, then waits for you", async () => {
    db.prepare("UPDATE tasks SET state = 'done' WHERE state = 'review'").run();
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3, autoMerge: false });
    const noChange = { pass: false, problems: [], feedback_for_seat: "No file changes needed: the work already does this.", minor: ["The README could mention it."] };

    // The Chair meant a pass, and says so when asked.
    let dir = answers([verdict(noChange), verdict({ ...noChange, pass: true, feedback_for_seat: "" })]);
    const a = newTask("Nothing to change");
    runs.start(a.id);
    const passed = await settle(a.id);
    expect(passed).toMatchObject({ state: "review", round: 1 });
    expect(logText(passed.runId ?? 0)).toMatch(/The Chair's small notes \(not a reason to fail\): - The README could mention it\./);
    const again = JSON.parse(readFileSync(path.join(dir, "call-1.json"), "utf8")) as { input: string };
    expect(again.input).toMatch(/pass is false, but feedback_for_seat says that nothing needs to change/);

    // It stands by the fail: no round could fix that, so you decide.
    dir = answers([verdict({ ...noChange, problems: ["The done-when list expects 7, the code gives 8."] })]);
    const b = newTask("Wrong list");
    runs.start(b.id);
    const waits = await settle(b.id);
    expect(waits).toMatchObject({ state: "needs_you", round: 1 });
    expect(checks.checks(b.id)[0]?.pass).toBe(false);
    expect(existsSync(path.join(dir, "call-1.json"))).toBe(true);
    expect(existsSync(path.join(dir, "call-2.json"))).toBe(false);
    expect(logText(waits.runId ?? 0)).toMatch(/twice that nothing needs to change, so another round wouldn't fix it\. It waits for you/);
    db.prepare("UPDATE tasks SET state = 'done' WHERE id IN (?, ?)").run(a.id, b.id);
  });

  it("asks again about a pass that lists a problem, and leaves it to you when the Chair stands by both", async () => {
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3, autoMerge: false });
    const both = { pass: true, problems: ["The delete button removes every user, not one."], feedback_for_seat: "" };
    const dir = answers([verdict(both), verdict({ ...both, pass: false })]);
    const a = newTask("Delete one user");
    runs.start(a.id);
    await settle(a.id);
    expect(checks.checks(a.id).at(-1)).toMatchObject({ pass: false, problems: both.problems });
    const again = JSON.parse(readFileSync(path.join(dir, "call-1.json"), "utf8")) as { input: string };
    expect(again.input).toMatch(/pass is true, but problems isn't empty/);

    answers([verdict(both)]);
    const b = newTask("Delete one user again");
    runs.start(b.id);
    const waits = await settle(b.id);
    expect(waits).toMatchObject({ state: "needs_you", prUrl: null });
    expect(logText(waits.runId ?? 0)).toContain("The delete button removes every user, not one.");
    db.prepare("UPDATE tasks SET state = 'done' WHERE id IN (?, ?)").run(a.id, b.id);
  });

  it("a fail that says no changes are needed about something else goes back to the seat as usual", async () => {
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3, autoMerge: false });
    const dir = answers([verdict({ pass: false, problems: [], feedback_for_seat: "login.ts never checks the password. No changes are needed in README.md." }), verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = newTask("Check the password");
    runs.start(task.id);
    expect(await settle(task.id)).toMatchObject({ state: "review", round: 2 });
    expect(checks.checks(task.id).map((c) => c.pass)).toEqual([true, false]);
    // One call per round: the Chair wasn't asked again.
    expect(existsSync(path.join(dir, "call-2.json"))).toBe(false);
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(task.id);
  });

  it("a PR that conflicts after another merge goes back to its seat with the conflicted files, then says when it merges cleanly", async () => {
    db.prepare("UPDATE tasks SET state = 'done' WHERE state = 'review'").run();
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 5, autoMerge: false });
    answers([verdict({ pass: true, problems: [], feedback_for_seat: "" }), verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = newTask("Conflict me");
    runs.start(task.id);
    const first = await settle(task.id);
    expect(first).toMatchObject({ state: "review", round: 1 });

    // Another task's PR lands on main and touches the same lines.
    git(repo, "checkout", "-q", "main");
    writeFileSync(path.join(repo, "README.md"), "# Demo\nA line from another task.\n");
    git(repo, "commit", "-q", "-am", "other task");
    git(repo, "push", "-q", "origin", "main");

    mergeableState = "dirty";
    await checks.tick();
    expect(getTask(db, task.id)?.round).toBe(2);
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    expect(logText(first.runId ?? 0)).toMatch(/these files conflict: README\.md\. Sending it back to Claude Code to resolve them \(try 1 of 2\)/);

    // The fake seat leaves the markers in: Roundtable won't commit them, doesn't ask the Chair,
    // pushes nothing, and says so honestly (the PC test's check 25).
    const pushedBefore = git(origin, "rev-parse", first.branch ?? "");
    const again = await settle(task.id);
    expect(again).toMatchObject({ state: "review", round: 2 });
    expect(readFileSync(path.join(wt, ".roundtable", "TASK.md"), "utf8")).toMatch(/conflicts with main[\s\S]*- README\.md[\s\S]*Do this for every file above/);
    expect(logText(again.runId ?? 0)).toMatch(/conflict markers are still in README\.md, so the merge isn't done\. Nothing was checked or pushed, and the pull request is as it was\. Roundtable sends it back for try 2 of 2/);
    expect(logText(again.runId ?? 0)).not.toMatch(/The Chair says it passes|Pushed rt\/|now has the new commits/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM checks WHERE run_id = ?").get(again.runId) as { n: number }).toEqual({ n: 0 });
    expect(git(origin, "rev-parse", again.branch ?? "")).toBe(pushedBefore);

    // The next look sends the unfinished merge back to the seat (the last try), saying what went wrong.
    await checks.tick();
    expect(logText(again.runId ?? 0)).toMatch(/these files conflict: README\.md\. Sending it back to Claude Code to resolve them \(try 2 of 2\)/);
    const last = await settle(task.id);
    expect(readFileSync(path.join(wt, ".roundtable", "TASK.md"), "utf8")).toMatch(/Your last try finished with the markers still in README\.md/);
    expect(last.state).toBe("review");
    expect(logText(last.runId ?? 0)).toMatch(/That was try 2 of 2, so it waits for you/);

    // Resolved (as a seat would), committed and pushed: GitHub says clean, and Roundtable says so.
    writeFileSync(path.join(wt, "README.md"), "# Demo\nA line from another task.\nHello from Roundtable.\n");
    git(wt, "commit", "-q", "-am", "resolve");
    git(wt, "push", "-q", "origin", `HEAD:refs/heads/${again.branch ?? ""}`);
    expect(git(origin, "log", "-1", "--format=%P", again.branch ?? "").split(" ")).toHaveLength(2);
    db.prepare("UPDATE tasks SET state = 'review' WHERE id = ?").run(task.id);
    mergeableState = "clean";
    await checks.tick();
    expect(logText(getTask(db, task.id)?.runId ?? 0)).toMatch(/No conflicts now: GitHub says the pull request merges cleanly/);

    // After the last try, it stops and leaves it to you.
    mergeableState = "dirty";
    await checks.tick();
    expect(getTask(db, task.id)?.state).toBe("review");
    expect(logText(getTask(db, task.id)?.runId ?? 0)).toMatch(/GitHub still says the pull request conflicts with main, after 2 tries/);
    mergeableState = "clean";
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(task.id);
  });

  it("feedback on a task with a PR merges the latest main in first and lists what conflicts", async () => {
    db.prepare("UPDATE tasks SET state = 'done' WHERE state = 'review'").run();
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 5, autoMerge: false });
    answers([verdict({ pass: true, problems: [], feedback_for_seat: "" }), verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = newTask("Feedback merge");
    runs.start(task.id);
    const first = await settle(task.id);
    expect(first.state).toBe("review");

    git(repo, "checkout", "-q", "main");
    git(repo, "pull", "-q", "origin", "main");
    writeFileSync(path.join(repo, "README.md"), "# Demo\nYet another task's line.\n");
    git(repo, "commit", "-q", "-am", "yet another task");
    git(repo, "push", "-q", "origin", "main");

    // Auto effort never goes past high, so xhigh shows the feedback run kept the last run's pick.
    db.prepare("UPDATE runs SET model = 'sonnet', effort = 'xhigh' WHERE id = ?").run(first.runId);
    await checks.feedback(task.id, "Fix the merge conflict.");
    expect(logText(first.runId ?? 0)).toMatch(/Merged origin\/main into the branch first; these files conflict: README\.md/);
    const after = await settle(task.id);
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    expect(readFileSync(path.join(wt, ".roundtable", "TASK.md"), "utf8")).toMatch(/Fix the merge conflict\.\s+GitHub says this pull request conflicts with main[\s\S]*- README\.md/);
    // The user's own feedback doesn't use up the automatic tries.
    const tries = db.prepare("SELECT COUNT(*) AS n FROM checks WHERE task_id = ? AND feedback LIKE 'GitHub says%'").get(task.id) as { n: number };
    expect(tries.n).toBe(0);
    // Your feedback resumes the same session, so it keeps the same model and effort.
    expect(db.prepare("SELECT model, effort FROM runs WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(task.id)).toEqual({ model: "sonnet", effort: "xhigh" });
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(after.id);
  });

  it("a seat that needs a file another task is changing waits for that task's merge, then picks up again", async () => {
    db.prepare("UPDATE tasks SET state = 'done' WHERE state != 'done'").run();
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 5, autoMerge: false });
    answers([verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const owner = newTask("Owns README");
    runs.start(owner.id);
    expect((await settle(owner.id)).state).toBe("review");

    claudeMode = "wait";
    const waiter = newTask("Needs README");
    runs.start(waiter.id);
    const waiting = await settle(waiter.id);
    claudeMode = "replay";
    expect(waiting).toMatchObject({ state: "todo", queued: false, dependsOn: [owner.id], round: 2 });
    expect(logText(waiting.runId ?? 0)).toMatch(new RegExp(`Waiting for task ${owner.id} to be merged before changing README\\.md`));
    expect(checks.checks(waiter.id)[0]?.pass).toBe(false);

    // The owner merges: the waiter gets the base merged in and is queued, with what it set aside in TASK.md's feedback.
    git(origin, "update-ref", "refs/heads/main", `refs/heads/${getTask(db, owner.id)?.branch}`);
    db.prepare("UPDATE tasks SET state = 'done', pr_state = 'merged' WHERE id = ?").run(owner.id);
    await checks.tick();
    const released = getTask(db, waiter.id);
    expect(released).toMatchObject({ state: "todo", queued: true });
    expect(logText(released?.runId ?? 0)).toMatch(/What it waited for is merged\. Merged main into the branch/);
    expect(checks.checks(waiter.id)[0]?.feedback).toMatch(new RegExp(`Task ${owner.id} is merged now[\\s\\S]*- README\\.md: add the hello line`));
    db.prepare("UPDATE tasks SET state = 'done', queued = 0 WHERE id = ?").run(waiter.id);
  });

  it("two looks at the same time make one round of GitHub calls", async () => {
    const before = ghCalls.length;
    const [a, b] = [checks.tick(), checks.tick()];
    expect(a).toBe(b);
    await a;
    expect(ghCalls.length - before).toBeLessThanOrEqual(1);
  });

  it("on startup, a task left in Checking goes to Needs you", () => {
    const task = newTask("Cut off mid-check");
    db.prepare("UPDATE tasks SET state = 'checking' WHERE id = ?").run(task.id);
    expect(checks.recover()).toBeGreaterThanOrEqual(1);
    expect(getTask(db, task.id)?.state).toBe("needs_you");
  });

  it("saves the table's check settings over the API", async () => {
    const res = await call<{ checkCommand: string | null; checker: string; maxRounds: number; checkModel: string }>("PATCH", `/tables/${tableId}`, {
      checkCommand: "npm.cmd run check",
      checker: "me",
      maxRounds: 2,
      checkModel: "opus",
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ checkCommand: "npm.cmd run check", checker: "me", maxRounds: 2, checkModel: "opus" });
    expect((await call("PATCH", `/tables/${tableId}`, { maxRounds: 0 })).status).toBe(400);
    expect((await call("PATCH", `/tables/${tableId}`, { checkCommand: "a\nb" })).status).toBe(400);
    expect((await call<{ checkCommand: string | null }>("PATCH", `/tables/${tableId}`, { checkCommand: "" })).json.checkCommand).toBeNull();
  });
});

describe("check helpers", () => {
  it("reads 'nothing needs to change' only when that is all the feedback says", () => {
    for (const text of ["No changes needed.", "No file changes needed: the work already does this.", "No further changes are required", "There are no code changes needed.", "Nothing needs to change.", "No code changes are needed; the list is wrong."]) expect([text, saysNothingToChange(text)]).toEqual([text, true]);
    for (const text of ["", "Fix login.ts. No further changes are needed.", "No changes are needed in README.md", "No changes needed except in login.ts.", "No changes are needed: only login.ts must check the password.", "No changes needed to the page, but login.ts is wrong", "No changes needed.\nFix login.ts", "Say why no changes are needed"]) expect([text, saysNothingToChange(text)]).toEqual([text, false]);
  });

  it("with no check command, tells the Chair not to fail work only because test results can't be shown", () => {
    const table = { maxRounds: 3 } as Parameters<typeof checkPrompt>[0]["table"];
    const task = { id: 1, title: "T", details: "", acceptance: ["ruff and pytest pass"] } as unknown as TaskInfo;
    const text = checkPrompt({ table, task, round: 1, seat: "claude", summary: null, command: null, diff: { stat: "", patch: "", truncated: false } });
    expect(text).toContain("Don't fail the work only because a test or lint result can't be shown");
    // Not a reason to fail: what the task gives no way to fill in, and extras it didn't ask for.
    expect(text).toMatch(/placeholder domain \(example\.com\)[\s\S]*Put those in `minor` and pass/);
    expect(text).toContain("Never fail with feedback that says no changes are needed.");
  });

  it("reads the Chair's verdict, and a fail must say what to fix", () => {
    expect(readCheckAnswer('{"pass":true,"problems":[],"feedback_for_seat":""}')).toEqual({ ok: true, value: { pass: true, problems: [], feedback_for_seat: "", minor: [] } });
    expect(readCheckAnswer('{"pass":false}').ok).toBe(false);
    expect(readCheckAnswer('{"pass":"yes"}').ok).toBe(false);
    // Some models write "None" where nothing goes.
    expect(readCheckAnswer('{"pass":true,"problems":["None."]}')).toMatchObject({ ok: true, value: { problems: [] } });
  });

  it("leaves secret files out of the diff and trims it", () => {
    const patch = [
      "diff --git a/.env b/.env\n+API_KEY=hunter2\n",
      "diff --git a/a.txt b/a.txt\n+hello\n",
      `diff --git a/big.txt b/big.txt\n+${"x".repeat(200)}\n`,
    ].join("");
    const out = trimDiff(patch, 100, 250);
    expect(out.patch).not.toContain("hunter2");
    expect(out.patch).toContain("[.env: a secret file, left out]");
    expect(out.patch).toContain("+hello");
    expect(out.truncated).toBe(true);
  });

  it("only pushes rt/ branches, and reads PR links", () => {
    expect(isRtBranch("rt/12-add-a-footer", "main")).toBe(true);
    expect(isRtBranch("main", "main")).toBe(false);
    expect(isRtBranch("rt/../main", "main")).toBe(false);
    expect(parsePrUrl("https://github.com/me/demo/pull/5")).toEqual({ repo: "me/demo", number: 5 });
    expect(parsePrUrl("https://evil.example/me/demo/pull/5")).toBeNull();
  });

  it("writes a PR body with the task, the checks and the Roundtable line", () => {
    const task = newTask("Body test", { acceptance: ["It works"] });
    const body = prBody(task, null, "Changed README.", 3);
    // Only the Chair's pass ticks a box.
    expect(body).toContain("- [ ] It works");
    expect(body).toContain("## For the team");
    expect(body).toContain("Made with [Roundtable]");
  });
});

describe("a key in the title", () => {
  it("is hidden in the branch, the commit and the pull request", async () => {
    updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3 });
    answers([verdict({ pass: true, problems: [], feedback_for_seat: "" })]);
    const task = createTask(db, { tableId, ...quickDraft(`use sk-ant-api03-${"fake0123456789".repeat(3)} for the weather`, "claude") });
    runs.start(task.id);
    const done = await settle(task.id);
    expect(done).toMatchObject({ state: "review", title: "Use [hidden] for the weather", branch: `rt/${task.id}-use-hidden-for-the-weather` });
    const wt = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`);
    const pr = JSON.parse(readFileSync(path.join(wt, ".roundtable", "PR.json"), "utf8")) as { title: string };
    expect(pr.title).toBe("Use [hidden] for the weather");
    const pushed = git(origin, "log", "--format=%D %B", `main..${done.branch ?? ""}`);
    expect(pushed).toContain("rt(claude): Use [hidden] for the weather");
    expect(pushed).not.toContain("fake0123");
  });
});
