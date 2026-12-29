// Rounds end to end: real git with a local bare origin, a scripted seat, a scripted
// Chair and a fake `gh`. What happens when git refuses a commit, and which notes
// (yours and the Chair's) the seat and the Chair get to read.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { getRun, listRunEvents, listRuns, taskWorktree } from "../db/runs.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { removeWorktree } from "../git/github.js";
import { RunManager } from "../runs/manager.js";
import { makeStarter } from "../runs/starter.js";
import type { RunResult } from "../system/which.js";
import { CheckLoop } from "./check.js";
import { Dispatcher } from "./dispatcher.js";

vi.setConfig({ testTimeout: 60_000 });

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt rounds "));
const origin = path.join(root, "origin.git");
const repo = path.join(root, "Demo Site");
const dataDir = path.join(root, "data dir");
const db = openDb(":memory:");
const bus = new EventBus();

/** What the seat does in one run: write these files, then finish with `reply` (or fail with `fail`). */
type Step = { write?: Record<string, string>; reply?: string; fail?: string; noResume?: boolean };
const seatFile = path.join(root, "seat.mjs");
const stepsFile = path.join(root, "steps.json");
const callsFile = path.join(root, "calls.jsonl");
writeFileSync(
  seatFile,
  `import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const calls = ${JSON.stringify(callsFile)};
const steps = JSON.parse(fs.readFileSync(${JSON.stringify(stepsFile)}, "utf8"));
const n = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\\n").length : 0;
const step = steps[Math.min(n, steps.length - 1)] ?? {};
const at = args.indexOf("--resume");
fs.appendFileSync(calls, JSON.stringify({ resumed: at >= 0 ? args[at + 1] : null, task: fs.readFileSync(".roundtable/TASK.md", "utf8") }) + "\\n");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
say({ type: "system", subtype: "init", session_id: "session-" + n });
const fail = at >= 0 && step.noResume ? "No conversation found" : step.fail;
if (fail) {
  say({ type: "result", subtype: "error_during_execution", is_error: true, result: fail, num_turns: 1 });
  process.exitCode = 1;
} else {
  for (const [f, text] of Object.entries(step.write ?? { ["round-" + n + ".txt"]: "round " + n + "\\n" })) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  say({ type: "result", subtype: "success", is_error: false, result: step.reply ?? "Done.\\n\\n## For the team\\nok", num_turns: 1 });
}
`,
);
function seat(...steps: Step[]): void {
  writeFileSync(stepsFile, JSON.stringify(steps.length > 0 ? steps : [{}]));
  rmSync(callsFile, { force: true });
}
function seatCalls(): { resumed: string | null; task: string }[] {
  if (!existsSync(callsFile)) return [];
  return readFileSync(callsFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { resumed: string | null; task: string });
}

type Verdict = { pass: boolean; problems?: string[]; feedback_for_seat?: string };
let verdicts: Verdict[] = [];
let chairAsked: string[] = [];
const PASS: Verdict = { pass: true };
const fails = (problem: string, ask = `Fix this: ${problem}.`): Verdict => ({ pass: false, problems: [problem], feedback_for_seat: ask });
function chair(...list: Verdict[]): void {
  verdicts = list;
  chairAsked = [];
}

const ok = (o: unknown): RunResult => ({ code: 0, stdout: typeof o === "string" ? o : JSON.stringify(o), stderr: "", timedOut: false });
let merged = false;
async function fakeGh(args: string[]): Promise<RunResult> {
  const endpoint = args.find((a) => a.startsWith("repos/") || a === "user") ?? "";
  if (endpoint.includes("pulls?state=open")) return ok("[]");
  if (endpoint === "repos/me/demo/pulls") return ok({ html_url: "https://github.com/me/demo/pull/5", number: 5 });
  if (endpoint === "repos/me/demo/pulls/5") return ok({ state: merged ? "closed" : "open", merged, head: { sha: "abc1234" }, mergeable_state: "blocked" });
  return { code: 1, stdout: "", stderr: "unknown", timedOut: false };
}

