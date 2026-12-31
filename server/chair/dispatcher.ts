// Starts queued tasks by themselves (A7, A8): a task from an approved plan, or
// from "@seat ..." in the chat bar, starts once every task it waits for is
// Done and its seat is free. "Free" means the seat has no task in Working or
// Checking at this table, so each seat takes one
// queued task per table at a time. Tasks the
// user makes by hand are never queued: they start only when Start is pressed.
import type { Database } from "better-sqlite3";
import type { TaskInfo } from "../../shared/types.js";
import { needsSetup, seatProblem, type SeatView } from "../../shared/usable.js";
import { getTable, listTables } from "../db/tables.js";
import { listTasks } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { busySeats } from "../runs/busy.js";
import type { Starter } from "../runs/starter.js";
import { LimitWait } from "../usage/limits.js";

/** The queued tasks that should start now, one per free seat, oldest first. Pure, tested directly. */
export function readyToStart(tasks: TaskInfo[], enabledSeats: readonly string[]): TaskInfo[] {
  const state = new Map(tasks.map((t) => [t.id, t.state]));
  const busy = busySeats(tasks);
  const out: TaskInfo[] = [];
  for (const t of [...tasks].sort((a, b) => a.id - b.id)) {
    if (!t.queued || t.state !== "todo" || t.running || t.seat === null) continue;
    if (!enabledSeats.includes(t.seat) || busy.has(t.seat)) continue;
    // A task that was deleted no longer has a row in task_deps, so it can't block anything.
    if (!t.dependsOn.every((d) => state.get(d) === "done" || !state.has(d))) continue;
    busy.add(t.seat);
    out.push(t);
  }
  return out;
}

export class Dispatcher {
  private readonly timers = new Map<number, NodeJS.Timeout>();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly db: Database,
    private readonly runs: Pick<Starter, "isActive" | "start">,
    bus: EventBus,
    private readonly delayMs = 50,
    /** What is known about each AI. A task whose AI isn't installed or signed in stays queued. */
    private readonly view?: () => SeatView,
  ) {
    // Every task change (an approval, a run ending, a hand move to Done) may free a seat or a task,
    // and a table change may turn a seat on.
    this.unsubscribe = bus.subscribe((e) => {
      if (e.type === "tasks" || e.type === "table") this.schedule(e.tableId);
    });
  }

  /** Looks at every table (on startup). */
  tickAll(): number {
    return listTables(this.db).reduce((n, t) => n + this.tick(t.id), 0);
  }

  /** Starts what is ready at one table. Returns how many started. */
  tick(tableId: number): number {
    const table = getTable(this.db, tableId);
    if (!table) return 0;
    const view = this.view?.();
    const enabled = table.seats.filter((s) => s.enabled && !needsSetup(seatProblem(s.seat, table, view))).map((s) => s.seat);
    let started = 0;
    const tried = new Set<number>();
    // One at a time, looking again after each: a start can move a task to another seat and make that one busy.
    const next = () => readyToStart(listTasks(this.db, tableId), enabled).find((t) => !tried.has(t.id));
    for (let task = next(); task; task = next()) {
      tried.add(task.id);
      if (this.runs.isActive(task.id)) continue;
      try {
        this.runs.start(task.id);
        started++;
      } catch (err) {
        // Its seat is out of usage: the task waits for it, or is queued for the seat it moved to.
        if (err instanceof LimitWait) continue;
        // Checks failed (the seat was turned off meanwhile, ...). It stays queued and is tried on the next change.
        console.error(`Couldn't start task ${task.id} by itself:`, err instanceof Error ? err.message : err);
      }
    }
    return started;
  }

  stop(): void {
    this.unsubscribe();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Many changes arrive together (a run start publishes too); look once, a moment later. */
  private schedule(tableId: number): void {
    if (this.timers.has(tableId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(tableId);
      this.tick(tableId);
    }, this.delayMs);
    this.timers.set(tableId, timer);
  }
}
