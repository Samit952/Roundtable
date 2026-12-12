// The usage-limit decisions (A10), as pure code tested directly: is a seat out
// of usage, when does a limit message say it comes back, which seat takes a
// moved task, and which alert levels are due.
import { SEAT_IDS, SEAT_INFO, type SeatId, type SeatOut, type SeatUsage, type UsageWindow } from "../../shared/types.js";
import type { SavedOut } from "../db/limits.js";
import { toIso } from "./readings.js";

const WINDOW_NAMES = { fiveHour: "5-hour", weekly: "weekly" } as const;

/**
 * Is a seat out of usage now? Yes when you or a run said so and that time hasn't
 * passed, or when a meter shows 100% in a window that hasn't reset.
 */
export function seatOut(usage: SeatUsage | null, saved: SavedOut | undefined, now: Date): SeatOut | null {
  if (saved && new Date(saved.until).getTime() > now.getTime()) return { until: saved.until, reason: saved.reason, manual: true };
  if (!usage) return null;
  const full = (["fiveHour", "weekly"] as const).flatMap((k) => {
    const w = usage[k];
    return w && !w.reset && w.pct >= 100 ? [{ k, w }] : [];
  });
  if (full.length === 0) return null;
  // The window that comes back last decides.
  const last = full.reduce((a, b) => ((b.w.resetsAt ?? "") > (a.w.resetsAt ?? "") ? b : a));
  const name = WINDOW_NAMES[last.k];
  return { until: last.w.resetsAt, reason: `${name[0]?.toUpperCase()}${name.slice(1)} usage at 100%`, manual: false };
}

/** Words that mean a seat ran out of usage (Claude Code, agy, Codex messages). */
const LIMIT_WORDS =
  /usage limit|rate[ _-]?limit|limit reached|hit your limit|reached your limit|out of (?:usage|credits|quota)|quota (?:exceeded|exhausted)|resource[ _]?exhausted|too many requests|(?:status|code|error|http)\W{0,3}429\b|\b429\b(?=.{0,40}(?:too many|rate|quota|limit))|insufficient[ _]quota/i;

/** Does a run's error text read as "out of usage"? */
export function isLimitText(text: string): boolean {
  return LIMIT_WORDS.test(text);
}

/**
 * When a limit message says the seat comes back, or null when it doesn't say.
 * Reads Claude Code's "limit reached|<unix seconds>", "try again in 3 hours",
 * "resets at 4pm", and plain ISO times.
 */
export function limitResetFromText(text: string, now: Date): string | null {
  const stamp = /\|\s*(\d{10}|\d{13})\b/.exec(text);
  if (stamp?.[1]) return toIso(Number(stamp[1]));

  const inN = /(?:try again|retry|resets?|available(?: again)?|back)\s+in\s+(?:about\s+)?(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i.exec(text);
  if (inN?.[1] && inN[2]) {
    const unit = inN[2].toLowerCase();
    const ms = unit.startsWith("s") ? 1000 : unit.startsWith("m") ? 60_000 : unit.startsWith("h") ? 3_600_000 : 86_400_000;
    return new Date(now.getTime() + Number(inN[1]) * ms).toISOString();
  }

  const iso = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(text);
  if (iso?.[1]) {
    const t = toIso(iso[1]);
    if (t && new Date(t).getTime() > now.getTime()) return t;
  }

  const at = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (at?.[1] && at[3]) {
    let hour = Number(at[1]) % 12;
    if (at[3].toLowerCase() === "pm") hour += 12;
    const d = new Date(now);
    d.setHours(hour, Number(at[2] ?? 0), 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d.toISOString();
  }
  return null;
}

/** The seat a moved task goes to: turned on, not out, under "stop at", with the most room; ties in A5 order. */
export function pickMoveSeat(
  from: SeatId,
  enabled: readonly SeatId[],
  usage: Record<SeatId, SeatUsage | null>,
  out: Record<SeatId, SeatOut | null>,
  stopAt: number,
  highest: (u: SeatUsage | null) => number | null,
): SeatId | null {
  const options = SEAT_IDS.filter((s) => s !== from && enabled.includes(s) && !out[s]).map((s) => ({ s, used: highest(usage[s]) }));
  // Unknown usage (Codex, or no reading yet) counts as half used.
  const fits = options.filter((o) => (o.used ?? 0) < stopAt);
  if (fits.length === 0) return null;
  return fits.reduce((a, b) => ((b.used ?? 50) < (a.used ?? 50) ? b : a)).s;
}

/** One alert that should fire now (A10): a level a window passed, or "out of usage". */
export type DueAlert = { seat: SeatId; period: string; periodKey: string; level: number; text: string; expiresAt: string | null };

function windowAlerts(seat: SeatId, key: "fiveHour" | "weekly", w: UsageWindow | null, levels: number[], readAt: string): DueAlert[] {
  if (!w || w.reset) return [];
  const passed = levels.filter((l) => w.pct >= l);
  if (passed.length === 0) return [];
  const name = WINDOW_NAMES[key];
  // A window with no reset time is told apart by the day it was read.
  const periodKey = w.resetsAt ?? `read-${readAt.slice(0, 10)}`;
  return passed.map((level) => ({
    seat,
    period: key === "fiveHour" ? "five_hour" : "seven_day",
    periodKey,
    level,
    text: `${SEAT_INFO[seat].name} has used ${Math.round(w.pct)}% of its ${name} limit (alert at ${level}%).`,
    expiresAt: w.resetsAt,
  }));
}

/** Every alert the readings call for. The database keeps each one to once per window. */
export function dueAlerts(
  usage: Record<SeatId, SeatUsage | null>,
  out: Record<SeatId, SeatOut | null>,
  levels: Record<SeatId, number[]>,
): DueAlert[] {
  return SEAT_IDS.flatMap((seat) => {
    const u = usage[seat];
    const list = u ? [...windowAlerts(seat, "fiveHour", u.fiveHour, levels[seat], u.readAt), ...windowAlerts(seat, "weekly", u.weekly, levels[seat], u.readAt)] : [];
    const o = out[seat];
    if (o) {
      list.push({
        seat,
        period: "out",
        periodKey: o.until ?? "unknown",
        level: 100,
        text: `${SEAT_INFO[seat].name} is out of usage (${o.reason.charAt(0).toLowerCase()}${o.reason.slice(1)}). Its tasks follow the table's limit rule.`,
        expiresAt: o.until,
      });
    }
    return list;
  });
}