const runs = new RunManager(db, bus, {
  dataDir,
  findClaude: () => ({ file: process.execPath, prefixArgs: [seatFile] }),
  findAgy: () => null,
  findCodex: () => null,
  publishDelayMs: 5,
});
const checks = new CheckLoop(db, bus, runs, {
  dataDir,
  gh: fakeGh,
  call: (req) => {
    chairAsked.push(req.input);
    const v = verdicts[Math.min(chairAsked.length, verdicts.length) - 1] ?? PASS;
    return Promise.resolve({ ok: true as const, text: JSON.stringify({ problems: [], feedback_for_seat: "", ...v }) });
  },
});
const starter = makeStarter(runs, checks);
checks.attach(starter);

let tableId = 0;
let hooks = "";
beforeAll(() => {
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  hooks = path.join(repo, ".git", "hooks");
  mkdirSync(hooks, { recursive: true });
  tableId = createTable(db, { root: repo, githubRepo: "me/demo", baseBranch: "main" }, "Demo Site").table.id;
});

function table(patch: Parameters<typeof updateTable>[2] = {}): void {
  updateTable(db, tableId, { checkCommand: null, checker: "chair", maxRounds: 3, installFirst: false, autoMerge: false, ...patch });
}

beforeEach(() => {
  db.prepare("UPDATE tasks SET state = 'done', queued = 0, worktree_path = NULL").run();
  merged = false;
  allowCommits();
  table();
  seat();
  chair(PASS);
});

