import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import type { TaskState } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { cleanServer, getNotifySettings, saveNotifySettings } from "../db/notify.js";
import { createCheck, setUnseen } from "../db/checks.js";
import { createPlan } from "../db/plans.js";
import { addRunEvent, createRun, endRun, setRunStopping } from "../db/runs.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, deleteTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { Notifier } from "./notifier.js";
import type { FetchFn } from "./ntfy.js";

type Sent = { url: string; body: Record<string, unknown> };

let db: Database;
let bus: EventBus;
let sent: Sent[];
let answer: () => Promise<Response>;
let notifier: Notifier;
let tableId: number;
let logs: string[];

const fakeFetch: FetchFn = async (url, init) => {
  sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
  return answer();
};

beforeEach(() => {
  db = openDb(":memory:");
  bus = new EventBus();
  sent = [];
  logs = [];
  answer = async () => new Response("{}", { status: 200 });
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
  notifier = new Notifier({ db, bus, fetch: fakeFetch, log: (l) => logs.push(l) });
});
afterEach(() => {
  notifier.stop();
  db.close();
});

function task(title = "Fix the header") {
  return createTask(db, { tableId, title, details: "", seat: "claude", acceptance: [], dependsOn: [] });
}

function move(id: number, state: TaskState, prUrl: string | null = null) {
  db.prepare("UPDATE tasks SET state = ?, pr_url = ? WHERE id = ?").run(state, prUrl, id);
  bus.publish({ type: "tasks", tableId });
}

describe("notify settings", () => {
  it("keep your own server when it was saved with a topic behind it", () => {
    getNotifySettings(db);
    db.prepare("UPDATE settings SET value = json_set(value, '$.server', 'https://push.example.com/my-topic') WHERE key = 'notify'").run();
    expect(getNotifySettings(db).server).toBe("https://push.example.com");
  });

  it("start off, with a long random topic on ntfy.sh and every event on", () => {
    const s = getNotifySettings(db);
    expect(s.on).toBe(false);
    expect(s.topic).toMatch(/^roundtable-[A-Za-z0-9_-]{24}$/);
    expect(s.subscribeUrl).toBe(`https://ntfy.sh/${s.topic}`);
    expect(Object.values(s.events).every(Boolean)).toBe(true);
    expect(getNotifySettings(db).topic).toBe(s.topic);
    expect(saveNotifySettings(db, { newTopic: true }).topic).not.toBe(s.topic);
  });

  it("take only a plain http(s) server address", () => {
    expect(cleanServer("https://ntfy.example.com/")).toBe("https://ntfy.example.com");
    expect(cleanServer("http://192.168.1.5:8080")).toBe("http://192.168.1.5:8080");
    expect(cleanServer("ntfy.sh")).toBeNull();
    expect(cleanServer("ftp://x")).toBeNull();
    expect(cleanServer("https://ntfy.sh/roundtable-abc")).toBeNull();
    expect(cleanServer("https://user:pw@ntfy.sh")).toBeNull();
  });
});

