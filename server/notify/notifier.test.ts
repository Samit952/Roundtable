import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import type { TaskState } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { cleanServer, getNotifySettings, saveNotifySettings } from "../db/notify.js";
import { createPlan } from "../db/plans.js";
import { createTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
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
    expect(cleanServer("https://user:pw@ntfy.sh")).toBeNull();
  });
});

describe("the notifier", () => {
  beforeEach(() => saveNotifySettings(db, { on: true }));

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
      body: expect.objectContaining({ topic: s.topic, title: "PR ready: Fix the header", click: "https://github.com/o/r/pull/2" }),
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

  it("sends usage alerts and out-of-usage as their own events", async () => {
    const base = { id: 1, seat: "agy" as const, createdAt: "", expiresAt: null };
    notifier.alert({ ...base, level: 90, text: "Antigravity CLI has used 91% of its 5-hour limit (alert at 90%)." });
    notifier.alert({ ...base, id: 2, level: 100, text: "Antigravity CLI is out of usage until 4:00 PM." });
    await notifier.idle();
    expect(sent.map((s) => s.body.title)).toEqual(["Usage alert: Antigravity CLI", "Antigravity CLI is out of usage"]);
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
