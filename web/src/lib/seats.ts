// What the page offers and says about AIs, from the one answer in shared/usable.ts.
import { CHAIR_SEATS, SEAT_INFO, type ChairSeat, type CheckItem, type CheckStatus, type SeatConfig, type SeatId, type TableInfo, type TaskInfo, type UsageResponse } from "../../../shared/types.ts";
import { needsSetup, seatProblem } from "../../../shared/usable.ts";

/** Can the setup go on without this one? Of Claude Code and Codex CLI you need one, so either is optional once the other works. */
export function canDoWithout(item: CheckItem, all: readonly CheckItem[]): boolean {
  const other = item.id === "claude" ? "codex" : item.id === "codex" ? "claude" : null;
  if (item.optional || other === null) return item.optional;
  return item.status !== "ok" && all.some((c) => c.id === other && c.status === "ok");
}

type Seats = Pick<TableInfo, "seats">;
export type SeatChoice = { seat: SeatId; text: string };

/** A seat as a dropdown choice. `turnsOn`: saving turns on one that is off. */
function optionText(s: SeatConfig, usage: UsageResponse | undefined, role: boolean, turnsOn: boolean): string {
  const name = SEAT_INFO[s.seat].name;
  // Asked as if it were on: what is wrong with the AI itself counts first.
  const why = seatProblem(s.seat, { seats: [{ seat: s.seat, enabled: true }] }, usage)?.why;
  if (why === "missing") return `${name} (not installed)`;
  if (!s.enabled) return turnsOn ? `${name} (off, turn on)` : `${name} (off)`;
  if (why === "signed-out") return `${name} (not signed in)`;
  if (why === "out") return `${name} (out of usage)`;
  return role && s.role ? `${name}: ${s.role}` : name;
}

/** The AIs a list offers: the ones on this computer, and the one that is picked already. `off`: also those turned off at the table. `role`: with its role behind the name. */
export function seatChoices(table: Seats, usage: UsageResponse | undefined, o: { off?: boolean; current?: SeatId | null; role?: boolean } = {}): SeatChoice[] {
  return table.seats
    .filter((s) => s.seat === o.current || ((o.off || s.enabled) && seatProblem(s.seat, { seats: [{ seat: s.seat, enabled: true }] }, usage)?.why !== "missing"))
    .map((s) => ({ seat: s.seat, text: optionText(s, usage, o.role ?? true, o.off ?? false) }));
}

/** The AI to suggest for a start by hand: Claude Code when it can work, else the first one that can. Null when none can. */
export function suggestedSeat(table: Seats, usage: UsageResponse | undefined): SeatId | null {
  const problem = (s: SeatId) => seatProblem(s, table, usage);
  const can = table.seats.map((s) => s.seat).filter((s) => problem(s)?.why !== "off" && !needsSetup(problem(s)));
  can.sort((a, b) => Number(b === "claude") - Number(a === "claude"));
  return can.find((s) => problem(s)?.why !== "out") ?? can[0] ?? null;
}

/**
 * Why a queued task doesn't start although its turn may have come: its AI is off or can't
 * run. `short` for lists and boxes, `text` with what to do. Null: it starts by itself.
 */
export function heldBack(task: Pick<TaskInfo, "queued" | "state" | "seat">, table: Seats, usage: UsageResponse | undefined): { short: string; text: string } | null {
  if (!task.queued || task.state !== "todo" || !task.seat) return null;
  const name = SEAT_INFO[task.seat].name;
  switch (seatProblem(task.seat, table, usage)?.why) {
    case "off":
      return { short: `${name} is off`, text: `${name} is off. Turn it on or pick another seat.` };
    case "missing":
      return { short: `${name} isn't installed`, text: `${name} isn't installed. Install it or pick another seat.` };
    case "signed-out":
      return { short: `${name} isn't signed in`, text: `${name} isn't signed in. Sign in or pick another seat.` };
    default:
      return null;
  }
}

/**
 * The Chair the setup starts with: the current one, unless it is off or its program is
 * missing or not signed in and the other one works. `chosen`: you picked it here, so only
 * one that can't be the Chair at all is replaced.
 */
export function startingChair(chair: ChairSeat, chosen: boolean, status: (id: ChairSeat) => CheckStatus | undefined, on: (id: ChairSeat) => boolean): ChairSeat {
  const possible = (id: ChairSeat) => on(id) && status(id) !== "missing";
  const works = (id: ChairSeat) => possible(id) && status(id) !== "signed-out";
  if (works(chair) || (chosen && possible(chair))) return chair;
  return CHAIR_SEATS.find(works) ?? (possible(chair) ? chair : (CHAIR_SEATS.find(possible) ?? chair));
}
