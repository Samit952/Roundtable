// Reading usage numbers (A10). Pure code, tested directly.
//
// Claude Code: every headless run prints a `rate_limit_event` line, saved as a
// `rate_limit` run event, with `unifiedWindows.five_hour` and `.seven_day`, each
// `utilization` (0 to 1) and `resetsAt` (unix seconds). The newest one wins.
//
// Antigravity CLI: `agy usage --json` lists, per model group, a weekly and a
// 5-hour bucket with `remaining_fraction` and `reset_time`. The exact nesting
// hasn't been recorded yet (open question 2), so the reader walks the JSON
// for any object with a remaining fraction and tells the windows apart by the
// words around it. The fullest bucket per window is shown: that is the one
// that stops the seat first.
import { SEAT_MODELS } from "../../shared/models.js";
import type { SeatUsage, UsageWindow } from "../../shared/types.js";

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** An ISO time from unix seconds, unix milliseconds or a date string. */
export function toIso(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function clampPct(fraction: number): number {
  return Math.max(0, Math.min(100, Math.round(fraction * 1000) / 10));
}

function windowFrom(fractionUsed: number, resetsAt: string | null, now: Date): UsageWindow {
  const reset = resetsAt !== null && new Date(resetsAt).getTime() <= now.getTime();
  return { pct: clampPct(fractionUsed), resetsAt, reset };
}

/** Claude Code's usage from one saved `rate_limit` event's `info`. Null when it has no windows. */
export function claudeUsage(info: unknown, readAt: string, now: Date = new Date()): SeatUsage | null {
  if (!isObj(info)) return null;
  const windows = isObj(info.unifiedWindows) ? info.unifiedWindows : null;
  const one = (key: string): UsageWindow | null => {
    const w = windows && isObj(windows[key]) ? windows[key] : null;
    const u = w ? num(w.utilization) : null;
    if (w && u !== null) return windowFrom(u, toIso(w.resetsAt), now);
    // Older lines carried one window at the top level.
    const top = info.rateLimitType === key ? num(info.utilization) : null;
    return top !== null ? windowFrom(top, toIso(info.resetsAt), now) : null;
  };
  const fiveHour = one("five_hour");
  const weekly = one("seven_day");
  if (!fiveHour && !weekly) return null;
  return { fiveHour, weekly, readAt, source: "Claude Code's last run" };
}

type Bucket = { window: "fiveHour" | "weekly"; used: number; resetsAt: string | null };

const WEEK = /week|7d|seven|7_day|7-day/i;
const FIVE_HOUR = /5h|5_hour|5-hour|five|hour/i;

/** Which window an object is about, from its own text fields and keys, then the path that led to it. */
function windowOf(obj: Json, path: string[]): Bucket["window"] | null {
  const words = [
    ...Object.entries(obj).flatMap(([k, v]) => (typeof v === "string" ? [k, v] : [k])),
    ...path.slice().reverse(),
  ].join(" ");
  // The object's own words count first: a "weekly" bucket inside a "5h"-named group is still weekly.
  const own = Object.entries(obj).flatMap(([k, v]) => (typeof v === "string" ? [k, v] : [])).join(" ");
  if (WEEK.test(own)) return "weekly";
  if (FIVE_HOUR.test(own)) return "fiveHour";
  if (WEEK.test(words)) return "weekly";
  if (FIVE_HOUR.test(words)) return "fiveHour";
  return null;
}

function collect(v: unknown, path: string[], out: Bucket[]): void {
  if (Array.isArray(v)) {
    v.forEach((x, i) => collect(x, [...path, String(i)], out));
    return;
  }
  if (!isObj(v)) return;
  const remaining = num(v.remaining_fraction) ?? num(v.remainingFraction);
  if (remaining !== null) {
    const window = windowOf(v, path);
    if (window) out.push({ window, used: 1 - remaining, resetsAt: toIso(v.reset_time ?? v.resetTime ?? v.resets_at) });
  }
  for (const [k, child] of Object.entries(v)) if (isObj(child) || Array.isArray(child)) collect(child, [...path, k], out);
}

/** A key whose value names models: "models", "model", "model_names" and the like. */
const MODEL_KEY = /^(models?|model_?names?)$/i;
/** agy's own words for a group: "Models within this group: Gemini 4 Hydrogen". */
const GROUP_WORDS = /models? (?:with)?in this group:?\s*(.+)/i;

/** Every model name `agy usage --json` mentions where it lists the account's model groups. */
function modelNames(v: unknown, key: string, out: string[]): void {
  if (typeof v === "string") {
    const m = GROUP_WORDS.exec(v);
    if (m?.[1]) out.push(m[1]);
    else if (MODEL_KEY.test(key)) out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) modelNames(x, key, out);
    return;
  }
  if (isObj(v)) for (const [k, child] of Object.entries(v)) modelNames(child, k, out);
}

/**
 * The catalog models (by id) that `agy usage --json` lists for this account. Empty
 * when it names none: then nothing is known and every model stays in.
 */
