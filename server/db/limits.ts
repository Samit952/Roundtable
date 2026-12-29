// Queries for usage limits (A10): the usage settings, a seat being out of
// usage, and the alerts that fired. All per seat, across every table.
import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId, type UsageAlert, type UsageSettings } from "../../shared/types.js";

/** Assign nothing new to a seat at or above this % (A10 default). */
export const DEFAULT_STOP_AT = 90;
/** Alert levels per seat (A10 default). */
export const DEFAULT_ALERT_LEVELS = [75, 90];

const STOP_AT_KEY = "usage.stopAt";

function isSeat(s: string): s is SeatId {
  return (SEAT_IDS as readonly string[]).includes(s);
}

/** A tidy list of levels: whole numbers from 1 to 100, no repeats, lowest first. */
export function cleanLevels(levels: unknown): number[] {
  if (!Array.isArray(levels)) return [...DEFAULT_ALERT_LEVELS];
  const ok = levels.filter((n): n is number => typeof n === "number" && Number.isFinite(n)).map((n) => Math.round(n));
  return [...new Set(ok.filter((n) => n >= 1 && n <= 100))].sort((a, b) => a - b);
}

type LimitRow = { seat: string; alert_levels: string; out_until: string | null; out_reason: string | null; out_manual: number; back_at: string | null };

function limitRows(db: Database): Map<SeatId, LimitRow> {
  const rows = db.prepare("SELECT * FROM seat_limits").all() as LimitRow[];
  return new Map(rows.filter((r) => isSeat(r.seat)).map((r) => [r.seat as SeatId, r]));
}

export function getUsageSettings(db: Database): UsageSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(STOP_AT_KEY) as { value: string } | undefined;
  let stopAt = DEFAULT_STOP_AT;
  if (row) {
    const v: unknown = JSON.parse(row.value);
    if (typeof v === "number" && v >= 1 && v <= 100) stopAt = Math.round(v);
  }
  const rows = limitRows(db);
  const alertLevels = Object.fromEntries(
    SEAT_IDS.map((s) => {
      const r = rows.get(s);
      return [s, r ? cleanLevels(JSON.parse(r.alert_levels) as unknown) : [...DEFAULT_ALERT_LEVELS]];
    }),
  ) as Record<SeatId, number[]>;
  return { stopAt, alertLevels };
}

function ensureRow(db: Database, seat: SeatId): void {
  db.prepare("INSERT OR IGNORE INTO seat_limits (seat) VALUES (?)").run(seat);
}

export function saveUsageSettings(db: Database, patch: { stopAt?: number | undefined; alertLevels?: Partial<Record<SeatId, number[]>> | undefined }): UsageSettings {
  db.transaction(() => {
    if (patch.stopAt !== undefined) {
      db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
        STOP_AT_KEY,
        JSON.stringify(Math.round(patch.stopAt)),
      );
    }
    for (const seat of SEAT_IDS) {
      const levels = patch.alertLevels?.[seat];
      if (!levels) continue;
      ensureRow(db, seat);
      db.prepare("UPDATE seat_limits SET alert_levels = ? WHERE seat = ?").run(JSON.stringify(cleanLevels(levels)), seat);
    }
  })();
  return getUsageSettings(db);
}

/** A seat marked out of usage by you or by a run that hit its limit. */
export type SavedOut = { until: string; reason: string; manual: boolean };

export function savedOuts(db: Database): Partial<Record<SeatId, SavedOut>> {
  const out: Partial<Record<SeatId, SavedOut>> = {};
  for (const [seat, r] of limitRows(db)) {
    if (r.out_until) out[seat] = { until: r.out_until, reason: r.out_reason ?? "", manual: r.out_manual === 1 };
  }
  return out;
}

/** Marks a seat out until a time, or (null) clears it. */
export function setSavedOut(db: Database, seat: SeatId, out: SavedOut | null): void {
  ensureRow(db, seat);
  db.prepare("UPDATE seat_limits SET out_until = ?, out_reason = ?, out_manual = ? WHERE seat = ?").run(
    out?.until ?? null,
    out?.reason ?? null,
    out?.manual ? 1 : 0,
    seat,
  );
}

