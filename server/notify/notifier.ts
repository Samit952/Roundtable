// Phone notifications (A11). Watches the live events for task state changes
// and the usage alerts, and sends a push for each event you turned on.
// Pushes go out one at a time and never block the work: a failure is only
// remembered so Settings can show it.
import type { Database } from "better-sqlite3";
import { SEAT_INFO, type NotifyEvent, type NotifySettings, type TaskInfo, type TaskState, type UsageAlert } from "../../shared/types.js";
import { getNotifySettings, saveNotifySettings } from "../db/notify.js";
import { getPlan } from "../db/plans.js";
import { getTable, listTables } from "../db/tables.js";
import { listTasks } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { sendNtfy, type FetchFn, type Push } from "./ntfy.js";

export type NotifierOptions = {
  db: Database;
  bus: EventBus;
  fetch?: FetchFn;
  log?: (line: string) => void;
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** The push for a task that moved into `state`, or null when that move sends nothing. */
export function taskPush(task: TaskInfo, tableName: string, state: TaskState): { event: NotifyEvent; push: Push } | null {
  const title = clip(task.title, 80);
  const seat = task.seat ? SEAT_INFO[task.seat].name : "The seat";
  switch (state) {
    case "review":
      return task.prUrl
        ? {
            event: "pr_ready",
            push: { title: `PR ready: ${title}`, message: `${tableName}: ${seat}'s work passed its check. Tap to open the PR on GitHub.`, click: task.prUrl, tags: ["white_check_mark"] },
          }
        : {
            event: "pr_ready",
            push: { title: `Ready for review: ${title}`, message: `${tableName}: ${seat} is done. Open Roundtable to look it over.`, tags: ["white_check_mark"] },
          };
    case "needs_you":
      return {
        event: "needs_you",
        push: { title: `Needs you: ${title}`, message: `${tableName}: open Roundtable to decide what's next.`, click: task.prUrl ?? undefined, tags: ["raising_hand"], priority: 4 },
      };
    case "failed":
      return { event: "task_failed", push: { title: `Failed: ${title}`, message: `${tableName}: ${seat} stopped. The log in Roundtable says why.`, tags: ["x"] } };
    default:
      return null;
  }
}

/** The push for a usage alert: an "out" alert (level 100) is its own event. */
export function alertPush(alert: UsageAlert): { event: NotifyEvent; push: Push } {
  const seat = SEAT_INFO[alert.seat].name;
  return alert.level >= 100
    ? { event: "seat_out", push: { title: `${seat} is out of usage`, message: alert.text, tags: ["hourglass"], priority: 4 } }
    : { event: "usage_alert", push: { title: `Usage alert: ${seat}`, message: alert.text, tags: ["warning"] } };
}

export class Notifier {
  private readonly db: Database;
  private readonly bus: EventBus;
  private readonly fetchFn: FetchFn;
  private readonly log: (line: string) => void;
  /** Last seen state of every task, per table. */
  private readonly seen = new Map<number, Map<number, TaskState>>();
  private readonly plansDone = new Set<number>();
  private queue: Promise<void> = Promise.resolve();
  private unsubscribe: (() => void) | null = null;

  constructor(opts: NotifierOptions) {
    this.db = opts.db;
    this.bus = opts.bus;
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /** Remembers where every task is now (nothing is sent for that), then listens. */
  start(): void {
    for (const table of listTables(this.db)) this.snapshot(table.id);
    this.unsubscribe = this.bus.subscribe((e) => {
      if (e.type === "tasks") this.tasksChanged(e.tableId);
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  settings(): NotifySettings {
    return getNotifySettings(this.db);
  }

  /** Waits for the pushes already queued (tests, shutdown). */
  idle(): Promise<void> {
    return this.queue;
  }

  /** A usage alert that is showing on the page (LimitService.onAlert). */
  alert(alert: UsageAlert): void {
    const { event, push } = alertPush(alert);
    this.send(event, push);
  }

  /** "Send test" in Settings: sent even when pushes are off, and the error is thrown. */
  async test(): Promise<NotifySettings> {
    const s = this.settings();
    try {
      await sendNtfy(this.fetchFn, s.server, s.topic, {
        title: "Roundtable test",
        message: "Pushes from Roundtable will show up here.",
        tags: ["wave"],
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      saveNotifySettings(this.db, { lastError: why });
      throw err;
    }
    return saveNotifySettings(this.db, { lastError: null, lastSentAt: new Date().toISOString() });
  }

  private snapshot(tableId: number): TaskInfo[] {
    const tasks = listTasks(this.db, tableId);
    this.seen.set(tableId, new Map(tasks.map((t) => [t.id, t.state])));
    return tasks;
  }

  private tasksChanged(tableId: number): void {
    const before = this.seen.get(tableId);
    const tasks = this.snapshot(tableId);
    if (!before) return; // a table connected after start: nothing to compare yet
    const table = getTable(this.db, tableId);
    const name = table?.name ?? "Roundtable";
    for (const task of tasks) {
      const was = before.get(task.id) ?? "todo";
      if (was === task.state) continue;
      const push = taskPush(task, name, task.state);
      if (push) this.send(push.event, push.push);
      if (task.state === "done" && task.planId !== null) this.checkPlan(task.planId, tasks, name);
    }
  }

  private checkPlan(planId: number, tasks: TaskInfo[], tableName: string): void {
    if (this.plansDone.has(planId)) return;
    const ofPlan = tasks.filter((t) => t.planId === planId);
    if (ofPlan.length === 0 || ofPlan.some((t) => t.state !== "done")) return;
    this.plansDone.add(planId);
    const goal = getPlan(this.db, planId)?.goal ?? "";
    this.send("plan_done", {
      title: `All done: ${clip(goal || "your plan", 80)}`,
      message: `${tableName}: all ${ofPlan.length} task${ofPlan.length === 1 ? "" : "s"} from this plan are done.`,
      tags: ["tada"],
    });
  }

  private send(event: NotifyEvent, push: Push): void {
    const s = this.settings();
    if (!s.on || !s.events[event]) return;
    this.queue = this.queue.then(async () => {
      try {
        await sendNtfy(this.fetchFn, s.server, s.topic, push);
        saveNotifySettings(this.db, { lastError: null, lastSentAt: new Date().toISOString() });
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        saveNotifySettings(this.db, { lastError: why });
        this.log(`Phone notification not sent: ${why}`);
      }
    });
  }
}
