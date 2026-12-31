import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId } from "../../shared/types.js";

/** Every run, also those of tasks you deleted since (deleted_runs): the usage they took is gone all the same. */
export const ALL_RUNS = "(SELECT id, seat, session_id, started_at FROM runs UNION ALL SELECT id, seat, session_id, started_at FROM deleted_runs)";

/**
 * Runs started since local midnight, per seat, across all tables (a seat's
 * limit is per account, not per table). started_at is stored as UTC ISO text,
 * so comparing against midnight as UTC ISO text works.
 */
export function runsToday(db: Database, now: Date = new Date()): Record<SeatId, number> {
  return sinceMidnight(db, `SELECT seat, COUNT(*) AS n FROM ${ALL_RUNS} WHERE started_at >= ? GROUP BY seat`, now);
}

/** Calls to the Chair since local midnight, per seat: planning, filling in and checking. */
export function chairCallsToday(db: Database, now: Date = new Date()): Record<SeatId, number> {
  return sinceMidnight(db, "SELECT seat, COUNT(*) AS n FROM chair_calls WHERE created_at >= ? GROUP BY seat", now);
}

function sinceMidnight(db: Database, sql: string, now: Date): Record<SeatId, number> {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const rows = db.prepare(sql).all(midnight) as { seat: string; n: number }[];
  const counts = Object.fromEntries(SEAT_IDS.map((s) => [s, 0])) as Record<SeatId, number>;
  for (const r of rows) if ((SEAT_IDS as readonly string[]).includes(r.seat)) counts[r.seat as SeatId] = r.n;
  return counts;
}

/** Older calls say nothing about a limit anymore. */
const KEEP_DAYS = 30;

/** Counts one call to the Chair, with the usage line it printed. */
export function addChairCall(db: Database, seat: SeatId, rateLimit: unknown, now: Date = new Date()): void {
  db.prepare("DELETE FROM chair_calls WHERE created_at < ?").run(new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString());
  db.prepare("INSERT INTO chair_calls (seat, rate_limit, created_at) VALUES (?, ?, ?)").run(seat, rateLimit === null ? null : JSON.stringify(rateLimit), now.toISOString());
}

/** A usage line Claude Code printed: `info` as it was, when, and whether a run or a Chair call got it. */
export type UsageLine = { info: unknown; ts: string; from: "run" | "chair" };

/** The newest `n` usage lines Claude Code printed, newest first: from its runs, deleted ones too, and its Chair calls. */
export function claudeUsageLines(db: Database, n: number): UsageLine[] {
  const parse = (json: string): unknown => {
    try {
      return JSON.parse(json) as unknown;
    } catch {
      return null;
    }
  };
  const runs = [
    "SELECT e.data, e.ts FROM run_events e JOIN runs r ON r.id = e.run_id WHERE e.kind = 'rate_limit' AND r.seat = 'claude' ORDER BY e.id DESC LIMIT ?",
    "SELECT rate_limit AS data, rate_at AS ts FROM deleted_runs WHERE seat = 'claude' AND rate_limit IS NOT NULL ORDER BY rate_at DESC LIMIT ?",
  ].flatMap((sql) => db.prepare(sql).all(n) as { data: string; ts: string }[]);
  const calls = db.prepare("SELECT rate_limit AS data, created_at AS ts FROM chair_calls WHERE seat = 'claude' AND rate_limit IS NOT NULL ORDER BY id DESC LIMIT ?").all(n) as { data: string; ts: string }[];
  return [
    ...runs.map((r): UsageLine => ({ info: (parse(r.data) as { info?: unknown } | null)?.info, ts: r.ts, from: "run" })),
    ...calls.map((c): UsageLine => ({ info: parse(c.data), ts: c.ts, from: "chair" })),
  ]
    .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
    .slice(0, n);
}
