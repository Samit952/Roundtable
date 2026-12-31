import type { SeatId, TaskInfo } from "../../shared/types.js";

/**
 * The seats that have a task at this table, so a queued one waits. A task in Checking
 * counts too: a failed check sends it straight back to the same seat.
 */
export function busySeats(tasks: readonly Pick<TaskInfo, "seat" | "state" | "running">[]): Set<SeatId> {
  return new Set(tasks.flatMap((t) => (t.seat && (t.running || t.state === "working" || t.state === "checking") ? [t.seat] : [])));
}
