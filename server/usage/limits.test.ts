import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import type { ServerEvent, UsageAlert } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { makeStarter } from "../runs/starter.js";
import type { RunManager } from "../runs/manager.js";
import { LimitService, LimitWait } from "./limits.js";
import { UsageService } from "./service.js";

const NOW = new Date("2026-12-12T15:00:00.000Z");
const later = (h: number, from = NOW) => new Date(from.getTime() + h * 3_600_000).toISOString();

let db: Database;
let bus: EventBus;
let usage: UsageService;
let limits: LimitService;
let tableId: number;
let events: ServerEvent[];

beforeEach(() => {
  db = openDb(":memory:");
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  usage = new UsageService(db, bus, { readAgy: async () => null });
  limits = new LimitService(db, bus, usage, { intervalMs: 0 });
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
});
afterEach(() => db.close());

function task(seat: "claude" | "agy" | "codex" = "claude") {
  return createTask(db, { tableId, title: "Fix it", details: "", seat, acceptance: [], dependsOn: [] });
}

/** Claude Code reports usage the way a run's rate_limit event does. */
function claudeReports(five: number, resetsAt: string) {
  const t = task();
  const run = db.prepare("INSERT INTO runs (task_id, seat) VALUES (?, 'claude')").run(t.id).lastInsertRowid;
  const info = { unifiedWindows: { five_hour: { utilization: five / 100, resetsAt: Math.floor(new Date(resetsAt).getTime() / 1000) } } };
  db.prepare("INSERT INTO run_events (run_id, kind, data, ts) VALUES (?, 'rate_limit', ?, ?)").run(run, JSON.stringify({ info }), NOW.toISOString());
}

