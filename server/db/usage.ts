import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId } from "../../shared/types.js";

/**
 * Runs started since local midnight, per seat, across all tables (a seat's
 * limit is per account, not per table). started_at is stored as UTC ISO text,
 * so comparing against midnight as UTC ISO text works.
 */
export function runsToday(db: Database, now: Date = new Date()): Record<SeatId, number> {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const rows = db
    .prepare("SELECT seat, COUNT(*) AS n FROM runs WHERE started_at >= ? GROUP BY seat")
    .all(midnight) as { seat: string; n: number }[];
  const counts = Object.fromEntries(SEAT_IDS.map((s) => [s, 0])) as Record<SeatId, number>;
  for (const r of rows) if ((SEAT_IDS as readonly string[]).includes(r.seat)) counts[r.seat as SeatId] = r.n;
  return counts;
}
