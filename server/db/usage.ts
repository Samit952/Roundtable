import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId } from "../../shared/types.js";

/**
 * Runs started since local midnight, per seat, across all tables (a seat's
 * limit is per account, not per table). started_at is stored as UTC ISO text,
 * so comparing against midnight as UTC ISO text works.
 */
export function runsToday(db: Database, now: Date = new Date()): Record<SeatId, number> {
  return sinceMidnight(db, "SELECT seat, COUNT(*) AS n FROM runs WHERE started_at >= ? GROUP BY seat", now);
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

/** The newest usage line a Chair call of this seat printed. */
export function chairRateLimit(db: Database, seat: SeatId): { info: unknown; ts: string } | null {
  const row = db.prepare("SELECT rate_limit, created_at FROM chair_calls WHERE seat = ? AND rate_limit IS NOT NULL ORDER BY id DESC LIMIT 1").get(seat) as { rate_limit: string; created_at: string } | undefined;
  return row ? { info: JSON.parse(row.rate_limit) as unknown, ts: row.created_at } : null;
}