/** You said the seat is back: what its meter said until now no longer holds it. */
export function setSeatBack(db: Database, seat: SeatId, at: string): void {
  ensureRow(db, seat);
  db.prepare("UPDATE seat_limits SET back_at = ? WHERE seat = ?").run(at, seat);
}

/** When you last said each seat is back. */
export function seatsBack(db: Database): Partial<Record<SeatId, string>> {
  const back: Partial<Record<SeatId, string>> = {};
  for (const [seat, r] of limitRows(db)) if (r.back_at) back[seat] = r.back_at;
  return back;
}

/** Counts a limit stop. `progress`: the run got something done first, so the count starts over. Returns the stops in a row. */
export function countLimitStop(db: Database, taskId: number, progress: boolean): number {
  db.prepare("UPDATE tasks SET limit_stops = CASE WHEN ? THEN 1 ELSE limit_stops + 1 END WHERE id = ?").run(progress ? 1 : 0, taskId);
  return (db.prepare("SELECT limit_stops AS n FROM tasks WHERE id = ?").get(taskId) as { n: number } | undefined)?.n ?? 0;
}

/** The task ran without hitting a limit, or waits for you now: the count starts over. */
export function clearLimitStops(db: Database, taskId: number): void {
  db.prepare("UPDATE tasks SET limit_stops = 0 WHERE id = ? AND limit_stops <> 0").run(taskId);
}

// ---- Alerts ----

type AlertRow = { id: number; seat: string; level: number; text: string; sent_at: string; expires_at: string | null };

function toAlert(r: AlertRow): UsageAlert {
  return { id: r.id, seat: r.seat as SeatId, level: r.level, text: r.text, createdAt: r.sent_at, expiresAt: r.expires_at };
}

/**
 * Saves an alert once per seat, window and level. Returns it when it is new,
 * null when that level already fired in that window.
 */
export function addAlert(
  db: Database,
  a: { seat: SeatId; period: string; periodKey: string; level: number; text: string; expiresAt: string | null },
): UsageAlert | null {
  // Readers work the reset time out from "now", so one window's reset can come back a few
  // seconds or minutes apart. Two resets of one seat's window under an hour apart are the same window.
  const near = db
    .prepare(
      "SELECT 1 FROM alerts_sent WHERE seat = ? AND period = ? AND level = ? AND julianday(period_key) IS NOT NULL AND abs(julianday(period_key) - julianday(?)) < 1.0 / 24 LIMIT 1",
    )
    .get(a.seat, a.period, a.level, a.periodKey);
  if (near) return null;
  const res = db
    .prepare("INSERT OR IGNORE INTO alerts_sent (seat, period, period_key, level, text, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(a.seat, a.period, a.periodKey, a.level, a.text, a.expiresAt);
  if (res.changes === 0) return null;
  const id = Number(res.lastInsertRowid);
  // A higher level replaces the lower ones of the same window on the panel.
  db.prepare("UPDATE alerts_sent SET dismissed = 1 WHERE seat = ? AND period = ? AND period_key = ? AND level < ? AND dismissed = 0").run(
    a.seat,
    a.period,
    a.periodKey,
    a.level,
  );
  return toAlert(db.prepare("SELECT * FROM alerts_sent WHERE id = ?").get(id) as AlertRow);
}

/** Alerts not dismissed whose window hasn't reset, newest first. */
export function activeAlerts(db: Database, now: Date = new Date()): UsageAlert[] {
  const rows = db
    .prepare("SELECT * FROM alerts_sent WHERE dismissed = 0 AND text <> '' AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC LIMIT 20")
    .all(now.toISOString()) as AlertRow[];
  return rows.filter((r) => isSeat(r.seat)).map(toAlert);
}

export function dismissAlert(db: Database, id: number): boolean {
  return db.prepare("UPDATE alerts_sent SET dismissed = 1 WHERE id = ? AND dismissed = 0").run(id).changes > 0;
}

/**
 * Clears a seat's "out of usage" alerts once it is back. They are deleted, not
 * dismissed, so running out again with the same return time alerts again.
 */
export function dismissOutAlerts(db: Database, seat: SeatId): number {
  return db.prepare("DELETE FROM alerts_sent WHERE seat = ? AND period = 'out'").run(seat).changes;
}
