// Phone notifications (A11). Watches the live events for task state changes
// and the usage alerts, and sends a push for each event you turned on.
// Pushes go out one at a time and never block the work: a failure is only
// remembered so Settings can show it.
import type { Database } from "better-sqlite3";
import { isGenerated } from "../../shared/generated.js";
import { clip } from "../../shared/text.js";
import { SEAT_INFO, type NotifyEvent, type NotifySettings, type TaskInfo, type TaskState, type UsageAlert } from "../../shared/types.js";
import { listChecks } from "../db/checks.js";
import { getNotifySettings, saveNotifySettings } from "../db/notify.js";
import { getPlan } from "../db/plans.js";
import { getTable, listTables } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import { saverFor } from "../db/saver.js";
import { redactSecrets } from "../secrets.js";
import type { EventBus } from "../events.js";
import { sendNtfy, type FetchFn, type Push } from "./ntfy.js";

export type NotifierOptions = {
  db: Database;
  bus: EventBus;
  fetch?: FetchFn;
  log?: (line: string) => void;
  /** Is this failed task about to start again by itself? Then nothing is sent for it. */
  picksUp?: (taskId: number) => boolean;
};

/** What a task push needs to know besides the task: each piece is read from the database. */
export type PushFacts = {
  /** The PR was announced before (a later round or a conflict fix updated it). */
  prSeenBefore?: boolean;
  /** How the work got through: the Chair's check passed, or you approved it. */
  approvedBy?: "chair" | "you" | null;
  /** Auto-merge is on and takes it from here: nothing in the check leaves the pull request to you. */
  mergesItself?: boolean;
  /** The task's latest run ended without finishing (a conflict fix that left markers). */
  runFailed?: boolean;
  /** You pressed Stop. */
  stopped?: boolean;
  /** The last thing the task's log said: why it stopped or waits. */
  why?: string | null;
};

