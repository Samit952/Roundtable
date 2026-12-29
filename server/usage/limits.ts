// What happens when a seat runs out of usage (A10): "I hit the limit", the
// limit fallback (Move it / Wait / Ask me), starting waiting tasks once the
// seat is back, and the usage alerts (each level once per window).
import type { Database } from "better-sqlite3";
import { modelLabel } from "../../shared/models.js";
import { SEAT_IDS, SEAT_INFO, STARTABLE_STATES, type LimitRule, type SeatId, type SeatOut, type TaskState, type UsageAlert, type UsageSettings, type UsageWindow } from "../../shared/types.js";
import { activeAlerts, addAlert, clearLimitStops, countLimitStop, dismissAlert, dismissOutAlerts, getUsageSettings, saveOutAlert, saveUsageSettings, savedOuts, setSavedOut, setSeatBack, settleAlerts } from "../db/limits.js";
import { addRunError, getRun } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import { whenText } from "../../shared/when.js";
import { cannotStart, needsSetup, problemText, seatProblem } from "../../shared/usable.js";
import type { EventBus } from "../events.js";
import { busySeats } from "../runs/busy.js";
import { RunError } from "../runs/manager.js";
import { MAX_LIMIT_STOPS, dueAlerts, isLimitText, limitResetFromText, madeProgress, pickMoveSeat } from "./limit-rules.js";
import { highestUse } from "./readings.js";
import type { UsageService } from "./service.js";

/** A start that didn't happen because the seat is out of usage: the task waits in Waiting for limit, or is queued for the seat it moved to. */
export class LimitWait extends RunError {
  constructor(message: string) {
    super(message, 409);
  }
}

/** How long a seat stays out when nothing says when it comes back (ms). */
const UNKNOWN_RETURN_MS = 60 * 60_000;
/** A seat that hit its limit stays out at least this long, however soon the message says to try again (ms). */
const MIN_OUT_MS = 5 * 60_000;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** The states a task may wait for a limit from: every one it can start from. */
const LIMITED = STARTABLE_STATES.map((s) => `'${s}'`).join(", ");

export type LimitOptions = {
  /** How often to look for seats that came back and for new alerts (ms). 0 = never (tests tick by hand). */
  intervalMs?: number;
};

