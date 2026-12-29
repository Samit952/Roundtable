import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "better-sqlite3";
import type { CheckStatus, SeatId, ServerEvent, UsageAlert } from "../../shared/types.js";
import { assignableSeats } from "../../shared/usable.js";
import { openDb } from "../db/index.js";
import { getRun } from "../db/runs.js";
import { createTable, getTable, updateTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { makeStarter } from "../runs/starter.js";
import type { RunManager } from "../runs/manager.js";
import { SetupWatch } from "../seats/setup.js";
import { LimitService, LimitWait } from "./limits.js";
import { UsageService } from "./service.js";

const NOW = new Date("2026-12-12T15:00:00.000Z");
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const later = (h: number, from = NOW) => new Date(from.getTime() + h * 3_600_000).toISOString();

/** The setup list says this about each AI; the ones left out can't be looked at. */
function setupWith(status: Partial<Record<SeatId, CheckStatus>>): SetupWatch {
  const w = new SetupWatch(() => Promise.reject(new Error("no looking in tests")));
  w.note((Object.keys(status) as SeatId[]).map((id) => ({ id, label: id, optional: false, status: status[id] ?? "unknown", detail: "" })));
  return w;
}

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

/** The seats that get new work. */
const free = (now = NOW) => assignableSeats(getTable(db, tableId) ?? { seats: [] }, usage.snapshot(now));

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

  it("Move it leaves the model you chose behind and keeps the effort", () => {
    updateTable(db, tableId, { limitFallback: "move" });
    limits.setOut("claude", later(1), "x", true, NOW);
    const t = task();
    updateTask(db, t.id, { model: "opus", effort: "high" });
    limits.gate(t.id, undefined, NOW);
    expect(getTask(db, t.id)).toMatchObject({ seat: "agy", model: null, effort: "high" });
    expect(getTask(db, t.id)?.whyThisSeat).toBe("Moved from Claude Code while it's out of usage. You chose Opus for Claude Code, so Roundtable picks the model there.");
  });

  it("Move it and the card's Move leave out an AI that isn't installed or signed in", () => {
    usage = new UsageService(db, bus, { readAgy: async () => null, setup: setupWith({ agy: "missing", codex: "ok" }) });
    limits = new LimitService(db, bus, usage, { intervalMs: 0 });
    limits.setOut("claude", later(1), "x", true, NOW);
    const waiting = task();
    expect(() => limits.gate(waiting.id, undefined, NOW)).toThrow(LimitWait);
    expect(() => limits.moveTask(waiting.id, "agy", NOW)).toThrow("Antigravity CLI isn't installed on this computer.");
    updateTable(db, tableId, { limitFallback: "move" });
    const t = task();
    limits.gate(t.id, undefined, NOW);
    expect(getTask(db, t.id)?.seat).toBe("codex");
    // With no other AI to go to, it waits for its own.
    usage = new UsageService(db, bus, { readAgy: async () => null, setup: setupWith({ agy: "missing", codex: "signed-out" }) });
    limits = new LimitService(db, bus, usage, { intervalMs: 0 });
    const t2 = task();
    expect(() => limits.gate(t2.id, undefined, NOW)).toThrow(LimitWait);
    expect(getTask(db, t2.id)).toMatchObject({ seat: "claude", state: "waiting_for_limit" });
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

  it("releases a task that was put there by hand in an older version too", () => {
    const t = task();
    updateTask(db, t.id, { state: "waiting_for_limit" });
    limits.release(NOW);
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

  it("remembers the AI you picked at Start, so the task starts with it once it is back", () => {
    const t = createTask(db, { tableId, title: "No seat yet", details: "", seat: null, acceptance: [], dependsOn: [] });
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, "claude", NOW)).toThrow(LimitWait);
    expect(getTask(db, t.id)).toMatchObject({ state: "waiting_for_limit", seat: "claude" });
    limits.tick(new Date(later(0.5)));
    expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
    limits.tick(new Date(later(1.1)));
    expect(getTask(db, t.id)).toMatchObject({ state: "todo", seat: "claude", queued: true });
  });

  it("Move it moves a waiting task as soon as another AI is free", () => {
    for (const s of ["claude", "agy", "codex"] as const) limits.setOut(s, later(s === "codex" ? 2 : 100), "x", true, NOW);
    updateTable(db, tableId, { limitFallback: "move" });
    const t = task();
    const patient = task();
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    expect(() => limits.gate(patient.id, undefined, NOW)).toThrow(LimitWait);
    limits.chooseWait(patient.id);
    limits.tick(new Date(later(2.1)));
    expect(getTask(db, t.id)).toMatchObject({ seat: "codex", state: "todo", queued: true });
    expect(getTask(db, patient.id)).toMatchObject({ seat: "claude", state: "waiting_for_limit" });
  });

  it("choosing Move it takes the tasks that wait already along", () => {
    limits.setOut("claude", inHours(5));
    const t = task();
    expect(() => limits.gate(t.id)).toThrow(LimitWait);
    limits.watch();
    updateTable(db, tableId, { limitFallback: "move" });
    bus.publish({ type: "table", tableId });
    limits.stop();
    expect(getTask(db, t.id)).toMatchObject({ seat: "agy", state: "todo", queued: true });
  });

  it("a waiting task whose AI you took off goes to To do for you to start", () => {
    const t = task();
    limits.setOut("claude", later(1), "x", true, NOW);
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);
    updateTask(db, t.id, { seat: null });
    limits.tick(NOW);
    expect(getTask(db, t.id)).toMatchObject({ state: "todo", seat: null, queued: false });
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

describe("Codex without a sign-in", () => {
  it("counts as working after a run that ended well, and may always be started by hand", () => {
    usage = new UsageService(db, bus, { readAgy: async () => null, codexSessionsDir: null, setup: setupWith({ codex: "signed-out", claude: "signed-out" }) });
    limits = new LimitService(db, bus, usage, { intervalMs: 0 });
    const t = task("codex");
    expect(free()).toEqual(["agy"]);
    expect(limits.gate(t.id, undefined, NOW)).toBeUndefined();
    expect(() => limits.gate(task("claude").id, undefined, NOW)).toThrow("Claude Code isn't signed in.");
    const run = db.prepare("INSERT INTO runs (task_id, seat, status) VALUES (?, 'codex', 'finished')").run(t.id).lastInsertRowid;
    expect(free()).toEqual(["agy", "codex"]);
    db.prepare("UPDATE runs SET status = 'failed' WHERE id = ?").run(run);
    expect(free()).toEqual(["agy"]);
    // It broke off in the middle of the work: that isn't the sign-in.
    db.prepare("INSERT INTO run_events (run_id, kind, data) VALUES (?, 'tool', '{}')").run(run);
    expect(free()).toEqual(["agy", "codex"]);
  });
});

describe("telling the page", () => {
  it("says when an AI comes back or a window resets, also with no task waiting", () => {
    limits.setOut("claude", later(1), "x", true, NOW);
    claudeReports(50, later(2));
    limits.tick(NOW);
    const news = (at: string) => {
      events = [];
      limits.tick(new Date(at));
      return events.map((e) => e.type);
    };
    expect(news(later(0.5))).toEqual([]);
    expect(news(later(1.01))).toEqual(["usage", "alerts"]);
    expect(news(later(1.5))).toEqual([]);
    expect(news(later(2.01))).toEqual(["usage"]);
    expect(news(later(2.5))).toEqual([]);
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

describe("how long an AI stays out when the message names no time", () => {
  const TEXT = "You've hit your session limit";
  const reads = (five: number, weekly: number) =>
    vi.spyOn(usage, "claude").mockReturnValue({
      fiveHour: { pct: five, resetsAt: later(0.5), reset: false },
      weekly: { pct: weekly, resetsAt: later(140), reset: false },
      readAt: NOW.toISOString(),
      source: "test",
    });

  it("goes by the window that is used up, else by the fullest", () => {
    for (const [five, weekly, until] of [[100, 92, later(0.5)], [97, 91, later(0.5)], [95, 99, later(140)], [100, 100, later(140)]] as const) {
      reads(five, weekly);
      limits.markOut("claude", TEXT, NOW);
      expect(usage.snapshot(NOW).out.claude?.until).toBe(until);
    }
  });

  it("keeps the later time you gave, until a message names one", () => {
    limits.setOut("claude", later(24), "You said it hit its limit", true, NOW);
    expect(limits.markOut("claude", TEXT, NOW)).toMatch(/\(the time you gave\)\.$/);
    expect(usage.snapshot(NOW).out.claude).toMatchObject({ until: later(24), reason: "You said it hit its limit" });
    limits.markOut("claude", `Claude AI usage limit reached|${Math.floor(new Date(later(3)).getTime() / 1000)}`, NOW);
    expect(usage.snapshot(NOW).out.claude?.until).toBe(later(3));
  });
});

describe("a task that keeps hitting a limit", () => {
  /** A run that just failed on a limit after `minutes`, having changed `files`. */
  function stoppedRun(taskId: number, at: Date, minutes = 0, files: string[] = []): void {
    db.prepare("UPDATE tasks SET state = 'failed', queued = 0 WHERE id = ?").run(taskId);
    db.prepare("INSERT INTO runs (task_id, seat, status, started_at, ended_at, files) VALUES (?, 'claude', 'failed', ?, ?, ?)").run(
      taskId,
      new Date(at.getTime() - minutes * 60_000).toISOString(),
      at.toISOString(),
      JSON.stringify(files.map((path) => ({ status: "M", path }))),
    );
  }
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const PAST = `Claude AI usage limit reached|${Math.floor(NOW.getTime() / 1000) - 5}`;

  it("keeps the seat out for some minutes when the message names a time that is past or seconds away", () => {
    for (const text of [PAST, "You've hit your usage limit. Please try again in 1.242s."]) {
      const t = task();
      stoppedRun(t.id, NOW);
      limits.runFailed(t.id, "claude", text, NOW);
      limits.tick(at(4));
      expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
      limits.tick(at(11));
      expect(getTask(db, t.id)).toMatchObject({ state: "todo", queued: true });
      limits.setOut("claude", null, undefined, true, at(11));
    }
  });

  it("stops trying after three limit stops in a row and says so", () => {
    const t = task();
    const states: (string | undefined)[] = [];
    let line: string | null = null;
    for (let i = 0; i < 3; i++) {
      stoppedRun(t.id, at(i * 120));
      line = limits.runFailed(t.id, "claude", "You've hit your session limit", at(i * 120));
      states.push(getTask(db, t.id)?.state);
      limits.tick(at(i * 120 + 61));
    }
    expect(states).toEqual(["waiting_for_limit", "waiting_for_limit", "failed"]);
    expect(getTask(db, t.id)).toMatchObject({ state: "failed", queued: false });
    expect(line).toMatch(/That was 3 limit stops in a row .* Press Retry once Claude Code has usage\.$/);
    expect(getRun(db, getTask(db, t.id)?.runId ?? 0)?.error).toMatch(/3 limit stops in a row/);

    // Retry starts the count over: the next stop waits again.
    stoppedRun(t.id, at(500));
    limits.runFailed(t.id, "claude", "You've hit your session limit", at(500));
    expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
  });

  it("goes on for as long as it takes while each run gets work done", () => {
    const t = task();
    for (let i = 0; i < 6; i++) {
      stoppedRun(t.id, at(i * 300), 240, ["src/app.ts"]);
      limits.runFailed(t.id, "claude", "You've hit your session limit", at(i * 300));
      expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");
      limits.tick(at(i * 300 + 61));
    }
  });

  it("lets Move it try every seat, and still comes to an end", () => {
    updateTable(db, tableId, { limitFallback: "move" });
    const t = task();
    let n = 0;
    for (; n < 30 && getTask(db, t.id)?.state !== "failed"; n++) {
      const seat = getTask(db, t.id)?.seat ?? "claude";
      stoppedRun(t.id, at(n * 61));
      limits.runFailed(t.id, seat, "You've hit your session limit", at(n * 61));
      limits.tick(at(n * 61 + 60));
    }
    expect(n).toBe(9);
  });
});

describe("It's back while the meter says 100%", () => {
  it("frees the seat until a newer reading says otherwise", () => {
    claudeReports(100, later(140));
    expect(limits.out("claude", NOW)).toMatchObject({ reason: "5-hour usage at 100%", manual: false });
    const t = task();
    expect(() => limits.gate(t.id, undefined, NOW)).toThrow(LimitWait);

    const soon = new Date(later(0.1));
    expect(limits.setOut("claude", null, undefined, true, soon)).toBeNull();
    expect(getTask(db, t.id)).toMatchObject({ state: "todo", queued: true });
    expect(free(soon)).toEqual(["claude", "agy", "codex"]);

    db.prepare("UPDATE run_events SET ts = ?").run(later(0.2));
    expect(limits.out("claude", new Date(later(0.3)))).toMatchObject({ until: later(140) });
  });

  it("works for a reading with no reset time", () => {
    const reading = { fiveHour: null, weekly: { pct: 100, resetsAt: null, reset: false }, readAt: NOW.toISOString(), source: "test" };
    vi.spyOn(usage, "codex").mockReturnValue(reading);
    expect(limits.out("codex", NOW)).toEqual({ until: null, reason: "Weekly usage at 100%", manual: false });
    expect(limits.setOut("codex", null, undefined, true, NOW)).toBeNull();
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

  const outAlerts = (now = NOW) => limits.alerts(now).filter((a) => a.period === "out");
  const reads = (pct: number, resetsAt: string | null, at = NOW) =>
    vi.spyOn(usage, "codex").mockReturnValue({ fiveHour: null, weekly: { pct, resetsAt, reset: false }, readAt: at.toISOString(), source: "test" });

  it("another return time changes the alert that is there", () => {
    const pushed: UsageAlert[] = [];
    limits.onAlert((a) => pushed.push(a));
    limits.setOut("claude", later(1), "x", true, NOW);
    limits.setOut("claude", later(5), "x", true, NOW);
    expect(outAlerts().map((a) => a.expiresAt)).toEqual([later(5)]);
    limits.setOut("claude", later(4.5), "x", true, NOW);
    expect(outAlerts().map((a) => a.expiresAt)).toEqual([later(4.5)]);
    expect(pushed).toHaveLength(1);
  });

  it("running out again within the hour after coming back alerts again", () => {
    limits.setOut("claude", later(0.3), "x", true, NOW);
    limits.tick(new Date(later(0.35)));
    limits.setOut("claude", later(1.1), "x", true, new Date(later(0.6)));
    expect(outAlerts(new Date(later(0.6)))).toHaveLength(1);
  });

  it("an out alert goes away once the meter has room again", () => {
    for (const reset of [later(40), null]) {
      reads(100, reset);
      expect(limits.checkAlerts(NOW).map((a) => a.period)).toContain("out");
      reads(40, reset);
      limits.checkAlerts(NOW);
      expect(limits.alerts(NOW)).toEqual([]);
    }
    reads(100, null);
    expect(limits.checkAlerts(NOW).map((a) => a.period)).toContain("out");
    // Not read yet after a restart: nothing says that it is back.
    vi.spyOn(usage, "codex").mockReturnValue(null);
    limits.checkAlerts(NOW);
    expect(outAlerts()).toHaveLength(1);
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
  it("stop assigning at feeds the snapshot and the seats that get new work", () => {
    claudeReports(60, later(2));
    expect(free()).toEqual(["claude", "agy", "codex"]);
    limits.saveSettings({ stopAt: 50 });
    expect(usage.snapshot(NOW).stopAt).toBe(50);
    expect(free()).toEqual(["agy", "codex"]);
    limits.setOut("codex", later(1), "x", true, NOW);
    expect(free()).toEqual(["agy"]);
  });
});
