import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDb } from "../db/index.js";
import { setSeatBack } from "../db/limits.js";
import { createRun, setRunSession } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, deleteTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { UsageService } from "./service.js";

const NOW = new Date();
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const unix = (minutes: number) => Math.floor((NOW.getTime() + minutes * 60_000) / 1000);

let db: Database;
let dir: string;
let tableId: number;
let usage: UsageService;
beforeEach(() => {
  db = openDb(":memory:");
  dir = mkdtempSync(path.join(tmpdir(), "rt-usage-"));
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
  usage = new UsageService(db, new EventBus(), { readAgy: async () => null, codexSessionsDir: null, claudeStatusFile: path.join(dir, "status.json") });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A Claude Code run that printed one usage line. Returns its task. */
function run(info: object, minutes: number): number {
  const task = createTask(db, { tableId, title: "Fix it", details: "", seat: "claude", acceptance: [], dependsOn: [] });
  const r = createRun(db, { taskId: task.id, seat: "claude", round: 1 });
  setRunSession(db, r.id, `session-${r.id}`);
  db.prepare("INSERT INTO run_events (run_id, kind, data, ts) VALUES (?, 'rate_limit', ?, ?)").run(r.id, JSON.stringify({ info }), at(minutes));
  return task.id;
}
const windows = (five: number, week: number) => ({
  status: "allowed",
  unifiedWindows: { five_hour: { utilization: five / 100, resetsAt: unix(120) }, seven_day: { utilization: week / 100, resetsAt: unix(5000) } },
});

describe("Claude Code's meter", () => {
  it("keeps its reading, and the runs of today, when the task is deleted", () => {
    run(windows(20, 10), -60);
    const last = run(windows(100, 40), -1);
    const before = usage.snapshot(NOW);
    expect(before.out.claude).not.toBeNull();
    deleteTask(db, last);
    const after = usage.snapshot(NOW);
    expect(after.seats.claude).toEqual(before.seats.claude);
    expect(after.out.claude).toEqual(before.out.claude);
    expect(after.runsToday.claude).toBe(2);
    // The next run has something newer to say.
    run(windows(3, 41), 0);
    expect(usage.claude(NOW)).toMatchObject({ fiveHour: { pct: 3 } });
  });

  it("keeps what an earlier line said about a window the last one leaves out", () => {
    run(windows(97, 55), -10);
    run({ status: "rejected", rateLimitType: "five_hour", resetsAt: unix(120) }, -1);
    expect(usage.claude(NOW)).toMatchObject({ fiveHour: { pct: 100, reset: false }, weekly: { pct: 55 }, readAt: at(-1) });
    // A line with nothing in it changes nothing.
    run({ status: "allowed" }, 0);
    expect(usage.claude(NOW)).toMatchObject({ fiveHour: { pct: 100 }, weekly: { pct: 55 } });
  });

  it("doesn't bring a full window back that you said is over", () => {
    run(windows(20, 100), -30);
    setSeatBack(db, "claude", at(-20));
    run({ status: "allowed", rateLimitType: "five_hour", utilization: 0.3, resetsAt: unix(120) }, -1);
    expect(usage.claude(NOW)).toMatchObject({ fiveHour: { pct: 30 }, weekly: null });
  });

  it("takes a lower number from the status line only when it is surely from a new reply", () => {
    run(windows(95, 40), -10);
    const line = (pct: number, more: object = {}) =>
      writeFileSync(path.join(dir, "status.json"), JSON.stringify({ readAt: at(-1), rate_limits: { five_hour: { used_percentage: pct, resets_at: unix(120) } }, ...more }));
    line(20);
    expect(usage.claude(NOW)?.fiveHour?.pct).toBe(95);
    line(20, { fresh: true });
    expect(usage.claude(NOW)?.fiveHour?.pct).toBe(20);
    line(96);
    expect(usage.claude(NOW)?.fiveHour?.pct).toBe(96);
    // You said Claude Code is back: what it says since then counts.
    line(20);
    setSeatBack(db, "claude", at(-5));
    expect(usage.claude(NOW)?.fiveHour?.pct).toBe(20);
  });
});