export class LimitService {
  private readonly listeners = new Set<(alert: UsageAlert) => void>();
  private timer: NodeJS.Timeout | null = null;
  private unsubscribe: (() => void) | null = null;
  /** What the page could know after the last look (announce). */
  private told: { usage: string; alerts: string } | null = null;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly usage: UsageService,
    private readonly opts: LimitOptions = {},
  ) {}

  /** Starts the background look (every 30 s, and when new usage numbers arrive). */
  watch(): void {
    if (this.timer || this.unsubscribe) return;
    const interval = this.opts.intervalMs ?? 30_000;
    if (interval > 0) {
      this.timer = setInterval(() => this.tick(), interval);
      this.timer.unref();
    }
    this.unsubscribe = this.bus.subscribe((e) => {
      if (e.type === "usage") this.checkAlerts();
      // The limit rule may have changed, or a seat was turned on.
      if (e.type === "table") this.tick();
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** One look: start tasks whose seat is back, fire due alerts. Never throws. */
  tick(now: Date = new Date()): void {
    try {
      this.release(now);
      this.checkAlerts(now);
      this.announce(now);
    } catch (err) {
      console.error("Usage limit check failed:", err instanceof Error ? err.message : err);
    }
  }

  /** Time alone brings a seat back, resets a window and ends an alert: tell the page, which only asks when it hears of something. */
  private announce(now: Date): void {
    const { out, seats } = this.usage.snapshot(now);
    const usage = JSON.stringify(Object.entries(out).map(([seat, o]) => [seat, o?.until, seats[seat as SeatId]?.fiveHour?.reset, seats[seat as SeatId]?.weekly?.reset]));
    const alerts = JSON.stringify(activeAlerts(this.db, now).map((a) => a.id));
    const before = this.told;
    this.told = { usage, alerts };
    if (!before) return;
    if (before.usage !== usage) this.bus.publish({ type: "usage" });
    if (before.alerts !== alerts) this.bus.publish({ type: "alerts" });
  }

  /** Hears every new alert (the phone push in Step 11). */
  onAlert(fn: (alert: UsageAlert) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  settings(): UsageSettings {
    return getUsageSettings(this.db);
  }

  saveSettings(patch: { stopAt?: number | undefined; alertLevels?: Partial<Record<SeatId, number[]>> | undefined }): UsageSettings {
    const s = saveUsageSettings(this.db, patch);
    this.bus.publish({ type: "usage" });
    return s;
  }

  out(seat: SeatId, now: Date = new Date()): SeatOut | null {
    return this.usage.snapshot(now).out[seat];
  }

  /** "I hit the limit" with a return time, or (null) "It's back". */
  setOut(seat: SeatId, until: string | null, reason = "You said it hit its limit", manual = true, now: Date = new Date()): SeatOut | null {
    if (until) {
      setSavedOut(this.db, seat, { until, reason, manual });
    } else {
      setSavedOut(this.db, seat, null);
      setSeatBack(this.db, seat, now.toISOString());
      if (dismissOutAlerts(this.db, seat) > 0) this.bus.publish({ type: "alerts" });
    }
    this.bus.publish({ type: "usage" });
    this.release(now);
    this.checkAlerts(now);
    return this.out(seat, now);
  }

  /** The rule for one task: its own (the card's Wait), else its table's. */
  private ruleFor(taskId: number): LimitRule {
    const task = getTask(this.db, taskId);
    const table = task ? getTable(this.db, task.tableId) : null;
    return task?.limitFallback ?? table?.limitFallback ?? "ask";
  }

  /**
   * Before a start: when the task's seat is out of usage, follow the limit rule.
   * Returns the seat to start with (the same one, or the one it moved to), or
   * throws LimitWait after moving the task to Waiting for limit, or when the seat it
   * moved to is busy: then it stays queued and starts there once that seat is free.
   */
  gate(taskId: number, pickedSeat?: SeatId, now: Date = new Date(), round?: number): SeatId | undefined {
    const task = getTask(this.db, taskId);
    if (!task || !(STARTABLE_STATES as readonly TaskState[]).includes(task.state)) return pickedSeat;
    const seat = task.seat ?? pickedSeat;
    const table = getTable(this.db, task.tableId);
    if (!seat || !table) return pickedSeat;
    const snap = this.usage.snapshot(now);
    const problem = seatProblem(seat, table, snap);
    if (problem && cannotStart(seat, problem)) throw new RunError(problemText(problem), 409);
    const out = snap.out[seat];
    if (!out || problem?.why === "off") return pickedSeat;
    // The round that waits: its feedback is saved with the task's checks (runs/notes.ts, heldRound).
    if (round !== undefined) this.db.prepare("UPDATE tasks SET round = ? WHERE id = ?").run(round, taskId);
    const moved = this.applyRule(taskId, seat, now);
    if (moved) {
      if (!busySeats(listTasks(this.db, task.tableId)).has(moved)) return moved;
      throw new LimitWait(`${SEAT_INFO[seat].name} is out of usage, so the task moved to ${SEAT_INFO[moved].name}. It starts there by itself once that seat is free.`);
    }
    throw new LimitWait(`${SEAT_INFO[seat].name} is out of usage until ${whenText(out.until, now)}. The task waits in Waiting for limit.`);
  }

  /** Before you start or answer a task: throws with what to do when its seat isn't installed or signed in, after looking again. */
  async ready(taskId: number, pickedSeat?: SeatId): Promise<void> {
    const look = () => {
      const task = getTask(this.db, taskId);
      const table = task ? getTable(this.db, task.tableId) : null;
      const seat = task?.seat ?? pickedSeat;
      return table && seat ? { seat, problem: seatProblem(seat, table, this.usage.snapshot()) } : null;
    };
    const first = look();
    if (!first || !cannotStart(first.seat, first.problem)) return;
    await this.usage.lookAgain(first.seat);
    const now = look();
    if (now?.problem && cannotStart(now.seat, now.problem)) throw new RunError(problemText(now.problem), 409);
  }

  /**
   * Follows the limit rule for a task that could start but whose seat is out.
   * Move it: the task gets another seat and is returned to start. Wait or Ask
   * me (or no seat to move to): the task goes to Waiting for limit, null.
   */
  private applyRule(taskId: number, seat: SeatId, now: Date): SeatId | null {
    const rule = this.ruleFor(taskId);
    if (rule === "move") {
      const to = this.moveTarget(taskId, seat, now);
      if (to) {
        this.reassign(taskId, seat, to);
        return to;
      }
    }
    // Like a start: the seat you picked is kept, and a one-line task stops waiting for the Chair.
    this.db.prepare(`UPDATE tasks SET state = 'waiting_for_limit', seat = ?, chair_fills = 0, queued = 1, updated_at = ${NOW} WHERE id = ? AND state IN (${LIMITED})`).run(seat, taskId);
    const task = getTask(this.db, taskId);
    if (task) this.bus.publish({ type: "tasks", tableId: task.tableId });
    return null;
  }

  /** The seat "Move it" would hand a task to, or null when none fits. */
  moveTarget(taskId: number, from: SeatId, now: Date = new Date()): SeatId | null {
    const task = getTask(this.db, taskId);
    const table = task ? getTable(this.db, task.tableId) : null;
    if (!table) return null;
    const snap = this.usage.snapshot(now);
    const works = table.seats.map((s) => s.seat).filter((s) => seatProblem(s, table, snap) === null);
    return pickMoveSeat(from, works, snap.seats, snap.out, snap.stopAt, highestUse);
  }

  private reassign(taskId: number, from: SeatId, to: SeatId): void {
    const model = getTask(this.db, taskId)?.model ?? null;
    // A model belongs to one seat. The effort stays: every seat has it, or one near it.
    const dropped = model ? ` You chose ${modelLabel(from, model)} for ${SEAT_INFO[from].name}, so Roundtable picks the model there.` : "";
    const why = `Moved from ${SEAT_INFO[from].name} while it's out of usage.${dropped}`;
    this.db
      .prepare(`UPDATE tasks SET seat = ?, chair_fills = 0, model = NULL, why_this_seat = ?, state = 'todo', queued = 1, updated_at = ${NOW} WHERE id = ? AND state IN (${LIMITED}, 'waiting_for_limit')`)
      .run(to, why, taskId);
    const task = getTask(this.db, taskId);
    if (task) this.bus.publish({ type: "tasks", tableId: task.tableId });
  }

  /** The limit card's "Move": hand a waiting task to another seat; it starts by itself. */
  moveTask(taskId: number, seat: SeatId, now: Date = new Date()): void {
    const task = getTask(this.db, taskId);
    if (!task) throw new RunError("No such task", 404);
    if (task.state !== "waiting_for_limit") throw new RunError("Only a task waiting for a limit can be moved this way.", 400);
    const table = getTable(this.db, task.tableId);
    if (!table?.seats.find((s) => s.seat === seat)?.enabled) throw new RunError("That seat is turned off at this table", 400);
    const problem = seatProblem(seat, table, this.usage.snapshot(now));
    if (problem && needsSetup(problem)) throw new RunError(problemText(problem), 409);
    if (seat === task.seat) throw new RunError("The task is already on that seat.", 400);
    if (this.out(seat, now)) throw new RunError(`${SEAT_INFO[seat].name} is out of usage too.`, 409);
    this.reassign(taskId, task.seat ?? seat, seat);
  }

  /** The limit card's "Wait": this task waits for its seat whatever the table's rule. */
  chooseWait(taskId: number): void {
    const task = getTask(this.db, taskId);
    if (!task) throw new RunError("No such task", 404);
    if (task.state !== "waiting_for_limit") throw new RunError("Only a task waiting for a limit can wait.", 400);
    this.db.prepare(`UPDATE tasks SET limit_fallback = 'wait', queued = 1, updated_at = ${NOW} WHERE id = ?`).run(taskId);
    this.bus.publish({ type: "tasks", tableId: task.tableId });
  }

  /**
   * Tasks waiting for a limit whose seat is back go to To do, queued, so they start by
   * themselves. One whose seat you took off waits there for you. With the rule "Move it",
   * a task whose seat is still out moves as soon as another seat can take it.
   */
  release(now: Date = new Date()): number {
    const waiting = this.db.prepare("SELECT id, table_id, seat FROM tasks WHERE state = 'waiting_for_limit'").all() as {
      id: number;
      table_id: number;
      seat: string | null;
    }[];
    if (waiting.length === 0) return 0;
    const out = this.usage.snapshot(now).out;
    const tables = new Set<number>();
    let released = 0;
    for (const t of waiting) {
      if (t.seat && out[t.seat as SeatId]) {
        const to = this.ruleFor(t.id) === "move" ? this.moveTarget(t.id, t.seat as SeatId, now) : null;
        if (!to) continue;
        this.reassign(t.id, t.seat as SeatId, to);
        released++;
        continue;
      }
      const moved = this.db.prepare(`UPDATE tasks SET state = 'todo', queued = ?, updated_at = ${NOW} WHERE id = ? AND state = 'waiting_for_limit'`).run(t.seat ? 1 : 0, t.id);
      if (moved.changes > 0) {
        tables.add(t.table_id);
        released++;
      }
    }
    for (const tableId of tables) this.bus.publish({ type: "tasks", tableId });
    return released;
  }

  /**
   * A run failed (RunManager). When its error reads as "out of usage", the seat
   * is marked out until the time the message gives (else its window's reset,
   * else an hour) and the task follows the limit rule. A task that keeps hitting a
   * limit without getting anywhere stays in Failed instead. Returns a line for the
   * run's log, or null when it wasn't a limit.
   */
  runFailed(taskId: number, seat: SeatId, text: string, now: Date = new Date()): string | null {
    const outText = this.markOut(seat, text, now);
    if (outText === null) {
      clearLimitStops(this.db, taskId);
      return null;
    }
    const name = SEAT_INFO[seat].name;

    const task = getTask(this.db, taskId);
    const run = task?.runId ? getRun(this.db, task.runId) : null;
    const stops = countLimitStop(this.db, taskId, madeProgress(run, now));
    if (stops >= this.stopsAllowed(taskId)) {
      // Trying again and again only costs usage, and the message may not be about a limit that resets.
      clearLimitStops(this.db, taskId);
      const giveUp = `That was ${stops} limit stops in a row with little done in between, so this task isn't started again by itself. Press Retry once ${name} has usage.`;
      if (run) addRunError(this.db, run.id, giveUp);
      return `${outText} ${giveUp}`;
    }

    const moved = this.applyRule(taskId, seat, now);
    const then = moved
      ? `The task moved to ${SEAT_INFO[moved].name} and starts by itself.`
      : this.ruleFor(taskId) === "ask"
        ? "The task waits in Waiting for limit: move it to another seat, or let it wait."
        : "The task waits in Waiting for limit and starts by itself when the seat is back.";
    return `${outText} ${then}`;
  }

  /**
   * Marks a seat out when an error it gave reads as "out of usage" (a run, or the Chair
   * planning or checking). Returns a line that says so, or null when it wasn't a limit.
   */
  markOut(seat: SeatId, text: string, now: Date = new Date()): string | null {
    if (!isLimitText(text)) return null;
    const snap = this.usage.snapshot(now);
    const fromText = limitResetFromText(text, now);
    const u = snap.seats[seat];
    // The used-up window says when; with two, the last to reset. With none, the fullest one.
    const near = [u?.fiveHour, u?.weekly].filter((w) => !!w && !w.reset && !!w.resetsAt && w.pct >= 90) as (UsageWindow & { resetsAt: string })[];
    const windowReset = near.sort((a, b) => a.pct - b.pct || (a.resetsAt < b.resetsAt ? -1 : 1)).pop()?.resetsAt;
    const soonest = new Date(now.getTime() + MIN_OUT_MS).toISOString();
    const said = fromText ?? windowReset ?? new Date(now.getTime() + UNKNOWN_RETURN_MS).toISOString();
    const until = said < soonest ? soonest : said;
    const known = fromText ? "" : windowReset ? " (its usage window's reset time)" : " (a guess: the message gave no time)";
    const before = savedOuts(this.db)[seat];
    // When the message names no time, a later one that you gave or that is known from before stays.
    if (before && !fromText && before.until > until && (before.manual || !windowReset)) {
      return `${SEAT_INFO[seat].name} hit its usage limit. Out until ${whenText(before.until, now)} (${before.manual ? "the time you gave" : "known from before"}).`;
    }
    setSavedOut(this.db, seat, { until, reason: "A run hit its limit", manual: false });
    this.bus.publish({ type: "usage" });
    this.checkAlerts(now);
    return `${SEAT_INFO[seat].name} hit its usage limit. Out until ${whenText(until, now)}${known}.`;
  }

  /** Limit stops in a row a task gets: each seat it may move to counts as its own try. */
  private stopsAllowed(taskId: number): number {
    if (this.ruleFor(taskId) !== "move") return MAX_LIMIT_STOPS;
    const task = getTask(this.db, taskId);
    const seats = (task ? getTable(this.db, task.tableId) : null)?.seats.filter((s) => s.enabled).length ?? 1;
    return MAX_LIMIT_STOPS * Math.max(1, seats);
  }

  /** Fires the alerts the latest numbers call for, each level once per window, and ends the ones that are over. */
  checkAlerts(now: Date = new Date()): UsageAlert[] {
    const snap = this.usage.snapshot(now);
    let changed = false;
    for (const seat of SEAT_IDS) {
      const u = snap.seats[seat];
      dismissOutAlerts(this.db, seat, now);
      // Without a reading (agy isn't read yet) nothing says that it is back.
      if (u && !snap.out[seat] && dismissOutAlerts(this.db, seat) > 0) changed = true;
      for (const [period, w] of [["five_hour", u?.fiveHour], ["seven_day", u?.weekly]] as const) {
        if (w && !w.reset && settleAlerts(this.db, seat, period, w.pct, now)) changed = true;
      }
    }
    const fired: UsageAlert[] = [];
    for (const due of dueAlerts(snap.seats, snap.out, snap.alertLevels)) {
      const { alert, changed: moved } = due.period === "out" ? saveOutAlert(this.db, due, now) : { alert: addAlert(this.db, due), changed: false };
      if (alert) fired.push(alert);
      if (alert || moved) changed = true;
    }
    if (changed) this.bus.publish({ type: "alerts" });
    // Two levels passed at once (75 and 90): only the higher one is still shown, so only it is pushed.
    const shown = new Set(activeAlerts(this.db, now).map((a) => a.id));
    const news = fired.filter((a) => shown.has(a.id));
    for (const a of news) for (const fn of this.listeners) fn(a);
    return news;
  }

  alerts(now: Date = new Date()): UsageAlert[] {
    return activeAlerts(this.db, now);
  }

  dismiss(id: number): boolean {
    const ok = dismissAlert(this.db, id);
    if (ok) this.bus.publish({ type: "alerts" });
    return ok;
  }
}
