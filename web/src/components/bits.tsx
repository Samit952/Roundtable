import type { CSSProperties } from "react";
import { SEAT_INFO, type SeatId, type TaskInfo, type TaskState } from "../../../shared/types.ts";
import { StateBadge } from "./ui.tsx";

export function seatStyle(seat: SeatId | null): CSSProperties {
  return { "--seat-color": seat ? `var(--seat-${seat})` : "var(--color-muted)" } as CSSProperties;
}

export { SeatBadge } from "./ui.tsx";

/** A one-line task: the Chair fills in the title, details, seat and done-when later. */
export function ChairFillsTag({ task }: { task: Pick<TaskInfo, "chairFills"> }) {
  return task.chairFills ? <span className="text-xs text-ink-3 italic">Chair will fill in the details</span> : null;
}

export function StateChip({ state }: { state: TaskState }) {
  return <StateBadge state={state} />;
}

/** A7: a handoff or hands-on task in Working is waiting for the user. */
export function waitingOnYou(task: Pick<TaskInfo, "seat" | "state">): string | null {
  if (task.state !== "working" || !task.seat) return null;
  const mode = SEAT_INFO[task.seat].mode;
  if (mode === "handoff") return "Waiting for you to paste the answer";
  if (mode === "hands-on") return "Waiting for your commits in the Antigravity app";
  return null;
}


/**
 * A queued task (from an approved plan or "@seat ...") starts by itself.
 * Says what it is waiting for, or null when it isn't queued.
 */
export function queuedText(task: Pick<TaskInfo, "queued" | "state" | "seat" | "dependsOn">, tasks: Pick<TaskInfo, "id" | "state">[]): string | null {
  if (!task.queued || task.state !== "todo" || !task.seat) return null;
  const open = task.dependsOn.filter((d) => tasks.find((t) => t.id === d)?.state !== "done");
  if (open.length > 0) return `Starts by itself once ${open.map((d) => `#${d}`).join(" and ")} ${open.length === 1 ? "is" : "are"} done.`;
  const mode = SEAT_INFO[task.seat].mode;
  const what = mode === "automatic" ? "Starts" : mode === "handoff" ? "The prompt is ready to copy" : "The folder is ready to open";
  return `${what} as soon as ${SEAT_INFO[task.seat].name} is free.`;
}

/** "round 2 of 3", once a run has started. Past the limit (rounds you asked for), just "round 4". */
export function roundText(round: number, maxRounds: number): string | null {
  if (round <= 0) return null;
  return round <= maxRounds ? `round ${round} of ${maxRounds}` : `round ${round}`;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
