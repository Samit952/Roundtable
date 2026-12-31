// The usage-limit decisions (A10), as pure code tested directly: is a seat out
// of usage, when does a limit message say it comes back, which seat takes a
// moved task, and which alert levels are due.
import { SEAT_IDS, SEAT_INFO, shownPct, type SeatId, type SeatOut, type SeatUsage, type UsageAlert, type UsageWindow } from "../../shared/types.js";
import type { SavedOut } from "../db/limits.js";

const WINDOW_NAMES = { fiveHour: "5-hour", weekly: "weekly" } as const;

/**
 * Is a seat out of usage now? Yes when you or a run said so and that time hasn't
 * passed, or when a meter shows 100% in a window that hasn't reset. A full meter doesn't
 * count while runs go on with paid extra usage.
 */
export function seatOut(usage: SeatUsage | null, saved: SavedOut | undefined, now: Date): SeatOut | null {
  if (saved && new Date(saved.until).getTime() > now.getTime()) return { until: saved.until, reason: saved.reason, manual: true };
  if (!usage || usage.extra) return null;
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

/** Limit stops in a row, with little done in between, after which a task stops trying and waits in Failed. */
export const MAX_LIMIT_STOPS = 3;
/** A run shorter than this got little done, whatever it changed. */
const REAL_RUN_MS = 2 * 60_000;

/** Did a run that hit its limit get something done first? */
export function madeProgress(run: { files: readonly unknown[]; startedAt: string; endedAt: string | null } | null, now: Date): boolean {
  if (!run || run.files.length === 0) return false;
  return (run.endedAt ? new Date(run.endedAt).getTime() : now.getTime()) - new Date(run.startedAt).getTime() >= REAL_RUN_MS;
}

/** What can stand before "limit" when a CLI means the plan's own limit ("context limit" and "turn limit" are something else). */
const PLAN_LIMIT = "(?:usage|rate|session|daily|weekly|monthly|hourly|(?:5|five)[- ]hours?|(?:7|seven)[- ]days?|spend(?:ing)?|individual|org(?:ani[sz]ation)?(?:'s)?|workspace|team|account(?:'s)?|plan(?:'s)?|request|message|quota|claude(?:'s)?|opus|sonnet|haiku|fable|codex|gemini|antigravity|pro|max|plus|free|extra|current|model|ai)";

/**
 * A reading from before you said "It's back" (a new plan, an early reset): its full
 * windows count as reset until a newer reading arrives.
 */
export function sinceBack(usage: SeatUsage | null, backAt: string | undefined): SeatUsage | null {
  if (!usage || !backAt || usage.readAt > backAt) return usage;
  const free = (w: UsageWindow | null) => (w && w.pct >= 100 ? { ...w, reset: true, resetsAt: null } : w);
  return { ...usage, fiveHour: free(usage.fiveHour), weekly: free(usage.weekly) };
}

/**
 * How each CLI says that the plan or account has nothing left. Kept close to their real
 * messages, because a match holds every task of that seat:
 *   Claude Code  "You've hit your session limit", "Claude AI usage limit reached|<time>", "5-hour limit
 *                reached - resets 3pm", "You're out of extra usage", "Credit balance is too low",
 *                "Request rejected (429)", "This request would exceed your account's rate limit"
 *   Codex CLI    "You've hit your usage limit", "exceeded retry limit, last status: 429 Too Many Requests",
 *                "Rate limit reached for gpt-...", "Quota exceeded", "insufficient_quota"
 *   agy          "RESOURCE_EXHAUSTED", "Individual quota reached", "You have exhausted your capacity on this
 *                model. Your quota will reset after ...", "You have reached the quota limit for <model>.
 *                You can resume using this model at 1/2/2027, 5:14:47 PM."
 */
const LIMIT_MESSAGES: RegExp[] = [
  new RegExp(`\\b(?:hit|reached|exceeded|exceeds?|used up|exhausted) your (?:${PLAN_LIMIT} (?:\\d(?:\\.\\d)? )?){0,4}(?:limits?|quota|spend cap|credits|capacity on this model)\\b`, "i"),
  new RegExp(`\\byou(?:'ve| have)? (?:hit|reached|exceeded) the (?:${PLAN_LIMIT} ){1,4}(?:limits?|quota)\\b`, "i"),
  new RegExp(`\\b${PLAN_LIMIT}[ _]limits?[ _](?:has been |have been |was |is )?(?:reached|exceeded|hit)\\b`, "i"),
  new RegExp(`\\b${PLAN_LIMIT}[ _]limits?\\b[^.\\n]{0,40}\\b(?:try again|retry (?:in|at|after)|resets?)\\b`, "i"),
  /\blimit reached\s*(?:\|\s*\d{10}|[^\w\n]{1,3}\s*resets?\b)/i,
  /\brate_limit_error\b|\busage_not_included\b/i,
  /\b(?:you(?:'|\u2019)re|you are|(?:workspace|organi[sz]ation|account|plan|seat) is|(?:have|you've) run|ran) out of (?:extra |included |ai )?(?:usage|credits?|quota)\b/i,
  /(?<!\b(?:disk|storage|space) )\bquota (?:has been |was |is )?(?:exceeded|exhausted|reached)\b|\bquota will reset\b|\bspend(?:ing)? cap reached\b/i,
  /\bresource[ _]?exhausted\b|\binsufficient[ _]quota\b/i,
  /\bcredit balance is too low\b/i,
  /\brequest rejected \(429\)|(?:\bapi error|\bstatus(?: code)?|\bcode|\berror|\bhttp(?:\/[\d.]+)?)\W{0,3}429\b|\b429\W{1,3}(?:too many requests|rate limit)/i,
  /\berror\W{1,3}too many requests\b/i,
];

/** Said about something other than the plan's limit: taken out before looking. */
const NOT_THE_LIMIT: RegExp[] = [
  /\bnot (?:your|a|the) usage limit\b/gi,
  // A heads-up while there is still usage left.
  /\bapproaching (?:your |the )?[^\n]{0,40}?\blimit\b[^\n]{0,80}/gi,
  /\bused \d{1,2}(?:\.\d+)?% of your [^\n]{0,40}?\blimit\b[^\n]{0,80}/gi,
  // GitHub's own limit, as git and gh print it.
  /\bAPI rate limit exceeded for\b/gi,
  // Google's servers are full, not your quota.
  /\b(?:429\W+)?resource[ _]?exhausted\b[^\n]{0,80}\bno capacity available\b/gi,
  // A 429 from somewhere else (npm's registry, GitHub), as tools print it: with the address next to it, on either side.
  /\b429\b[^\n]{0,60}?https?:\/\/(?![\w.-]*(?:anthropic|claude|openai|chatgpt|googleapis|google|antigravity)\.(?:com|ai|google|dev))\S+/gi,
  /https?:\/\/(?![\w.-]*(?:anthropic|claude|openai|chatgpt|googleapis|google|antigravity)\.(?:com|ai|google|dev))\S+[^\n]{0,60}?\b429\b(?:[ :]+too many requests\b)?/gi,
];

/** Does a run's error text read as "out of usage"? */
export function isLimitText(text: string): boolean {
  const said = NOT_THE_LIMIT.reduce((t, re) => t.replace(re, " "), text.replace(/\u2019/g, "'"));
  return LIMIT_MESSAGES.some((re) => re.test(said));
}

export { limitResetFromText } from "./limit-time.js";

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
export type DueAlert = { seat: SeatId; period: UsageAlert["period"]; periodKey: string; level: number; text: string; expiresAt: string | null };

function windowAlerts(seat: SeatId, key: "fiveHour" | "weekly", w: UsageWindow | null, levels: number[]): DueAlert[] {
  if (!w || w.reset) return [];
  const passed = levels.filter((l) => w.pct >= l);
  if (passed.length === 0) return [];
  const name = WINDOW_NAMES[key];
  const periodKey = w.resetsAt ?? "unknown";
  return passed.map((level) => ({
    seat,
    period: key === "fiveHour" ? "five_hour" : "seven_day",
    periodKey,
    level,
    text: `${SEAT_INFO[seat].name} has used ${shownPct(w.pct)}% of its ${name} limit (alert at ${level}%).`,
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
    const list = u ? [...windowAlerts(seat, "fiveHour", u.fiveHour, levels[seat]), ...windowAlerts(seat, "weekly", u.weekly, levels[seat])] : [];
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