afterAll(() => {
  checks.shutdown();
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const hook = () => path.join(hooks, "pre-commit");
/** A pre-commit hook that says no, like a linter would. */
function refuseCommits(reason = "lint: README.md needs a title"): void {
  writeFileSync(hook(), `#!/bin/sh\necho "${reason}" >&2\nexit 1\n`);
  chmodSync(hook(), 0o755);
}
function allowCommits(): void {
  rmSync(hook(), { force: true });
}

function newTask(title: string, extra: Partial<Pick<TaskInfo, "details" | "acceptance">> = {}): TaskInfo {
  return createTask(db, { tableId, title, details: "", seat: "claude", acceptance: ["it works"], dependsOn: [], ...extra });
}

async function settle(taskId: number): Promise<TaskInfo> {
  const until = Date.now() + 40_000;
  for (;;) {
    await runs.whenDone(taskId);
    await checks.whenDone(taskId);
    const t = getTask(db, taskId);
    if (t && t.state !== "working" && t.state !== "checking" && !runs.isActive(taskId) && !checks.isChecking(taskId)) return t;
    if (Date.now() > until) throw new Error(`still ${t?.state}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function run(task: TaskInfo): Promise<TaskInfo> {
  runs.start(task.id);
  return settle(task.id);
}

function log(taskId: number): string {
  return listRuns(db, taskId)
    .flatMap((r) => listRunEvents(db, r.id))
    .map((e) => ("text" in e ? e.text : ""))
    .join("\n");
}

const folder = (taskId: number) => taskWorktree(db, taskId).path ?? "";
const onOrigin = (t: TaskInfo, file: string) => spawnSync("git", ["show", `${t.branch}:${file}`], { cwd: origin, encoding: "utf8" }).stdout;

describe("when git refuses to commit a seat's work", () => {
  it("stops in Needs you with git's reason, before any check or push", async () => {
    refuseCommits();
    const t = await run(newTask("Refused"));

    expect(t).toMatchObject({ state: "needs_you", round: 1, prUrl: null, uncommitted: true });
    expect(seatCalls()).toHaveLength(1);
    expect(chairAsked).toHaveLength(0);
    expect(getRun(db, t.runId ?? 0)?.commitError).toContain("lint: README.md needs a title");
    expect(log(t.id)).toMatch(/Git refused to commit[\s\S]*lint: README\.md needs a title/);
    expect(readFileSync(path.join(folder(t.id), "round-0.txt"), "utf8")).toBe("round 0\n");
  });

  it("says what to run when git has no name and email, and starts no more AI runs until that is fixed", async () => {
    git(repo, "config", "user.useConfigOnly", "true");
    git(repo, "config", "--unset", "user.email");
    const before = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = path.join(root, "no global config");
    try {
      let t = await run(newTask("Nobody"));
      expect(t.state).toBe("needs_you");
      expect(getRun(db, t.runId ?? 0)?.commitError).toMatch(/git config --global user\.name/);

      t = await run(t);
      expect(t.state).toBe("needs_you");
      expect(getRun(db, t.runId ?? 0)?.commitError).toMatch(/git config --global user\.name/);
      expect(seatCalls()).toHaveLength(1);
      expect(chairAsked).toHaveLength(0);
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = before;
      git(repo, "config", "user.email", "test@example.com");
      git(repo, "config", "--unset", "user.useConfigOnly");
    }
  });

  it("commits and checks the same work once the cause is fixed, without another AI run", async () => {
    refuseCommits();
    let t = await run(newTask("Fixed later"));
    await expect(checks.commitAndCheck(t.id)).rejects.toThrow(/lint: README\.md needs a title/);
    expect(getTask(db, t.id)?.state).toBe("needs_you");

    allowCommits();
    await checks.commitAndCheck(t.id);
    t = await settle(t.id);
    expect(t).toMatchObject({ state: "review", round: 1, uncommitted: false });
    expect(seatCalls()).toHaveLength(1);
    expect(chairAsked).toHaveLength(1);
    expect(chairAsked[0]).toContain("round-0.txt");
    expect(onOrigin(t, "round-0.txt")).toBe("round 0\n");
    expect(getRun(db, t.runId ?? 0)).toMatchObject({ status: "finished", commitError: null, error: null, files: [{ status: "A", path: "round-0.txt" }] });
    await expect(checks.commitAndCheck(t.id)).rejects.toThrow();
  });

  it("Approve commits first, and opens no pull request while git still refuses", async () => {
    // Round 1 is committed; round 2 isn't, so the branch and the folder differ.
    let t = await run(newTask("Second round"));
    expect(t.state).toBe("review");
    refuseCommits();
    await checks.feedback(t.id, "Add one more file.");
    t = await settle(t.id);
    expect(t.state).toBe("needs_you");
    expect(onOrigin(t, "round-1.txt")).toBe("");

    await expect(checks.approve(t.id)).rejects.toThrow(/lint: README\.md needs a title/);
    expect(getTask(db, t.id)?.state).toBe("needs_you");
    expect(checks.checks(t.id)[0]).toMatchObject({ source: "user", pass: false });

    allowCommits();
    t = await checks.approve(t.id);
    expect(t.state).toBe("review");
    expect(onOrigin(t, "round-1.txt")).toBe("round 1\n");
  });

  it("tells the seat what git said when it works on the task again", async () => {
    refuseCommits();
    const t = await run(newTask("Lint it"));
    await checks.feedback(t.id, "Please fix what the hook found.");
    await settle(t.id);
    const [, second] = seatCalls();
    expect(second?.task).toMatch(/Git refused to commit[\s\S]*lint: README\.md needs a title/);
    expect(second?.task).toContain("Please fix what the hook found.");
  });

  it("commits what an earlier run left before a new run starts", async () => {
    refuseCommits();
    let t = await run(newTask("Leftovers"));
    allowCommits();
    t = await run(t);
    expect(t.state).toBe("review");
    expect(getRun(db, t.runId ?? 0)?.files.map((f) => f.path)).toEqual(["round-1.txt"]);
    expect(onOrigin(t, "round-0.txt")).toBe("round 0\n");
  });

  it("keeps a merged task's folder while it holds files that were never committed", async () => {
    const t = await run(newTask("Merged with leftovers"));
    const wt = folder(t.id);
    writeFileSync(path.join(wt, "only copy.txt"), "keep me\n");
    merged = true;
    await checks.tick();
    expect(getTask(db, t.id)?.state).toBe("done");
    expect(readFileSync(path.join(wt, "only copy.txt"), "utf8")).toBe("keep me\n");
    expect(log(t.id)).toMatch(/Kept the task's folder[\s\S]*only copy\.txt/);

    // Files git was told to hide still count: the check doesn't depend on the user's git settings.
    git(repo, "config", "status.showUntrackedFiles", "no");
    try {
      expect((await removeWorktree(repo, wt, dataDir)).removed).toBe(false);
    } finally {
      git(repo, "config", "--unset", "status.showUntrackedFiles");
    }
    rmSync(path.join(wt, "only copy.txt"));

    // A folder you locked stays. Packages go, but not what a linked package points at.
    git(repo, "worktree", "lock", wt);
    expect(await removeWorktree(repo, wt, dataDir)).toMatchObject({ removed: false, message: expect.stringContaining("locked") as string });
    git(repo, "worktree", "unlock", wt);
    const lib = path.join(root, "your lib");
    mkdirSync(lib);
    writeFileSync(path.join(lib, "index.js"), "yours\n");
    writeFileSync(path.join(repo, ".git", "info", "exclude"), "node_modules\n.roundtable/\n");
    mkdirSync(path.join(wt, "node_modules"));
    symlinkSync(lib, path.join(wt, "node_modules", "lib"), "junction");
    expect((await removeWorktree(repo, wt, dataDir)).removed).toBe(true);
    expect(existsSync(wt)).toBe(false);
    expect(git(repo, "worktree", "list")).not.toContain(path.basename(wt));
    expect(readFileSync(path.join(lib, "index.js"), "utf8")).toBe("yours\n");
  });
});

describe("the notes a seat gets between rounds", () => {
  /** The feedback part of a run's TASK.md ("" when it has none). */
  const feedback = (n: number) => /## Feedback from the last check\n([\s\S]*?)\n\n## How to work/.exec(seatCalls().at(n)?.task ?? "")?.[1] ?? "";
  /** These words are there, in this order. */
  const inOrder = (text: string, ...words: string[]) => {
    const at = words.map((w) => text.indexOf(w));
    expect(at, text).toEqual([...at].sort((a, b) => a - b));
    expect(at.every((i) => i >= 0), text).toBe(true);
  };

  it("hold the Chair's list from the last round and your answer to it", async () => {
    table({ maxRounds: 1 });
    chair(fails("cart.ts rounds down the tax"));
    const t = await run(newTask("Cart"));
    expect(t.state).toBe("needs_you");
    await checks.feedback(t.id, "Yes, fix those.");
    await settle(t.id);
    inOrder(feedback(1), "The user's words win", "From the Chair's check", "cart.ts rounds down the tax", "From the user", "Yes, fix those.");
  });

  it("come once: a round that finished with a note doesn't bring it back", async () => {
    table({ maxRounds: 1 });
    chair(fails("The title is wrong"), fails("The footer is wrong"));
    const t = await run(newTask("Once"));
    await checks.feedback(t.id, "Use a serif font.");
    await settle(t.id);
    await checks.feedback(t.id, "Go on.");
    await settle(t.id);
    inOrder(feedback(2), "The footer is wrong", "Go on.");
    expect(feedback(2)).not.toMatch(/The title is wrong|serif/);
  });

  it("come again after a run that didn't finish", async () => {
    table({ maxRounds: 1 });
    chair(fails("The title is wrong"));
    seat({}, { fail: "Something broke" }, { fail: "Something broke" }, {});
    let t = await run(newTask("Cut off"));
    await checks.feedback(t.id, "Use a serif font.");
    t = await settle(t.id);
    expect(t.state).toBe("failed");
    await run(t);
    inOrder(feedback(-1), "The title is wrong", "Use a serif font.");
  });

  it("tell a fresh session everything you asked for before", async () => {
    table({ checker: "me" });
    seat({}, {}, { noResume: true }, {});
    const t = await run(newTask("Forgetful"));
    await checks.feedback(t.id, "Make it blue.");
    await settle(t.id);
    // The third run can't resume its session, so the seat starts a fresh one.
    await checks.feedback(t.id, "Add a footer.");
    await settle(t.id);
    expect(feedback(2)).not.toContain("Make it blue.");
    expect(seatCalls()).toHaveLength(4);
    expect(seatCalls()[3]?.resumed).toBeNull();
    inOrder(feedback(3), "Make it blue.", "Add a footer.");
  });

  it("keep your words while the task waits for a file, and the seat goes on in its old conversation", async () => {
    table({ checker: "me" });
    const owner = await run(newTask("Owns the menu"));
    seat({ write: { "mine.txt": "x\n" } }, { write: { "part.txt": "half\n" }, reply: "Did my part.\n\n## Waiting on files\n- round-0.txt: the purple goes there" }, {});
    let t = await run(newTask("Needs the menu"));
    await checks.feedback(t.id, "Make everything PURPLE.");
    t = await settle(t.id);
    expect(t).toMatchObject({ state: "todo", dependsOn: [owner.id] });

    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(owner.id);
    const dispatcher = new Dispatcher(db, starter, bus, 5);
    try {
      await checks.tick();
      const until = Date.now() + 10_000;
      while (seatCalls().length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
      await settle(t.id);
    } finally {
      dispatcher.stop();
    }
    expect(seatCalls()[2]?.resumed).toBe("session-1");
    inOrder(feedback(2), "Make everything PURPLE.", "round-0.txt: the purple goes there");
  });

  it("leave out what the Chair wanted before you changed the task or approved the work", async () => {
    table({ maxRounds: 1 });
    chair(fails("The button must be red"));
    let t = await run(newTask("Button", { details: "A red button." }));
    updateTask(db, t.id, { details: "A blue button." });
    await run(t);
    expect(feedback(1)).toBe("");
    expect(chairAsked[1]).not.toContain("must be red");

    chair(fails("The label is missing"));
    seat();
    t = await run(newTask("Label"));
    t = await checks.approve(t.id);
    await checks.feedback(t.id, "Make it bigger.");
    await settle(t.id);
    expect(feedback(1)).toContain("Make it bigger.");
    expect(feedback(1)).not.toContain("The label is missing");
  });
});

describe("what the Chair hears about your feedback", () => {
  it("gets your words, told that they win over the task and over what it asked for", async () => {
    table({ maxRounds: 1 });
    chair(fails("The button must be red", "Make the button red."), PASS);
    const t = await run(newTask("Red button", { acceptance: ["the button is red"] }));
    await checks.feedback(t.id, "I changed my mind: make it BLUE.");
    await settle(t.id);
    const asked = chairAsked[1] ?? "";
    expect(asked).toMatch(/# What the user asked for since\n.*They win over the task's text[\s\S]*After round 1:\nI changed my mind: make it BLUE\./);
    expect(asked).toMatch(/# What you asked for before the user's last words \(round 1\)[\s\S]*Where their words above differ from it, theirs win/);
    expect(asked).not.toContain("What you asked for last time");
    // The first check had nothing of the kind.
    expect(chairAsked[0]).not.toMatch(/What the user asked for|What you asked for/);
  });

  it("still knows in later rounds, and says when the task's text is newer", async () => {
    chair(PASS, fails("The footer is missing"), PASS);
    const t = await run(newTask("Later rounds"));
    await checks.feedback(t.id, "Make it BLUE.");
    await settle(t.id);
    expect(chairAsked).toHaveLength(3);
    expect(chairAsked[2]).toMatch(/Make it BLUE\.[\s\S]*# What you asked for last time \(round 2\)\n- The footer is missing/);

    updateTask(db, t.id, { details: "A green button with a footer." });
    await checks.feedback(t.id, "Add a border.");
    await settle(t.id);
    expect(chairAsked[3]).toMatch(/After round 1 \(the user changed the task's text after this, so the text wins where they differ\):\nMake it BLUE\.[\s\S]*After round 3:\nAdd a border\./);
    expect(chairAsked[3]).not.toContain("The footer is missing");
  });
});

describe("files of a task that stopped halfway", () => {
  it.each(["failed", "waiting_for_limit"] as const)("count as taken while it is in %s", async (state) => {
    const waits: string[] = [];
    const stop = bus.subscribe((e) => e.type === "waits" && waits.push(e.text));
    seat({ write: { "shared.txt": "half\n" } }, { write: { "mine.txt": "x\n" }, reply: "Did my part.\n\n## Waiting on files\n- shared.txt: add my line" });
    table({ checker: "me" });
    const half = await run(newTask("Halfway"));
    db.prepare("UPDATE tasks SET state = ? WHERE id = ?").run(state, half.id);
    const t = await run(newTask("Needs the same file"));
    stop();

    expect(t).toMatchObject({ state: "todo", dependsOn: [half.id] });
    const context = readFileSync(path.join(folder(t.id), ".roundtable", "CONTEXT.md"), "utf8");
    expect(context).toMatch(/"Halfway" on `rt\/\S+` \(stopped halfway.*\n {2}Changing: `shared\.txt`/);
    // Only a failed one has to be started by you.
    expect(waits.join()).toBe(state === "failed" ? `It waits for task ${half.id}, which stopped halfway in the same files. Start that one again, or this task never goes on.` : "");
  });

  it("aren't listed when it changed nothing", async () => {
    seat({ write: {} }, {});
    const nothing = await run(newTask("Changed nothing"));
    db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(nothing.id);
    const t = await run(newTask("Another"));
    expect(readFileSync(path.join(folder(t.id), ".roundtable", "CONTEXT.md"), "utf8")).toContain("- Nobody else.");
  });
});
