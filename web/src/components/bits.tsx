import type { CSSProperties } from "react";
import { SEAT_INFO, STATE_LABELS, canStartSeat, type SeatId, type TaskInfo, type TaskState } from "../../../shared/types.ts";

export function seatStyle(seat: SeatId | null): CSSProperties {
  return { "--seat-color": seat ? `var(--seat-${seat})` : "var(--color-muted)" } as CSSProperties;
}

/** The seat's swatch and name; "Chair picks" when no seat is set yet. */
export function SeatBadge({ seat }: { seat: SeatId | null }) {
  return (
    <span className="seat-badge" style={seatStyle(seat)}>
      <span className="swatch" aria-hidden="true" />
      {seat ? SEAT_INFO[seat].name : "Chair picks"}
    </span>
  );
}

/** A one-line task: the Chair fills in the title, details, seat and done-when later. */
export function ChairFillsTag({ task }: { task: Pick<TaskInfo, "chairFills"> }) {
  return task.chairFills ? <span className="tag-chair">Chair will fill in the details</span> : null;
}

export function StateChip({ state }: { state: TaskState }) {
  return (
    <span className="state-chip" data-state={state}>
      {STATE_LABELS[state]}
    </span>
  );
}

/** A7: a handoff or hands-on task in Working is waiting for the user. */
export function waitingOnYou(task: Pick<TaskInfo, "seat" | "state">): string | null {
  if (task.state !== "working" || !task.seat) return null;
  const mode = SEAT_INFO[task.seat].mode;
  if (mode === "handoff") return "Waiting for you to paste the answer";
  if (mode === "hands-on") return "Waiting for your commits in the Antigravity app";
  return null;
}

/** A task Start can run: its seat is automatic (A5), or it has no seat yet and Start asks for one. */
export function isAutomaticTask(task: Pick<TaskInfo, "seat">): boolean {
  return task.seat === null || SEAT_INFO[task.seat].mode === "automatic";
}

/**
 * A queued task (from an approved plan or "@seat ...") starts by itself.
 * Says what it is waiting for, or null when it isn't queued.
 */
export function queuedText(task: Pick<TaskInfo, "queued" | "state" | "seat" | "dependsOn">, tasks: Pick<TaskInfo, "id" | "state">[]): string | null {
  if (!task.queued || task.state !== "todo" || !task.seat) return null;
  if (!canStartSeat(task.seat)) return `Roundtable can't run the ${SEAT_INFO[task.seat].name} by itself yet, so this waits in To do until it can.`;
  const open = task.dependsOn.filter((d) => tasks.find((t) => t.id === d)?.state !== "done");
  if (open.length > 0) return `Starts by itself once ${open.map((d) => `#${d}`).join(" and ")} ${open.length === 1 ? "is" : "are"} done.`;
  return `Starts as soon as ${SEAT_INFO[task.seat].name} is free.`;
}

/** "round 2 of 3", only once the check loop has started. */
export function roundText(round: number, maxRounds: number): string | null {
  return round > 0 ? `round ${round} of ${maxRounds}` : null;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
