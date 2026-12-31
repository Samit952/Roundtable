// When a limit message says the seat comes back (A10). Every CLI words it its own way:
//   Claude Code   "resets 3:45pm", "resets Mon 12:00am", "limit reached|<unix seconds>"
//   Codex CLI     "try again at 3:05 PM", "try again at Jan 2nd, 2027 9:12 AM", "try again in 1h30m"
//   agy           "Your quota will reset after 21h17m41s", "Resets in 45m", "resume using this model at 1/2/2027, 5:14:47 PM"
import { toIso } from "./readings.js";

const MINUTE = 60_000;
const DAY = 86_400_000;

/** A time this recently gone by is the reset itself (a clock a little fast, a message a little late). */
const JUST_PASSED_MS = 15 * MINUTE;
/** ... and the seat gets this long before the next try. */
const SOON_MS = 10 * MINUTE;
/** No limit lasts longer than a month; anything later was misread. */
const MAX_AHEAD_MS = 35 * DAY;

const UNIT_MS: [RegExp, number][] = [
  [/^(?:ms|millis)/, 1],
  [/^s/, 1000],
  [/^mo/, 30 * DAY],
  [/^m/, MINUTE],
  [/^h/, 60 * MINUTE],
  [/^d/, DAY],
  [/^w/, 7 * DAY],
];
const UNIT = "(?:milliseconds?|millis|ms|seconds?|secs?|s|months?|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w)";
const PART = `\\d+(?:\\.\\d+)?\\s*${UNIT}(?![a-z])`;
/** "in 2 days 3 hours", "after 21h17m41s", "in about 45 minutes and 10 seconds". */
const DURATION = new RegExp(`\\b(?:in|after|for|wait)\\s+(?:about\\s+|another\\s+|at least\\s+)?((?:\\d+(?:\\.\\d+)?\\s*${UNIT}(?:[\\s,]*(?:and\\s+)?(?=\\d))?)*${PART})`, "i");

