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

type AlertRow = { id: number; seat: string; period: string; level: number; text: string; sent_at: string; expires_at: string | null };
type NewAlert = { seat: SeatId; period: UsageAlert["period"]; periodKey: string; level: number; text: string; expiresAt: string | null };

function toAlert(r: AlertRow): UsageAlert {
  return { id: r.id, seat: r.seat as SeatId, period: r.period as UsageAlert["period"], level: r.level, text: r.text, createdAt: r.sent_at, expiresAt: r.expires_at };
}

/**
 * One window's alerts. Readers work the reset time out from "now", so one window's reset can
 * come back a few seconds or minutes apart. Two resets of one seat's window under an hour apart
 * are the same window. One without a reset time goes on until its number drops (settleAlerts).
 */
const SAME_WINDOW = `seat = @seat AND period = @period AND
  CASE WHEN @expiresAt IS NULL THEN expires_at IS NULL
       ELSE period_key = @periodKey OR IFNULL(abs(julianday(period_key) - julianday(@periodKey)) < 1.0 / 24, 0) END`;

/**
 * Saves an alert once per seat, window and level. Returns it when it is new,
 * null when that level already fired in that window.
 */
export function addAlert(db: Database, a: NewAlert): UsageAlert | null {
  if (db.prepare(`SELECT 1 FROM alerts_sent WHERE ${SAME_WINDOW} AND level = @level LIMIT 1`).get(a)) return null;
  const id = insertAlert(db, a);
  // A higher level replaces the lower ones of the same window on the panel.
  db.prepare(`UPDATE alerts_sent SET dismissed = 1 WHERE ${SAME_WINDOW} AND level < @level AND dismissed = 0`).run(a);
  return toAlert(db.prepare("SELECT * FROM alerts_sent WHERE id = ?").get(id) as AlertRow);
}

function insertAlert(db: Database, a: NewAlert): number {
  return Number(db.prepare("INSERT INTO alerts_sent (seat, period, period_key, level, text, expires_at) VALUES (@seat, @period, @periodKey, @level, @text, @expiresAt)").run(a).lastInsertRowid);
}

/**
 * Saves the "out of usage" alert. A seat has one for as long as it stays out: another return
 * time changes it in place and is no news. `alert` when it is new, `changed` when the panel is.
 */
export function saveOutAlert(db: Database, a: NewAlert, now: Date): { alert: UsageAlert | null; changed: boolean } {
  return db.transaction(() => {
    const row = db
      .prepare("SELECT * FROM alerts_sent WHERE seat = @seat AND period = @period AND (expires_at IS NULL OR expires_at > @now) ORDER BY id DESC LIMIT 1")
      .get({ seat: a.seat, period: a.period, now: now.toISOString() }) as AlertRow | undefined;
    // From an earlier time it was out, or beside the newest one.
    db.prepare("DELETE FROM alerts_sent WHERE seat = ? AND period = ? AND id <> ?").run(a.seat, a.period, row?.id ?? 0);
    if (!row) return { alert: toAlert(db.prepare("SELECT * FROM alerts_sent WHERE id = ?").get(insertAlert(db, a)) as AlertRow), changed: true };
    if (row.text === a.text && row.expires_at === a.expiresAt) return { alert: null, changed: false };
    db.prepare("UPDATE alerts_sent SET period_key = ?, text = ?, expires_at = ? WHERE id = ?").run(a.periodKey, a.text, a.expiresAt, row.id);
    return { alert: null, changed: true };
  })();
}

/**
 * The meter shows less than an alert's level now (a bigger plan, an early reset): it goes away.
 * In a window with a reset time it stays known, so it fires once there; without one the
 * level fires again the next time it is passed. Returns whether the panel changed.
 */
export function settleAlerts(db: Database, seat: SeatId, period: UsageAlert["period"], pct: number, now: Date): boolean {
  const above = "seat = ? AND period = ? AND level > ?";
  const shown = db.prepare(`SELECT 1 FROM alerts_sent WHERE ${above} AND dismissed = 0 AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`).get(seat, period, pct, now.toISOString());
  db.prepare(`DELETE FROM alerts_sent WHERE ${above} AND expires_at IS NULL`).run(seat, period, pct);
  if (shown) db.prepare(`UPDATE alerts_sent SET dismissed = 1 WHERE ${above}`).run(seat, period, pct);
  return shown !== undefined;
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
 * dismissed, so running out again with the same return time alerts again. `onlyBefore`:
 * only those whose return time has passed by then.
 */
export function dismissOutAlerts(db: Database, seat: SeatId, onlyBefore?: Date): number {
  if (onlyBefore) return db.prepare("DELETE FROM alerts_sent WHERE seat = ? AND period = 'out' AND expires_at <= ?").run(seat, onlyBefore.toISOString()).changes;
  return db.prepare("DELETE FROM alerts_sent WHERE seat = ? AND period = 'out'").run(seat).changes;
}
