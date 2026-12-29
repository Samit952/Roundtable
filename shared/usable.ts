// Can an AI be used right now? One answer for everything that asks: Start, the next
// round, a conflict fix, "Move it", plans, the queue and the page. Pure, tested directly.
import { SEAT_IDS, SEAT_INFO, shownPct, type SeatConfig, type SeatId, type SeatUsage, type UsageResponse, type UsageWindow } from "./types.js";

/** Why an AI can't be used, or for "full" why it gets no new work while another one has room. */
export type SeatProblem = {
  why: "off" | "missing" | "signed-out" | "out" | "full";
  /** One plain sentence. */
  text: string;
  /** What to do about it, for "missing" and "signed-out". */
  fix?: string;
  fixIsCommand?: boolean;
};

export type SeatView = Pick<UsageResponse, "seats" | "out" | "stopAt" | "setup">;
type Seats = { seats: readonly Pick<SeatConfig, "seat" | "enabled">[] };

/** The highest % a seat has used in any window that hasn't reset yet. Null when nothing is known. */
export function highestUse(u: SeatUsage | null | undefined): number | null {
  if (!u) return null;
  const live = [u.fiveHour, u.weekly].filter((w): w is UsageWindow => w !== null && !w.reset);
  return live.length > 0 ? Math.max(...live.map((w) => w.pct)) : null;
}

/** The first thing that is in the way of using this AI at this table, or null. Without `view` only the table's switch counts. */
export function seatProblem(seat: SeatId, table: Seats, view: SeatView | null | undefined): SeatProblem | null {
  const name = SEAT_INFO[seat].name;
  if (!table.seats.find((s) => s.seat === seat)?.enabled) return { why: "off", text: `${name} is off at this table.` };
  if (!view) return null;
  const setup = view.setup[seat];
  const fix = setup.fix ? { fix: setup.fix, fixIsCommand: setup.fixIsCommand === true } : {};
  if (setup.status === "missing") return { why: "missing", text: `${name} isn't installed on this computer.`, ...fix };
  if (setup.status === "signed-out") return { why: "signed-out", text: `${name} isn't signed in.`, ...fix };
  if (view.out[seat]) return { why: "out", text: `${name} is out of usage.` };
  const used = highestUse(view.seats[seat]) ?? 0;
  if (used >= view.stopAt) return { why: "full", text: `${name} has used ${shownPct(used)}% of its limit.` };
  return null;
}

/** The problem with what to do about it: "Claude Code isn't signed in. Run this in a terminal: claude auth login". */
export function problemText(p: SeatProblem): string {
  if (!p.fix) return p.text;
  return `${p.text} ${p.fixIsCommand ? `Run this in a terminal: ${p.fix}` : `${p.fix}.`}`;
}

/** A program that isn't there or isn't signed in: no run can work, now or later, until you do something. */
export function needsSetup(p: SeatProblem | null | undefined): boolean {
  return p?.why === "missing" || p?.why === "signed-out";
}

/**
 * Is there no point in starting this AI yourself either? Codex may try although it says it
 * isn't signed in: it can also run with a key or a provider of its own, which that doesn't show.
 */
export function cannotStart(seat: SeatId, p: SeatProblem | null): boolean {
  return needsSetup(p) && !(seat === "codex" && p?.why === "signed-out");
}

/**
 * The AIs new work may go to: on, installed, signed in and with room. When none has
 * room, the nearly full ones; when all of those are out of usage, the ones that are out.
 * When nothing works at all, the ones that are on, so a plan can still be made.
 */
export function assignableSeats(table: Seats, view: SeatView | null | undefined): SeatId[] {
  const on = SEAT_IDS.filter((s) => table.seats.find((x) => x.seat === s)?.enabled).map((s) => ({ s, why: seatProblem(s, table, view)?.why }));
  for (const why of [undefined, "full", "out"] as const) {
    const some = on.filter((o) => o.why === why).map((o) => o.s);
    if (some.length > 0) return some;
  }
  return on.map((o) => o.s);
}