function durationMs(text: string): number | null {
  const m = DURATION.exec(text);
  if (!m?.[1]) return null;
  let total = 0;
  for (const [, n, unit] of m[1].matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT})`, "gi"))) {
    total += Number(n) * (UNIT_MS.find(([re]) => re.test((unit ?? "").toLowerCase()))?.[1] ?? 0);
  }
  return total;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";

type Wall = { year: number; month: number; day: number; hour: number; minute: number };

/** The clock on the wall in a time zone (this computer's own when none is given or it isn't known). */
function wallAt(ms: number, zone: string | null): Wall & { weekday: number } {
  const d = new Date(ms);
  if (zone) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(d);
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const w = { year: n("year"), month: n("month") - 1, day: n("day"), hour: n("hour"), minute: n("minute") };
    return { ...w, weekday: new Date(Date.UTC(w.year, w.month, w.day)).getUTCDay() };
  }
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), weekday: d.getDay() };
}

/** The moment that wall clock shows this time. Day numbers past the month's end roll over, like Date's. */
function fromWall(w: Wall, zone: string | null): number {
  if (!zone) return new Date(w.year, w.month, w.day, w.hour, w.minute).getTime();
  const asUtc = Date.UTC(w.year, w.month, w.day, w.hour, w.minute);
  let guess = asUtc;
  // Twice: the first correction can cross a daylight saving change.
  for (let i = 0; i < 2; i++) {
    const seen = wallAt(guess, zone);
    guess += asUtc - Date.UTC(seen.year, seen.month, seen.day, seen.hour, seen.minute);
  }
  return guess;
}

function knownZone(text: string): string | null {
  const name = /\(\s*([A-Za-z_]+(?:\/[A-Za-z_+-]+[0-9]*)+|UTC|GMT)\s*\)/.exec(text)?.[1] ?? (/\d\s*(?:am|pm)?\s+(?:UTC|GMT)\b/i.test(text) ? "UTC" : null);
  if (!name) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

/** "4pm", "3:45 PM", "16:00", "Mon 4pm", "Dec 31 at 4pm", "Jan 2nd, 2027 9:12 AM", "tomorrow at 9am". */
function wallTime(said: string, now: number): number | null {
  const zone = knownZone(said);
  const today = wallAt(now, zone);

  const t = /(?:^|[^\d:])(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])\.?m\b/i.exec(said) ?? /(?:^|[^\d:])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/.exec(said);
  let hour = 0;
  let minute = 0;
  if (t) {
    hour = Number(t[1]);
    minute = Number(t[2] ?? 0);
    if (t[3]) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (t[3].toLowerCase() === "p" ? 12 : 0);
    }
    if (minute > 59) return null;
  }

  const monthFirst = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s+(20\\d{2})\\b)?`, "i").exec(said);
  const dayFirst = monthFirst ? null : new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?:,?\\s+(20\\d{2})\\b)?`, "i").exec(said);
  const numbers = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(said);
  const at = (year: number, month: number, day: number) => fromWall({ year, month, day, hour, minute }, zone);

  if (monthFirst || dayFirst || numbers) {
    const month = numbers ? Number(numbers[2]) - 1 : MONTHS.indexOf((monthFirst?.[1] ?? dayFirst?.[2] ?? "").toLowerCase());
    const day = Number(numbers?.[3] ?? monthFirst?.[2] ?? dayFirst?.[1]);
    const year = numbers?.[1] ?? monthFirst?.[3] ?? dayFirst?.[3];
    if (year) return at(Number(year), month, day);
    // No year: this one, or the next when that day is long gone (a December message about January).
    const thisYear = at(today.year, month, day);
    return thisYear < now - 180 * DAY ? at(today.year + 1, month, day) : thisYear;
  }

  // 1/2/2027 is another day in another country: the first of the two still ahead, since trying too early only costs one try.
  const slashed = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(said);
  if (slashed) {
    const [a, b, year] = [Number(slashed[1]), Number(slashed[2]), Number(slashed[3])];
    const days = [[a, b] as const, [b, a] as const].filter(([month, day]) => month >= 1 && month <= 12 && day >= 1 && day <= 31).map(([month, day]) => at(year, month - 1, day));
    return days.filter((ms) => ms > now - JUST_PASSED_MS).sort((x, y) => x - y)[0] ?? null;
  }

  const weekday = /\b(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rs|rsday|urday)?\b/i.exec(said);
  if (weekday?.[1]) {
    const ahead = (DAYS.indexOf(weekday[1].toLowerCase()) - today.weekday + 7) % 7;
    const when = at(today.year, today.month, today.day + ahead);
    return when <= now - JUST_PASSED_MS ? at(today.year, today.month, today.day + ahead + 7) : when;
  }

  if (/\btomorrow\b/i.test(said)) return at(today.year, today.month, today.day + 1);
  if (!t) return null;
  const when = at(today.year, today.month, today.day);
  return when <= now - JUST_PASSED_MS ? at(today.year, today.month, today.day + 1) : when;
}

/** When a limit message says the seat comes back, always in the future; null when it doesn't say, or names a time long gone. */
export function limitResetFromText(text: string, now: Date): string | null {
  const from = now.getTime();
  const answer = (ms: number | null): string | null => {
    if (ms === null || !Number.isFinite(ms) || ms > from + MAX_AHEAD_MS || ms <= from - JUST_PASSED_MS) return null;
    return new Date(ms <= from ? from + SOON_MS : ms).toISOString();
  };

  const stamp = /\|\s*(\d{13}|\d{10})\b/.exec(text);
  if (stamp?.[1]) return answer(Date.parse(toIso(Number(stamp[1])) ?? ""));

  // As the server's own JSON has it.
  const field = /["'](?:resets?_at|resets?_in_seconds)["']\s*:\s*["']?(\d{1,13})\b/i.exec(text);
  if (field?.[1]) return answer(/in_seconds/i.test(field[0]) ? from + Number(field[1]) * 1000 : Date.parse(toIso(Number(field[1])) ?? ""));

  const header = /\bretry[ -]after["']?\s*[:=]\s*["']?(\d+)\b(?!\s*[a-z])/i.exec(text);
  if (header?.[1]) return answer(from + Number(header[1]) * 1000);

  // Only the words right after "resets", "try again" and the like say when.
  for (const m of text.matchAll(/\b(?:resets?|refresh(?:es)?|resume|try(?:ing)? again|retry(?:ing)?|available(?: again)?|be back|comes? back|back|wait|until)\b/gi)) {
    const rest = text.slice(m.index);
    const said = (/^[\s\S]{0,90}?(?=\.\s|\n|$)/.exec(rest.slice(m[0].length))?.[0] ?? rest.slice(m[0].length, m[0].length + 90)).trimStart();

    const iso = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/.exec(said);
    const lasts = durationMs(m[0].toLowerCase() === "wait" ? `wait ${said}` : said);
    const when = answer(iso ? Date.parse(iso[0]) : lasts !== null ? from + lasts : wallTime(said, from));
    if (when) return when;
  }
  return null;
}