describe("the limit gate before a start", () => {
  it("lets a task start when its seat has usage", () => {
    const t = task();
    expect(limits.gate(t.id, undefined, NOW)).toBeUndefined();
  });

  it("Ask me (the default) and Wait hold the task in Waiting for limit, queued", () => {
    const t = task();
    limits.setOut("claude", later(1), "You said it hit its limit", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    expect(getTask(db, t.id)).toMatchObject({ state: "waiting_for_limit", queued: true });

    updateTable(db, tableId, { limitFallback: "wait" });
    const t2 = task();
    expect(() => limits.gate(t2.id, undefined, NOW)).toThrow(/out of usage until/);
    expect(getTask(db, t2.id)?.state).toBe("waiting_for_limit");
  });

  it("Move it hands the task to the seat with the most room, or waits when none fits", () => {
    updateTable(db, tableId, { limitFallback: "move" });
    limits.setOut("claude", later(1), "You said it hit its limit", true, NOW);
    const t = task();
    expect(limits.gate(t.id, undefined, NOW)).toBe("agy");
    expect(getTask(db, t.id)).toMatchObject({ seat: "agy", state: "todo", whyThisSeat: "Moved from Claude Code while it's out of usage." });

    limits.setOut("agy", later(1), "x", true, NOW);
    limits.setOut("codex", later(1), "x", true, NOW);
    const t2 = task();
    expect(() => limits.gate(t2.id, undefined, NOW)).toThrow(LimitWait);
    expect(getTask(db, t2.id)?.state).toBe("waiting_for_limit");
  });

  it("is used by the starter, so neither Start nor the dispatcher runs an out seat", () => {
    const started: number[] = [];
    const runs = { isActive: () => false, start: (id: number) => (started.push(id), {}) } as unknown as RunManager;
    const starter = makeStarter(runs, undefined, { gate: (id, seat) => limits.gate(id, seat, NOW) });
    limits.setOut("claude", later(1), "x", true, NOW);
    const t = task();
    expect(() => starter.start(t.id)).toThrow(LimitWait);
    expect(started).toEqual([]);
  });
});

describe("coming back", () => {
  it("It's back releases waiting tasks to To do, queued, so they start by themselves", () => {
    const t = task();
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    limits.setOut("claude", null, undefined, true, NOW);
    expect(getTask(db, t.id)).toMatchObject({ state: "todo", queued: true });
  });

  it("a passed return time releases them on the next tick", () => {
    const t = task();
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    limits.tick(new Date(later(0.5)));
    expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
    limits.tick(new Date(later(1.1)));
    expect(getTask(db, t.id)?.state).toBe("todo");
  });

  it("Back to To do (not queued) isn't started by a release", () => {
    const t = task();
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    updateTask(db, t.id, { state: "todo", queued: false });
    limits.setOut("claude", null, undefined, true, NOW);
    expect(getTask(db, t.id)?.queued).toBe(false);
  });
});

describe("the limit card", () => {
  it("moves a waiting task to another seat, and Wait sets the task's own rule", () => {
    const t = task();
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    limits.chooseWait(t.id);
    expect(getTask(db, t.id)?.limitFallback).toBe("wait");
    limits.moveTask(t.id, "codex", NOW);
    expect(getTask(db, t.id)).toMatchObject({ seat: "codex", state: "todo", queued: true });
    expect(() => limits.moveTask(t.id, "agy", NOW)).toThrow(/waiting for a limit/);
  });
});

describe("a run that hit its limit", () => {
  it("marks the seat out until the message's time and follows the rule", () => {
    const t = task();
    db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(t.id);
    const reset = Math.floor(new Date(later(3)).getTime() / 1000);
    const line = limits.runFailed(t.id, "claude", `Claude Code reported an error (error). It said: Claude AI usage limit reached|${reset}`, NOW);
    expect(line).toMatch(/^Claude Code hit its usage limit\. Out until .*\. The task waits in Waiting for limit: move it/);
    expect(usage.snapshot(NOW).out.claude).toMatchObject({ until: later(3), reason: "A run hit its limit", manual: true });
    expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
  });

  it("ignores failures that aren't limits", () => {
    const t = task();
    expect(limits.runFailed(t.id, "claude", "Claude Code exited with code 1.", NOW)).toBeNull();
    expect(usage.snapshot(NOW).out.claude).toBeNull();
  });

  it("guesses an hour when the message gives no time", () => {
    const t = task("codex");
    db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(t.id);
    updateTable(db, tableId, { limitFallback: "move" });
    const line = limits.runFailed(t.id, "codex", "stream error: 429 Too Many Requests", NOW);
    expect(line).toMatch(/a guess/);
    expect(usage.snapshot(NOW).out.codex?.until).toBe(later(1));
    expect(getTask(db, t.id)).toMatchObject({ seat: "claude", state: "todo", queued: true });
  });
});

describe("alerts", () => {
  it("fire once per level per window, the higher one replacing the lower", () => {
    const heard: UsageAlert[] = [];
    limits.onAlert((a) => heard.push(a));
    claudeReports(80, later(2));
    expect(limits.checkAlerts(NOW).map((a) => a.level)).toEqual([75]);
    expect(limits.checkAlerts(NOW)).toEqual([]);
    claudeReports(93, later(2));
    expect(limits.checkAlerts(NOW).map((a) => a.level)).toEqual([90]);
    expect(limits.alerts(NOW).map((a) => a.level)).toEqual([90]);
    expect(heard.map((a) => a.level)).toEqual([75, 90]);
    expect(events).toContainEqual({ type: "alerts" });
    // A new window fires again.
    claudeReports(80, later(7));
    expect(limits.checkAlerts(NOW).map((a) => a.level)).toEqual([75]);
    // Alerts go away when their window resets.
    expect(limits.alerts(new Date(later(2.5))).map((a) => a.level)).toEqual([75]);
  });

  it("follow the saved levels, and can be dismissed", () => {
    limits.saveSettings({ alertLevels: { claude: [50] } });
    claudeReports(60, later(2));
    const [a] = limits.checkAlerts(NOW);
    expect(a?.level).toBe(50);
    expect(limits.dismiss(a?.id ?? 0)).toBe(true);
    expect(limits.alerts(NOW)).toEqual([]);
  });

  it("a seat out of usage gets one alert, gone once it's back", () => {
    limits.setOut("codex", later(1), "You said it hit its limit", true, NOW);
    expect(limits.alerts(NOW).map((a) => [a.seat, a.level])).toEqual([["codex", 100]]);
    limits.setOut("codex", null, undefined, true, NOW);
    expect(limits.alerts(NOW)).toEqual([]);
  });

  it("running out again after It's back alerts again, even with the same return time", () => {
    const pushed: UsageAlert[] = [];
    limits.onAlert((a) => pushed.push(a));
    limits.setOut("claude", later(1), "x", true, NOW);
    limits.setOut("claude", null, undefined, true, NOW);
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(limits.alerts(NOW).map((a) => [a.seat, a.level])).toEqual([["claude", 100]]);
    expect(pushed.map((a) => a.seat)).toEqual(["claude", "claude"]);
  });
});

describe("usage settings", () => {
  it("stop assigning at feeds the snapshot and the Chair's full seats", () => {
    claudeReports(60, later(2));
    expect(usage.full(NOW)).toEqual([]);
    limits.saveSettings({ stopAt: 50 });
    expect(usage.snapshot(NOW).stopAt).toBe(50);
    expect(usage.full(NOW)).toEqual(["claude"]);
    limits.setOut("codex", later(1), "x", true, NOW);
    expect(usage.full(NOW)).toEqual(["claude", "codex"]);
  });
});