describe("the notifier", () => {
  beforeEach(() => saveNotifySettings(db, { on: true }));

  it("sends no key from a title or a plan's goal", async () => {
    const key = `sk-ant-api03-${"FaKe0123456789".repeat(3)}`;
    const plan = createPlan(db, { tableId, kind: "goal", goal: `Use ${key} for the weather`, seat: "claude", model: "opus" });
    // A plan saved by an older version.
    db.prepare("UPDATE plans SET goal = ? WHERE id = ?").run(`Use ${key} for the weather`, plan.id);
    notifier.start();
    const t = task(`Use ${key}`);
    db.prepare("UPDATE tasks SET plan_id = ? WHERE id = ?").run(plan.id, t.id);
    bus.publish({ type: "tasks", tableId });
    move(t.id, "failed");
    move(t.id, "done");
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["Failed: Use [hidden]", "All done: Use [hidden] for the weather"]);
  });

  it("sends a PR-ready push that opens the PR, and nothing for tasks that were already there", async () => {
    const old = task("Old one");
    move(old.id, "review", "https://github.com/o/r/pull/1");
    notifier.start();
    const t = task();
    move(t.id, "working");
    move(t.id, "review", "https://github.com/o/r/pull/2");
    await notifier.idle();
    expect(sent).toHaveLength(1);
    const s = getNotifySettings(db);
    expect(sent[0]).toEqual({
      url: "https://ntfy.sh",
      body: expect.objectContaining({ topic: s.topic, title: "Ready to merge: Fix the header", click: "https://github.com/o/r/pull/2" }),
    });
    expect(s.lastSentAt).not.toBeNull();
  });

  it("sends Needs you and Failed, once per move", async () => {
    notifier.start();
    const t = task();
    move(t.id, "needs_you");
    move(t.id, "needs_you");
    move(t.id, "failed");
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["Needs you: Fix the header", "Failed: Fix the header"]);
  });

  it("says why a task needs you or failed, from the last line of its log", async () => {
    notifier.start();
    const t = task();
    const run = createRun(db, { taskId: t.id, seat: "claude", round: 1 });
    addRunEvent(db, run.id, { kind: "status", text: "That was round 3 of 3, so it stops here and waits for you, with the Chair's notes." });
    move(t.id, "needs_you");
    addRunEvent(db, run.id, { kind: "error", text: "Claude Code ended without finishing (exit code 1). Token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" });
    addRunEvent(db, run.id, { kind: "status", text: "The computer slept during this run." });
    move(t.id, "failed");
    await notifier.idle();
    expect(sent.map((s) => s.body.message)).toEqual([
      "Site: That was round 3 of 3, so it stops here and waits for you, with the Chair's notes.",
      expect.stringMatching(/^Site: Claude Code ended without finishing \(exit code 1\)\./),
    ]);
    expect(JSON.stringify(sent)).not.toContain("abcdefghijklmnop");
  });

  it("sends Roundtable's own words only, never what a program or an AI said", async () => {
    notifier.start();
    const code = "const margin = cost * 0.42;";
    const more = "The log in Roundtable says more.";
    for (const [line, message] of [
      [`Claude Code ended without finishing (exit code 1). Last output: ${code}`, `Claude Code ended without finishing (exit code 1). ${more}`],
      [`Codex reported an error (failed). It said: ${code}`, `Codex reported an error (failed). ${more}`],
      [`Git refused to commit the finished work. Fix the cause, then press "Commit and check". Git said: ${code}`, `Git refused to commit the finished work. Fix the cause, then press "Commit and check". ${more}`],
      [`Git refused to commit what it left, so that is only in C:\\work\\task-1: ${code}`, `Git refused to commit what it left. ${more}`],
      [`Couldn't push rt/1-fix: a hook said no\n${code}`, `Couldn't push rt/1-fix. ${more}`],
      [`The Chair couldn't check it: Claude Code reported an error (error): ${code} Look it over yourself.`, `The Chair couldn't check it: Claude Code reported an error (error). ${more}`],
      [`The check failed in round 1. - prices.ts has ${code}`, `The check failed in round 1. ${more}`],
      ["The Chair couldn't check it: Claude Code is out of usage until 5:00 PM.", "The Chair couldn't check it: Claude Code is out of usage until 5:00 PM."],
    ] as const) {
      const t = task();
      addRunEvent(db, createRun(db, { taskId: t.id, seat: "claude", round: 1 }).id, { kind: "error", text: line });
      move(t.id, "failed");
      await notifier.idle();
      expect(sent.at(-1)?.body.message).toBe(`Site: ${message}`);
    }
  });

  it("names how the work passed, says 'updated' for a PR it announced before, and stays quiet after a conflict fix that left markers", async () => {
    notifier.start();
    const t = task();
    const url = "https://github.com/o/r/pull/3";
    const first = createRun(db, { taskId: t.id, seat: "claude", round: 1 });
    createCheck(db, { taskId: t.id, runId: first.id, round: 1, checker: "chair", pass: true });
    move(t.id, "checking");
    move(t.id, "review", url);
    // A conflict fix that left markers: the run failed, the task goes back to Review, nothing new is on GitHub.
    const fix = createRun(db, { taskId: t.id, seat: "claude", round: 1 });
    move(t.id, "working", url);
    endRun(db, fix.id, { status: "failed" });
    move(t.id, "review", url);
    // The next try works and passes the check.
    const next = createRun(db, { taskId: t.id, seat: "claude", round: 1 });
    move(t.id, "working", url);
    endRun(db, next.id, { status: "finished" });
    createCheck(db, { taskId: t.id, runId: next.id, round: 2, checker: "chair", pass: true });
    move(t.id, "checking", url);
    move(t.id, "review", url);
    // Rounds used up, then you approve.
    move(t.id, "needs_you", url);
    move(t.id, "review", url);
    await notifier.idle();
    expect(sent.map((s) => [s.body.title, s.body.message])).toEqual([
      ["Ready to merge: Fix the header", "Site: Claude Code's work passed the Chair's check. Tap to open the pull request on GitHub and merge it."],
      ["Pull request updated: Fix the header", "Site: Claude Code's new work passed the Chair's check and is on the pull request now. Tap to open it on GitHub."],
      ["Needs you: Fix the header", expect.stringMatching(/^Site: /)],
      ["Pull request updated: Fix the header", "Site: Claude Code's new work has your approval and is on the pull request now. Tap to open it on GitHub."],
    ]);
  });

  it("sends Needs you for a task that waits where it is", async () => {
    notifier.start();
    const t = task();
    bus.publish({ type: "waits", tableId, taskId: t.id, text: "GitHub still says the pull request conflicts with main, after 2 tries to fix it." });
    await notifier.idle();
    expect(sent.map((s) => [s.body.title, s.body.message])).toEqual([["Needs you: Fix the header", "Site: GitHub still says the pull request conflicts with main, after 2 tries to fix it."]]);
  });

  it("asks you to merge only when that is up to you", async () => {
    notifier.start();
    updateTable(db, tableId, { autoMerge: true });
    const pass = (title: string, unseen: string[]) => {
      const t = task(title);
      const run = createRun(db, { taskId: t.id, seat: "claude", round: 1 });
      const check = createCheck(db, { taskId: t.id, runId: run.id, round: 1, checker: "chair", pass: true });
      setUnseen(db, check.id, unseen);
      move(t.id, "review", `https://github.com/o/r/pull/${t.id}`);
      move(t.id, "working", `https://github.com/o/r/pull/${t.id}`);
      move(t.id, "review", `https://github.com/o/r/pull/${t.id}`);
    };
    pass("Small", ["package-lock.json"]);
    pass("Long", ["src/a.js"]);
    await notifier.idle();
    expect(sent.map((s) => [s.body.title, /merges it once|merge it|open it/.exec(String(s.body.message))?.[0]])).toEqual([
      ["Ready: Small", "merges it once"],
      ["Pull request updated: Small", "merges it once"],
      ["Ready to merge: Long", "merge it"],
      ["Pull request updated: Long", "open it"],
    ]);
  });

  it("never cuts an emoji in half", async () => {
    notifier.start();
    move(task(`${"a".repeat(78)}\u{1F680} launch`).id, "failed");
    await notifier.idle();
    expect(sent[0]?.body.title).toBe(`Failed: ${"a".repeat(78)}…`);
  });

  it("skips events you turned off, and everything while pushes are off", async () => {
    saveNotifySettings(db, { events: { task_failed: false } });
    notifier.start();
    const t = task();
    move(t.id, "failed");
    saveNotifySettings(db, { on: false });
    move(t.id, "needs_you");
    await notifier.idle();
    expect(sent).toHaveLength(0);
  });

  it("says when every task of a plan is done", async () => {
    const plan = createPlan(db, { tableId, kind: "goal", goal: "Add a blog", seat: "claude", model: "opus" });
    const a = task("Posts page");
    const b = task("RSS feed");
    db.prepare("UPDATE tasks SET plan_id = ? WHERE id IN (?, ?)").run(plan.id, a.id, b.id);
    notifier.start();
    move(a.id, "done");
    await notifier.idle();
    expect(sent).toHaveLength(0);
    move(b.id, "done");
    move(b.id, "done");
    await notifier.idle();
    expect(sent.map((s) => [s.body.title, s.body.message])).toEqual([["All done: Add a blog", "Site: all 2 tasks from this plan are done."]]);
  });

  it("says so too when you delete the last open task, and nothing for a task the Chair filled in", async () => {
    const plan = createPlan(db, { tableId, kind: "goal", goal: "Add a blog", seat: "claude", model: "opus" });
    const [a, b] = [task("Posts page"), task("RSS feed")];
    const fill = createPlan(db, { tableId, kind: "fill", goal: "Fill in #3", seat: "claude", model: "opus" });
    const c = task("Footer");
    const plans = db.prepare("UPDATE tasks SET plan_id = ? WHERE id = ?");
    plans.run(plan.id, a.id);
    plans.run(plan.id, b.id);
    plans.run(fill.id, c.id);
    notifier.start();
    move(c.id, "done");
    move(a.id, "done");
    await notifier.idle();
    expect(sent).toEqual([]);
    deleteTask(db, b.id);
    bus.publish({ type: "tasks", tableId });
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["All done: Add a blog"]);
  });

  it("sends usage alerts and out-of-usage as their own events", async () => {
    const base = { id: 1, seat: "agy" as const, createdAt: "", expiresAt: null };
    notifier.alert({ ...base, period: "five_hour", level: 90, text: "Antigravity CLI has used 91% of its 5-hour limit (alert at 90%)." });
    notifier.alert({ ...base, id: 2, period: "out", level: 100, text: "Antigravity CLI is out of usage until 4:00 PM." });
    // An alert you set at 100% is a usage alert like the others.
    notifier.alert({ ...base, id: 3, period: "seven_day", level: 100, text: "Antigravity CLI has used 100% of its weekly limit (alert at 100%)." });
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["Usage alert: Antigravity CLI", "Antigravity CLI is out of usage", "Usage alert: Antigravity CLI"]);
  });

  it("keeps the last failure for Settings and never throws", async () => {
    answer = async () => new Response("topic is reserved", { status: 403 });
    notifier.start();
    move(task().id, "failed");
    await notifier.idle();
    expect(getNotifySettings(db).lastError).toBe("https://ntfy.sh answered 403: topic is reserved");
    expect(logs[0]).toMatch(/not sent/);
  });

  it("sends a test even while pushes are off, and reports why one fails", async () => {
    saveNotifySettings(db, { on: false });
    await notifier.test();
    expect(sent[0]?.body.title).toBe("Roundtable test");
    answer = async () => Promise.reject(new Error("getaddrinfo ENOTFOUND"));
    await expect(notifier.test()).rejects.toThrow("Couldn't reach https://ntfy.sh: getaddrinfo ENOTFOUND");
  });
});

