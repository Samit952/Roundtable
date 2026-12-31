// The usage meters' data (A10): runs today per seat, Claude Code's 5-hour and
// weekly numbers from its runs, the Antigravity CLI's from `agy usage`, and the
// Codex CLI's from the session files of its runs (codex-sessions.ts).
import { readFileSync, statSync } from "node:fs";
import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId, type SeatOut, type SeatSetup, type SeatUsage, type UsageResponse, type UsageWindow } from "../../shared/types.js";
import { findInstalled } from "../seats/usual.js";
import type { SetupWatch } from "../seats/setup.js";
import { DEFAULT_STOP_AT, getUsageSettings, savedOuts, seatsBack } from "../db/limits.js";
import { ALL_RUNS, chairCallsToday, claudeUsageLines, runsToday } from "../db/usage.js";
import type { EventBus } from "../events.js";
import { runProgram } from "../system/which.js";
import { seatOut, sinceBack } from "./limit-rules.js";
import { codexSessionsDir, findCodexRollout, readCodexTokenLines } from "./codex-sessions.js";
import { agyUsage, claudeStatusUsage, claudeUsage, codexUsage, highestUse, isOlderReading } from "./readings.js";

/** Assign nothing new to a seat at or above this % (A10 default; Settings can change it). */
export const STOP_AT = DEFAULT_STOP_AT;

/** How old an agy reading may be before it is read again (ms). `agy usage` costs no AI usage, about 2 s. */
const AGY_MAX_AGE = 5 * 60_000;

export type UsageOptions = {
  /** Runs `agy usage --json` and gives back stdout, or null. Tests pass a fake. */
  readAgy?: () => Promise<string | null>;
  /** The file the opt-in Claude status-line bridge saves (claude-usage.json). Omit to read none. */
  claudeStatusFile?: string;
  /** Codex's sessions folder ($CODEX_HOME/sessions). Omit for the real one; null reads none (demo). */
  codexSessionsDir?: string | null;
  /** Which AIs are installed and signed in. Omitted: nothing is known, so every AI counts as usable. */
  setup?: SetupWatch;
};

/** How many of Codex's newest sessions to read: the last one to start isn't always the last one that reported. */
const CODEX_RUNS_TO_TRY = 5;

/** How many of Claude Code's newest usage lines to look at when the newest doesn't have both windows. */
const CLAUDE_LINES_TO_TRY = 10;

function realReadAgy(): Promise<string | null> {
  const agy = findInstalled("agy");
  if (!agy) return Promise.resolve(null);
  return runProgram(agy, ["usage", "--json"], { timeoutMs: 20_000, maxOutput: 256_000 }).then((r) => (r.code === 0 ? r.stdout : null));
}