/** Where a log line goes on with the words of a program or an AI, which can be a line of your code. */
const THEIR_WORDS = [
  /\n/,
  /\s(?:It|Git|GitHub) said:/,
  /\sLast (?:output|problem):/,
  /(?<=reported an error[^:]{0,80}|stopped without an answer[^:]{0,80}|refuses to commit the work|Couldn't commit [^:]{0,120}|\bgit [\w-]+ failed): /,
  // Git's own reasons for a push that failed go along; anything else can come from a hook.
  /(?<=Couldn't push [^:]{0,120}): (?!\S+ does not appear to be|(?:fatal: |remote: |ERROR: )*(?:unable to access|could not (?:read|resolve)|permission|repository not found|authentication failed|support for password|the requested URL|host key|connection|'[^'\n]*' does not appear|couldn't read|commits were|git can|git couldn|GitHub has))/i,
  /(?<=refused to commit what it left),/,
  /(?<=\.) - /,
];

/** One line from the log in Roundtable's own words, made short and plain for a phone screen. */
function reason(text: string | null | undefined): string | null {
  const all = text?.trim() ?? "";
  const cuts = THEIR_WORDS.flatMap((re) => re.exec(all)?.index ?? []);
  const own = redactSecrets(cuts.length > 0 ? all.slice(0, Math.min(...cuts)) : all).replace(/\s+/g, " ").trim();
  if (!own) return null;
  return cuts.length > 0 ? `${clip(own.replace(/[.:]$/, ""), 180)}. The log in Roundtable says more.` : clip(own, 220);
}

/** The push for a task that moved into `state`, or null when that move sends nothing. */
export function taskPush(task: TaskInfo, tableName: string, state: TaskState, facts: PushFacts = {}): { event: NotifyEvent; push: Push } | null {
  const title = clip(task.title, 80);
  const seat = task.seat ? SEAT_INFO[task.seat].name : "The seat";
  const why = reason(facts.why);
  switch (state) {
    case "review": {
      // Back in Review after a run that didn't finish: nothing new is on GitHub, and Roundtable tries again by itself.
      if (facts.runFailed) return null;
      const passed = facts.approvedBy === "chair" ? "passed the Chair's check" : facts.approvedBy === "you" ? "has your approval" : "is done";
      if (!task.prUrl) {
        return {
          event: "pr_ready",
          push: { title: `Ready to look over: ${title}`, message: `${tableName}: ${seat}'s work ${passed}. ${task.result === "nothing" ? "There's no pull request for it, so look it over in Roundtable." : "It has no pull request: Roundtable says which branch to merge."}`, tags: ["white_check_mark"] },
        };
      }
      const auto = "Auto-merge is on: Roundtable merges it once GitHub's checks pass.";
      if (facts.prSeenBefore) {
        return {
          event: "pr_ready",
          push: { title: `Pull request updated: ${title}`, message: `${tableName}: ${seat}'s new work ${passed} and is on the pull request now. ${facts.mergesItself ? auto : "Tap to open it on GitHub."}`, click: task.prUrl, tags: ["arrows_counterclockwise"] },
        };
      }
      return {
        event: "pr_ready",
        push: { title: `${facts.mergesItself ? "Ready" : "Ready to merge"}: ${title}`, message: `${tableName}: ${seat}'s work ${passed}. ${facts.mergesItself ? auto : "Tap to open the pull request on GitHub and merge it."}`, click: task.prUrl, tags: ["white_check_mark"] },
      };
    }
    case "needs_you":
      return {
        event: "needs_you",
        push: {
          title: `Needs you: ${title}`,
          message: `${tableName}: ${why ?? "It waits for you to look it over. In Roundtable, approve it or send feedback."}`,
          click: task.prUrl ?? undefined,
          tags: ["raising_hand"],
          priority: 4,
        },
      };
    case "failed":
      if (facts.stopped) return null;
      return {
        event: "task_failed",
        push: { title: `Failed: ${title}`, message: `${tableName}: ${why ?? `${seat} stopped. The log in Roundtable says why.`}`, tags: ["x"], priority: 4 },
      };
    default:
      return null;
  }
}

/** The push for a task that stays where it is but now waits for you (say, a conflict after the last try). */
export function waitsPush(task: TaskInfo, tableName: string, text: string): { event: NotifyEvent; push: Push } {
  return {
    event: "needs_you",
    push: { title: `Needs you: ${clip(task.title, 80)}`, message: `${tableName}: ${reason(text) ?? "It waits for you."}`, click: task.prUrl ?? undefined, tags: ["raising_hand"], priority: 4 },
  };
}

/** The push for a usage alert: "out of usage" is its own event, also beside an alert at 100%. */
export function alertPush(alert: UsageAlert): { event: NotifyEvent; push: Push } {
  const seat = SEAT_INFO[alert.seat].name;
  return alert.period === "out"
    ? { event: "seat_out", push: { title: `${seat} is out of usage`, message: alert.text, tags: ["hourglass"], priority: 4 } }
    : { event: "usage_alert", push: { title: `Usage alert: ${seat}`, message: alert.text, tags: ["warning"] } };
}

export class Notifier {
  private readonly db: Database;
  private readonly bus: EventBus;
  private readonly fetchFn: FetchFn;
  private readonly log: (line: string) => void;
  private readonly picksUp: (taskId: number) => boolean;
  /** Last seen state and plan of every task, per table. */
  private readonly seen = new Map<number, Map<number, Pick<TaskInfo, "state" | "planId">>>();
  /** Pull requests a push already announced (or that were open before Roundtable started). */
  private readonly prsSeen = new Set<string>();
  private readonly tablesSeen = new Set<number>();
  private readonly plansDone = new Set<number>();
  private queue: Promise<void> = Promise.resolve();
  private unsubscribe: (() => void) | null = null;

  constructor(opts: NotifierOptions) {
    this.db = opts.db;
    this.bus = opts.bus;
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.picksUp = opts.picksUp ?? (() => false);
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /**
   * Remembers where every task is now (nothing is sent for that), then listens. `cutOff`:
   * tasks that were in the middle when Roundtable last stopped, so you hear which wait for you now.
   */
  start(cutOff: number[] = []): void {
    for (const table of listTables(this.db)) this.snapshot(table.id);
    this.unsubscribe = this.bus.subscribe((e) => {
      if (e.type === "tasks") this.tasksChanged(e.tableId);
      else if (e.type === "waits") this.waits(e.taskId, e.text);
    });
    this.tellCutOff(cutOff);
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
    this.seen.set(tableId, new Map(tasks.map((t) => [t.id, { state: t.state, planId: t.planId }])));
    if (!this.tablesSeen.has(tableId)) {
      // First look at this table: pull requests already open count as announced.
      for (const t of tasks) if (t.prUrl) this.prsSeen.add(t.prUrl);
      this.tablesSeen.add(tableId);
    }
    return tasks;
  }

  private tasksChanged(tableId: number): void {
    const before = this.seen.get(tableId);
    const tasks = this.snapshot(tableId);
    if (!before) return; // a table connected after start: nothing to compare yet
    const table = getTable(this.db, tableId);
    const name = table?.name ?? "Roundtable";
    for (const task of tasks) {
      const was = before.get(task.id)?.state ?? "todo";
      if (was === task.state) continue;
      if (task.state === "failed" && this.picksUp(task.id)) {
        // Looked at again when it has started, or hasn't.
        this.seen.get(tableId)?.set(task.id, { state: was, planId: task.planId });
        continue;
      }
      const push = taskPush(task, name, task.state, this.facts(task, was, table?.autoMerge === true));
      if (push) this.send(push.event, push.push);
      if (task.state === "review" && task.prUrl && push) this.prsSeen.add(task.prUrl);
      if (task.state === "done" && task.planId !== null) this.checkPlan(task.planId, tasks, name);
    }
    // Deleting a plan's last open task finishes the plan too.
    const there = new Set(tasks.map((t) => t.id));
    for (const [id, t] of before) if (!there.has(id) && t.planId !== null && t.state !== "done") this.checkPlan(t.planId, tasks, name);
  }

  /** One push for all tasks that a restart left waiting for you. */
  private tellCutOff(taskIds: number[]): void {
    const { events } = this.settings();
    const waiting = taskIds.flatMap((id) => {
      const task = getTask(this.db, id);
      if (!task || (task.state !== "failed" && task.state !== "needs_you")) return [];
      const push = taskPush(task, getTable(this.db, task.tableId)?.name ?? "Roundtable", task.state, this.facts(task, "working", false));
      return push && events[push.event] ? [{ task, ...push }] : [];
    });
    const [first] = waiting;
    if (!first) return;
    if (waiting.length === 1) return this.send(first.event, first.push);
    const titles = waiting.slice(0, 3).map((w) => clip(w.task.title, 60)).join(", ");
    this.send(first.event, {
      title: `${waiting.length} tasks need you`,
      message: `Roundtable was closed while they were worked on: ${titles}${waiting.length > 3 ? `, and ${waiting.length - 3} more` : ""}. Open it to go on.`,
      tags: ["raising_hand"],
      priority: 4,
    });
  }

  /** What the push for this task's move needs from its latest run and check. */
  private facts(task: TaskInfo, was: TaskState, autoMerge: boolean): PushFacts {
    const run = task.runId ? (this.db.prepare("SELECT status, stopping FROM runs WHERE id = ?").get(task.runId) as { status: string; stopping: number } | undefined) : undefined;
    const check = listChecks(this.db, task.id)[0];
    // Approve in Needs you is you, whatever the last check said; otherwise the check that passed.
    const approvedBy = was === "needs_you" ? "you" : check?.pass === true ? (check.checker === "chair" ? "chair" : "you") : null;
    const mergesItself = autoMerge && check?.pass === true && !(check.checker === "chair" && check.unseen.some((f) => !isGenerated(f)));
    const kinds = task.state === "failed" ? ["error"] : ["error", "status"];
    const last = task.runId
      ? (this.db
          .prepare(`SELECT data FROM run_events WHERE run_id = ? AND kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY id DESC LIMIT 1`)
          .get(task.runId, ...kinds) as { data: string } | undefined)
      : undefined;
    let why: string | null;
    try {
      why = last ? String((JSON.parse(last.data) as { text?: unknown }).text ?? "") || null : null;
    } catch {
      why = null;
    }
    return { prSeenBefore: task.prUrl ? this.prsSeen.has(task.prUrl) : false, approvedBy, mergesItself, runFailed: was === "working" && run?.status === "failed", stopped: run?.status === "stopped" || run?.stopping === 1, why };
  }

  private waits(taskId: number, text: string): void {
    const task = getTask(this.db, taskId);
    if (!task) return;
    const name = getTable(this.db, task.tableId)?.name ?? "Roundtable";
    const { event, push } = waitsPush(task, name, text);
    this.send(event, push);
  }

  private checkPlan(planId: number, tasks: TaskInfo[], tableName: string): void {
    if (this.plansDone.has(planId)) return;
    const ofPlan = tasks.filter((t) => t.planId === planId);
    if (ofPlan.length === 0 || ofPlan.some((t) => t.state !== "done")) return;
    this.plansDone.add(planId);
    const plan = getPlan(this.db, planId);
    // "Fill in #1" was Roundtable's own question to the Chair, not a plan of yours.
    if (plan?.kind === "fill") return;
    const goal = redactSecrets(plan?.goal ?? "");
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
        const lastSentAt = new Date().toISOString();
        saverFor(this.db).save(() => saveNotifySettings(this.db, { lastError: null, lastSentAt }));
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        saverFor(this.db).save(() => saveNotifySettings(this.db, { lastError: why }));
        this.log(`Phone notification not sent: ${why}`);
      }
    });
  }
}