describe("a failed task that needs nothing from you", () => {
  const failed = (id: number, status: "stopped" | "failed" | "finished") => {
    const run = createRun(db, { taskId: id, seat: "claude", round: 1 });
    endRun(db, run.id, { status });
    return run;
  };

  it("sends nothing when you pressed Stop, during the run or its check", async () => {
    saveNotifySettings(db, { on: true });
    const [a, b] = [task("In its run"), task("In its check")];
    notifier.start();
    failed(a.id, "stopped");
    move(a.id, "failed");
    setRunStopping(db, failed(b.id, "finished").id);
    move(b.id, "failed");
    await notifier.idle();
    expect(sent).toEqual([]);
  });

  it("sends nothing while Roundtable picks it up again by itself, and tells you when that didn't work", async () => {
    saveNotifySettings(db, { on: true });
    let again = true;
    notifier = new Notifier({ db, bus, fetch: fakeFetch, picksUp: () => again });
    const t = task();
    notifier.start();
    move(t.id, "working");
    failed(t.id, "failed");
    move(t.id, "failed");
    await notifier.idle();
    expect(sent).toEqual([]);
    again = false;
    bus.publish({ type: "tasks", tableId });
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["Failed: Fix the header"]);
  });
});

describe("tasks a restart cut off", () => {
  it("are told in one push, without those that go on or that you stopped", async () => {
    saveNotifySettings(db, { on: true });
    const put = (title: string, state: TaskState, status: "interrupted" | "stopped" | "finished") => {
      const t = task(title);
      endRun(db, createRun(db, { taskId: t.id, seat: "claude", round: 1 }).id, { status });
      db.prepare("UPDATE tasks SET state = ? WHERE id = ?").run(state, t.id);
      return t.id;
    };
    const ids = [put("Header", "failed", "interrupted"), put("Footer", "needs_you", "finished"), put("Goes on", "working", "interrupted"), put("Stopped", "failed", "stopped")];
    put("Failed last week", "failed", "finished");
    notifier.start(ids);
    await notifier.idle();
    expect(sent.map((s) => [s.body.title, s.body.message])).toEqual([["2 tasks need you", "Roundtable was closed while they were worked on: Header, Footer. Open it to go on."]]);

    saveNotifySettings(db, { events: { needs_you: false } });
    notifier.stop();
    notifier.start(ids);
    await notifier.idle();
    expect(sent.at(-1)?.body.title).toBe("Failed: Header");
    notifier.stop();
    notifier.start();
    await notifier.idle();
    expect(sent).toHaveLength(2);
  });
});