export class UsageService {
  private agy: SeatUsage | null = null;
  private agyReadAt = 0;
  private agyReading: Promise<void> | null = null;
  private readonly readAgy: () => Promise<string | null>;
  private readonly claudeStatusFile: string | null;
  private readonly codexDir: string | null;
  private readonly setup: SetupWatch | null;
  /** Thread id to rollout file, so the day folders are searched once per thread. */
  private readonly codexFiles = new Map<string, string>();
  /** The last reading per file, kept while the file is unchanged. */
  private readonly codexCache = new Map<string, { size: number; mtimeMs: number; usage: SeatUsage | null }>();

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    opts: UsageOptions = {},
  ) {
    this.readAgy = opts.readAgy ?? realReadAgy;
    this.claudeStatusFile = opts.claudeStatusFile ?? null;
    this.setup = opts.setup ?? null;
    this.codexDir = opts.codexSessionsDir === undefined ? codexSessionsDir() : opts.codexSessionsDir;
  }

  /** The Codex CLI's newest numbers, from the session files of its newest runs. */
  codex(now: Date = new Date()): SeatUsage | null {
    if (!this.codexDir) return null;
    const rows = this.db
      .prepare(
        `SELECT session_id FROM ${ALL_RUNS} WHERE seat = 'codex' AND session_id IS NOT NULL
          GROUP BY session_id ORDER BY MAX(id) DESC LIMIT ${CODEX_RUNS_TO_TRY}`,
      )
      .all() as { session_id: string }[];
    const newest = rows
      .flatMap(({ session_id: id }) => this.codexFromSession(id, now) ?? [])
      .reduce<SeatUsage | null>((a, b) => (a && a.readAt >= b.readAt ? a : b), null);
    return newest && { ...newest, ...rereset(newest, now) };
  }

  private codexFromSession(threadId: string, now: Date): SeatUsage | null {
    if (!this.codexDir) return null;
    let file = this.codexFiles.get(threadId) ?? null;
    if (!file) {
      file = findCodexRollout(this.codexDir, threadId);
      if (!file) return null;
      this.codexFiles.set(threadId, file);
    }
    let stat: { size: number; mtimeMs: number };
    try {
      stat = statSync(file);
    } catch {
      this.codexFiles.delete(threadId);
      return null;
    }
    const cached = this.codexCache.get(file);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.usage;
    const read = readCodexTokenLines(file);
    if (!read) return null;
    const usage = codexUsage(read.lines, now);
    this.codexCache.set(file, { size: read.size, mtimeMs: read.mtimeMs, usage });
    return usage;
  }

  /** Claude Code's newest numbers: its last run's, or the status-line bridge's when that is newer. */
  claude(now: Date = new Date()): SeatUsage | null {
    const back = seatsBack(this.db).claude ?? "";
    const fromRun = this.claudeFromLines(now, back);
    const status = this.claudeFromStatusLine(now);
    if (!status) return fromRun;
    const fromStatus = status.usage;
    if (!fromRun) return fromStatus;
    if (fromStatus.readAt <= fromRun.readAt) return fromRun;
    // A window that sat idle since before that run sends its old numbers as if they were new.
    if (!status.fresh && fromRun.readAt > back && isOlderReading(fromStatus, fromRun)) return fromRun;
    // Only a run says that extra usage is on; it holds until the full window resets.
    return fromRun.extra && (highestUse(fromRun) ?? 0) >= 100 ? { ...fromStatus, extra: true } : fromStatus;
  }

  /** What the status-line bridge saved last, if it is on. `fresh`: surely from a new reply. */
  private claudeFromStatusLine(now: Date): { usage: SeatUsage; fresh: boolean } | null {
    if (!this.claudeStatusFile) return null;
    try {
      const file = JSON.parse(readFileSync(this.claudeStatusFile, "utf8")) as { fresh?: unknown };
      const usage = claudeStatusUsage(file, now);
      return usage && { usage, fresh: file.fresh === true };
    } catch {
      return null;
    }
  }

  /**
   * Claude Code's newest usage line: its last run's, from any table, or its last Chair call's.
   * A window that line leaves out keeps what an earlier one said, until it resets.
   */
  private claudeFromLines(now: Date, back: string): SeatUsage | null {
    const still = (w: UsageWindow | null, ts: string) => (w && !w.reset && w.resetsAt && !(w.pct >= 100 && ts <= back) ? w : null);
    const read = (count: number) =>
      claudeUsageLines(this.db, count).reduce<SeatUsage | null>((newest, line) => {
        const u = claudeUsage(line.info, line.ts, now);
        if (!u) return newest;
        if (!newest) return line.from === "chair" ? { ...u, source: "Claude Code's last Chair call" } : u;
        return { ...newest, fiveHour: newest.fiveHour ?? still(u.fiveHour, line.ts), weekly: newest.weekly ?? still(u.weekly, line.ts) };
      }, null);
    // Most often the newest line has both windows.
    const last = read(1);
    return last?.fiveHour && last.weekly ? last : read(CLAUDE_LINES_TO_TRY);
  }

  /** Reads agy's usage again when the last reading is old. Never throws; the page hears about new numbers. */
  refreshAgy(force = false): Promise<void> {
    if (this.agyReading) return this.agyReading;
    if (!force && Date.now() - this.agyReadAt < AGY_MAX_AGE) return Promise.resolve();
    this.agyReading = (async () => {
      try {
        const out = await this.readAgy();
        this.agyReadAt = Date.now();
        const reading = out ? agyUsage(out, new Date().toISOString()) : null;
        if (reading || !this.agy) {
          this.agy = reading;
          this.bus.publish({ type: "usage" });
        }
      } catch (err) {
        console.warn("Couldn't read agy usage:", err instanceof Error ? err.message : err);
      } finally {
        this.agyReading = null;
      }
    })();
    return this.agyReading;
  }

  /** What GET /usage answers. Starts a fresh agy reading in the background when the last one is old. */
  snapshot(now: Date = new Date()): UsageResponse {
    void this.refreshAgy();
    const seats = Object.fromEntries(SEAT_IDS.map((s) => [s, null])) as Record<SeatId, SeatUsage | null>;
    seats.claude = this.claude(now);
    seats.agy = this.agy ? { ...this.agy, ...rereset(this.agy, now) } : null;
    seats.codex = this.codex(now);
    const back = seatsBack(this.db);
    for (const s of SEAT_IDS) seats[s] = sinceBack(seats[s], back[s]);
    const settings = getUsageSettings(this.db);
    const saved = savedOuts(this.db);
    const out = Object.fromEntries(SEAT_IDS.map((s) => [s, seatOut(seats[s], saved[s], now)])) as Record<SeatId, SeatOut | null>;
    const setup = this.workingCodex(this.setup?.read()) ?? (Object.fromEntries(SEAT_IDS.map((s) => [s, { status: "unknown" }])) as Record<SeatId, SeatSetup>);
    return { runsToday: runsToday(this.db, now), chairToday: chairCallsToday(this.db, now), seats, out, setup, stopAt: settings.stopAt, alertLevels: settings.alertLevels };
  }

  /**
   * Codex can also run with a key or a provider of its own, which `codex login status` doesn't
   * know. When its last run got to work, "not signed in" isn't in the way.
   */
  private workingCodex(setup: Record<SeatId, SeatSetup> | undefined): Record<SeatId, SeatSetup> | undefined {
    if (setup?.codex.status !== "signed-out") return setup;
    const last = this.db
      .prepare(
        `SELECT worked FROM (
           SELECT id, status = 'finished' OR EXISTS (SELECT 1 FROM run_events WHERE run_id = runs.id AND kind = 'tool') AS worked FROM runs WHERE seat = 'codex' AND status IN ('finished', 'failed')
           UNION ALL SELECT id, status = 'finished' FROM deleted_runs WHERE seat = 'codex' AND status IN ('finished', 'failed')
         ) ORDER BY id DESC LIMIT 1`,
      )
      .get() as { worked: number } | undefined;
    return last?.worked ? { ...setup, codex: { status: "unknown" } } : setup;
  }

  /** Looks again whether a seat is installed and signed in (you may have just fixed that). */
  async lookAgain(seat: SeatId): Promise<void> {
    await this.setup?.look([seat]);
  }
}

/** A cached reading's windows, with `reset` worked out again for now. */
function rereset(u: SeatUsage, now: Date): Pick<SeatUsage, "fiveHour" | "weekly"> {
  const fix = (w: SeatUsage["fiveHour"]) => (w ? { ...w, reset: w.resetsAt !== null && new Date(w.resetsAt).getTime() <= now.getTime() } : null);
  return { fiveHour: fix(u.fiveHour), weekly: fix(u.weekly) };
}