export function agyModels(json: unknown, catalog: readonly { id: string; label: string }[]): string[] {
  const names: string[] = [];
  modelNames(json, "", names);
  const text = names.join(" | ").toLowerCase();
  if (!text) return [];
  return catalog.filter((m) => text.includes(m.label.toLowerCase()) || text.includes(m.id.toLowerCase())).map((m) => m.id);
}

/** The Antigravity CLI's usage from `agy usage --json` output. Null when nothing in it reads as a usage window. */
export function agyUsage(stdout: string, readAt: string, now: Date = new Date()): SeatUsage | null {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return null;
  }
  const buckets: Bucket[] = [];
  collect(json, [], buckets);
  const fullest = (window: Bucket["window"]): UsageWindow | null => {
    const list = buckets.filter((b) => b.window === window);
    if (list.length === 0) return null;
    const top = list.reduce((a, b) => (b.used > a.used ? b : a));
    return windowFrom(top.used, top.resetsAt, now);
  };
  const fiveHour = fullest("fiveHour");
  const weekly = fullest("weekly");
  if (!fiveHour && !weekly) return null;
  const models = agyModels(json, SEAT_MODELS.agy.models);
  return { fiveHour, weekly, readAt, source: "agy usage", ...(models.length > 0 ? { models } : {}) };
}

/** The highest % a seat has used in any window that hasn't reset yet. Null when nothing is known. */
export function highestUse(u: SeatUsage | null): number | null {
  if (!u) return null;
  const live = [u.fiveHour, u.weekly].filter((w): w is UsageWindow => w !== null && !w.reset);
  return live.length > 0 ? Math.max(...live.map((w) => w.pct)) : null;
}

/**
 * Claude Code's usage from the file the opt-in status-line bridge saves
 * (claude-usage.json): `rate_limits.five_hour` and `.seven_day`, each with
 * `used_percentage` (0 to 100) and `resets_at`. Null when it holds neither.
 */
export function claudeStatusUsage(file: unknown, now: Date = new Date()): SeatUsage | null {
  if (!isObj(file) || !isObj(file.rate_limits)) return null;
  const limits = file.rate_limits;
  const readAt = toIso(file.readAt);
  if (!readAt) return null;
  const one = (key: string): UsageWindow | null => {
    const w = isObj(limits[key]) ? limits[key] : null;
    const pct = w ? num(w.used_percentage) : null;
    return w && pct !== null ? windowFrom(pct / 100, toIso(w.resets_at), now) : null;
  };
  const fiveHour = one("five_hour");
  const weekly = one("seven_day");
  if (!fiveHour && !weekly) return null;
  return { fiveHour, weekly, readAt, source: "Claude Code's status line" };
}

/** A window's length in minutes, from Codex's `window_minutes`. Up to 5 hours counts as the 5-hour window. */
const CODEX_FIVE_HOUR_MAX_MINUTES = 300;

/**
 * The Codex CLI's usage from the `token_count` lines of a session's rollout file
 * (codex-sessions.ts). Each line looks like
 * `{"timestamp":"...","type":"event_msg","payload":{"type":"token_count","info":{...},
 * "rate_limits":{"limit_id":"codex","primary":{"used_percent":12.0,"window_minutes":300,
 * "resets_at":1796887200},"secondary":{...}}}}` (codex-rs protocol RateLimitSnapshot:
 * `used_percent` 0 to 100, `resets_at` unix seconds). A ChatGPT Plus plan has a
 * 5-hour primary and a weekly secondary; the free plan has only a weekly one, so
 * windows are told apart by length, not by name. Limits for one model (another
 * `limit_id`) are skipped. The newest line with windows wins. Null when none has any:
 * an API-key login reports no plan limits.
 */
export function codexUsage(lines: string[], now: Date = new Date()): SeatUsage | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    let e: unknown;
    try {
      e = JSON.parse(lines[i] ?? "");
    } catch {
      continue;
    }
    if (!isObj(e) || !isObj(e.payload) || e.payload.type !== "token_count") continue;
    const limits = e.payload.rate_limits;
    if (!isObj(limits)) continue;
    if (limits.limit_id != null && limits.limit_id !== "codex") continue;
    let fiveHour: UsageWindow | null = null;
    let weekly: UsageWindow | null = null;
    for (const key of ["primary", "secondary"]) {
      const w = isObj(limits[key]) ? limits[key] : null;
      const pct = w ? num(w.used_percent) : null;
      if (!w || pct === null) continue;
      const window = windowFrom(pct / 100, toIso(w.resets_at), now);
      const minutes = num(w.window_minutes);
      if (minutes !== null && minutes <= CODEX_FIVE_HOUR_MAX_MINUTES) fiveHour ??= window;
      else weekly ??= window;
    }
    if (!fiveHour && !weekly) continue;
    return { fiveHour, weekly, readAt: toIso(e.timestamp) ?? now.toISOString(), source: "Codex CLI's last run" };
  }
  return null;
}
