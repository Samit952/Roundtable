// The Chair (A8): turns a goal into a plan of tasks, fills in one-line tasks,
// and turns approved plans into real tasks. Nothing runs until the user
// approves. Planning happens in the background; the page hears about it over
// the event bus ("chat" and "tasks" events).
import path from "node:path";
import type { Database } from "better-sqlite3";
import { parseChat, quickDraft } from "../../shared/chat.js";
import {
  SEAT_INFO,
  type ChatMessage,
  type FillPlan,
  type Plan,
  type PlanInfo,
  type SeatId,
  type TableInfo,
  type TaskInfo,
} from "../../shared/types.js";
import { addMessage, createPlan, getPlan, movePlan, planningPlans, tasksInOpenFills } from "../db/plans.js";
import { latestNotes } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { createTask, getTask, listTasks } from "../db/tasks.js";
import { runsToday } from "../db/usage.js";
import type { UsageService } from "../usage/service.js";
import type { EventBus } from "../events.js";
import { clip } from "../seats/claude-stream.js";
import { findClaude } from "../seats/claude.js";
import { redactSecrets } from "../secrets.js";
import { fillPrompt, planPrompt, type ChairContext, type Retry } from "./prompts.js";
import { claudeChairCall, type ChairCall } from "./runner.js";
import { checkFill, checkPlan, readFillAnswer, readPlanAnswer, type Checked } from "./schemas.js";

export class ChairError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

export type ChairOptions = {
  dataDir: string;
  /** One call to the Chair. Tests pass a fake. */
  call?: ChairCall;
  timeoutMs?: number;
  /** Live usage, so the Chair picks seats with room left (A8). Without it the Chair sees runs today only. */
  usage?: UsageService;
};

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const GOAL_MAX = 20_000;

function list(ids: number[]): string {
  const tags = ids.map((id) => `#${id}`);
  return tags.length <= 1 ? (tags[0] ?? "") : `${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`;
}

function enabledSeats(table: TableInfo): SeatId[] {
  return table.seats.filter((s) => s.enabled).map((s) => s.seat);
}

/**
 * The seats the Chair may give work to (A8 "assigning by usage", enforced in code):
 * turned on, and not at the stop threshold. If every seat is that full, all the
 * turned-on ones stay allowed, so a plan can still be made and waits for you.
 */
export function assignableSeats(table: TableInfo, full: readonly SeatId[]): SeatId[] {
  const on = enabledSeats(table);
  const room = on.filter((s) => !full.includes(s));
  return room.length > 0 ? room : on;
}

export class Chair {
  private readonly call: ChairCall;
  private readonly working = new Map<number, { done: Promise<void>; abort: AbortController }>();

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly opts: ChairOptions,
  ) {
    this.call = opts.call ?? claudeChairCall(findClaude);
  }

  /** Resolves when the plan's background work has ended (tests). */
  async whenDone(planId: number): Promise<void> {
    await this.working.get(planId)?.done;
  }

  /**
   * A chat bar message. "@seat ..." makes a quick task for that seat that
   * starts by itself (no planning); anything else goes to the Chair as a goal.
   */
  ask(tableId: number, text: string): { message: ChatMessage; plan?: PlanInfo; task?: TaskInfo } {
    const table = getTable(this.db, tableId);
    if (!table) throw new ChairError("No such table", 404);
    const parsed = parseChat(text);
    if (!parsed.ok) throw new ChairError(parsed.error, 400);
    if (parsed.text.length > GOAL_MAX) throw new ChairError("That message is too long", 400);
    return parsed.seat ? this.quickTask(table, parsed.seat, parsed.text) : this.planGoal(table, parsed.text);
  }

  /** Asks the Chair to fill in one-line tasks (A6). No ids = every one at the table that is waiting. */
  fill(tableId: number, taskIds?: number[]): { message: ChatMessage; plan: PlanInfo } {
    const table = getTable(this.db, tableId);
    if (!table) throw new ChairError("No such table", 404);
    this.chairCanPlan(table);
    const busy = tasksInOpenFills(this.db, tableId);
    const waiting = listTasks(this.db, tableId).filter(
      (t) => t.chairFills && t.state === "todo" && !t.running && !busy.has(t.id) && (taskIds === undefined || taskIds.includes(t.id)),
    );
    if (waiting.length === 0) {
      throw new ChairError(taskIds?.length === 1 ? "That task isn't waiting for the Chair (or the Chair is on it already)." : "No one-line tasks are waiting for the Chair.", 400);
    }
    const ids = waiting.map((t) => t.id);
    const ask = `Fill in ${list(ids)}`;
    const plan = createPlan(this.db, { tableId, kind: "fill", goal: ask, seat: table.chairSeat, model: table.planModel });
    const message = addMessage(this.db, { tableId, role: "user", text: ask, planId: plan.id });
    this.work(plan, table, (retry) => fillPrompt(this.context(table), waiting, retry), (answer) => readFillAnswer(answer, this.assignable(table), ids));
    this.chatChanged(tableId);
    return { message, plan };
  }

  /**
   * Approves a ready plan: one transaction moves it to approved and makes the
   * tasks, so a double click or a second tab can't make them twice. `draft` is
   * the plan as the user edited it. Approved tasks start by themselves.
   */
  approve(planId: number, draft?: unknown): { plan: PlanInfo; tasks: TaskInfo[] } {
    const plan = getPlan(this.db, planId);
    if (!plan) throw new ChairError("No such plan", 404);
    if (plan.status !== "ready") throw new ChairError(this.notReady(plan), 409);
    const table = getTable(this.db, plan.tableId);
    if (!table) throw new ChairError("No such table", 404);

    let ids: number[];
    let skipped: number[] = [];
    if (plan.kind === "goal") {
      const final = this.checked(draft === undefined ? plan.draft : draft, (raw) => checkPlan(raw, enabledSeats(table)));
      ids = this.db.transaction(() => {
        if (!movePlan(this.db, planId, "ready", "approved", { draft: final })) throw new ChairError("Someone else approved or cancelled this plan just now.", 409);
        return this.makeTasks(table.id, planId, final);
      })();
    } else {
      const asked = plan.draft?.tasks.map((t) => t.id) ?? [];
      const final = this.checked(draft === undefined ? plan.draft : draft, (raw) => checkFill(raw, enabledSeats(table), asked));
      ({ ids, skipped } = this.db.transaction(() => {
        if (!movePlan(this.db, planId, "ready", "approved", { draft: final })) throw new ChairError("Someone else approved or cancelled this plan just now.", 409);
        return this.fillTasks(table.id, planId, final);
      })());
    }

    const verb = plan.kind === "goal" ? "Added" : "Filled in";
    let text = ids.length > 0 ? `Approved. ${verb} ${list(ids)}.` : "Approved, but there was nothing left to change.";
    if (skipped.length > 0) text += ` Left ${list(skipped)} as they were: they changed or started meanwhile.`;
    if (ids.length > 0) text += " Tasks start by themselves once what they wait for is done and their seat is free.";
    addMessage(this.db, { tableId: table.id, role: "chair", text, planId });
    this.tasksChanged(table.id);
    this.chatChanged(table.id);
    const after = getPlan(this.db, planId);
    if (!after) throw new ChairError("No such plan", 404);
    return { plan: after, tasks: ids.map((id) => getTask(this.db, id)).filter((t): t is TaskInfo => t !== null) };
  }

  /** Cancels a plan that is planning or waiting for approval. A planning call is stopped. */
  cancel(planId: number): PlanInfo {
    const plan = getPlan(this.db, planId);
    if (!plan) throw new ChairError("No such plan", 404);
    if (plan.status !== "planning" && plan.status !== "ready") throw new ChairError(this.notReady(plan), 409);
    if (!movePlan(this.db, planId, plan.status, "cancelled")) throw new ChairError("This plan changed just now. Look again.", 409);
    this.working.get(planId)?.abort.abort();
    addMessage(this.db, { tableId: plan.tableId, role: "chair", text: "Cancelled. Nothing was added.", planId });
    this.chatChanged(plan.tableId);
    const after = getPlan(this.db, planId);
    if (!after) throw new ChairError("No such plan", 404);
    return after;
  }

  /** On startup: plans cut off mid-planning by a restart are marked failed. */
  recover(): number {
    const stale = planningPlans(this.db);
    for (const p of stale) {
      if (movePlan(this.db, p.id, "planning", "failed", { error: "Roundtable stopped while the Chair was planning." })) {
        addMessage(this.db, { tableId: p.tableId, role: "chair", text: "Roundtable stopped while I was planning this. Ask again.", planId: p.id });
      }
    }
    return stale.length;
  }

  /** On shutdown: stop every planning call. */
  shutdown(): void {
    for (const w of this.working.values()) w.abort.abort();
  }

  // ---- internals ----

  private quickTask(table: TableInfo, seat: SeatId, text: string): { message: ChatMessage; task: TaskInfo } {
    const config = table.seats.find((s) => s.seat === seat);
    if (!config?.enabled) throw new ChairError(`${SEAT_INFO[seat].name} is turned off at this table. Turn it on in the seats list first.`, 400);
    const draft = quickDraft(text, seat);
    const { message, task } = this.db.transaction(() => {
      const created = createTask(this.db, { tableId: table.id, ...draft });
      this.db.prepare(`UPDATE tasks SET queued = 1, updated_at = ${NOW} WHERE id = ?`).run(created.id);
      const message = addMessage(this.db, { tableId: table.id, role: "user", text: `@${seat} ${text}`, taskId: created.id });
      const reply = `Added #${created.id} for ${SEAT_INFO[seat].name}. It starts as soon as ${SEAT_INFO[seat].name} is free.`;
      addMessage(this.db, { tableId: table.id, role: "chair", text: reply, taskId: created.id });
      return { message, task: created };
    })();
    this.tasksChanged(table.id);
    this.chatChanged(table.id);
    return { message, task: getTask(this.db, task.id) ?? task };
  }

  private planGoal(table: TableInfo, goal: string): { message: ChatMessage; plan: PlanInfo } {
    this.chairCanPlan(table);
    const plan = createPlan(this.db, { tableId: table.id, kind: "goal", goal, seat: table.chairSeat, model: table.planModel });
    const message = addMessage(this.db, { tableId: table.id, role: "user", text: goal, planId: plan.id });
    this.work(plan, table, (retry) => planPrompt(this.context(table), goal, retry), (answer) => readPlanAnswer(answer, this.assignable(table)));
    this.chatChanged(table.id);
    return { message, plan };
  }

  private chairCanPlan(table: TableInfo): void {
    if (table.chairSeat !== "claude") {
      throw new ChairError(`The ${SEAT_INFO[table.chairSeat].name} can't be the Chair yet. Pick Claude Code as the Chair on the welcome page, or start with @claude to skip planning.`, 400);
    }
  }

  private context(table: TableInfo): ChairContext {
    const usage = this.opts.usage?.snapshot();
    return {
      table,
      tasks: listTasks(this.db, table.id),
      notes: latestNotes(this.db, table.id),
      runsToday: usage?.runsToday ?? runsToday(this.db),
      usage: usage?.seats ?? null,
      stopAt: usage?.stopAt ?? 90,
      out: usage?.out ?? {},
    };
  }

  private assignable(table: TableInfo): SeatId[] {
    return assignableSeats(table, this.opts.usage?.full() ?? []);
  }

  /**
   * Asks the Chair in the background. An answer that doesn't fit the format
   * gets one more try, with the problem spelled out (A8: retry once).
   */
  private work<T extends Plan | FillPlan>(plan: PlanInfo, table: TableInfo, prompt: (retry?: Retry) => string, read: (answer: string) => Checked<T>): void {
    const abort = new AbortController();
    const ask = (input: string) =>
      this.call({ input, model: table.planModel, cwd: path.join(this.opts.dataDir, "chair", String(table.id)), timeoutMs: this.opts.timeoutMs ?? 180_000, signal: abort.signal });

    const done = (async () => {
      let outcome: Checked<T>;
      try {
        const first = await ask(prompt());
        if (!first.ok) {
          outcome = first;
        } else {
          outcome = read(first.text);
          if (!outcome.ok) {
            const second = await ask(prompt({ answer: first.text, problem: outcome.error }));
            outcome = second.ok ? read(second.text) : second;
            if (!outcome.ok && second.ok) outcome = { ok: false, error: `The Chair's answer didn't fit the plan format, twice. Last problem: ${outcome.error}` };
          }
        }
      } catch (err) {
        outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }

      if (outcome.ok) {
        if (movePlan(this.db, plan.id, "planning", "ready", { draft: outcome.value })) {
          const count = outcome.value.tasks.length;
          const lead = outcome.value.summary || (plan.kind === "goal" ? "Here's a plan." : "Here are the details.");
          const tail = plan.kind === "goal" ? `${count === 1 ? "1 task" : `${count} tasks`}, waiting for your approval.` : "Waiting for your approval.";
          addMessage(this.db, { tableId: table.id, role: "chair", text: `${lead} ${tail}`, planId: plan.id });
        }
      } else {
        const error = clip(redactSecrets(outcome.error), 1500);
        if (movePlan(this.db, plan.id, "planning", "failed", { error })) {
          addMessage(this.db, { tableId: table.id, role: "chair", text: `I couldn't make a plan. ${error}`, planId: plan.id });
        }
      }
      this.chatChanged(table.id);
    })().finally(() => this.working.delete(plan.id));
    this.working.set(plan.id, { done, abort });
  }

  private checked<T>(raw: unknown, check: (raw: unknown) => Checked<T>): T {
    const result = check(raw);
    if (!result.ok) throw new ChairError(`The plan can't be approved like this: ${result.error}`, 400);
    return result.value;
  }

  /** Makes the tasks of an approved goal plan, mapping keys to task ids for the order. */
  private makeTasks(tableId: number, planId: number, plan: Plan): number[] {
    const idByKey = new Map<string, number>();
    for (const t of plan.tasks) {
      const created = createTask(this.db, { tableId, title: t.title, details: t.details, seat: t.seat, acceptance: t.acceptance, dependsOn: [] });
      idByKey.set(t.key, created.id);
    }
    const setDep = this.db.prepare("INSERT OR IGNORE INTO task_deps (task_id, depends_on) VALUES (?, ?)");
    const mark = this.db.prepare("UPDATE tasks SET why_this_seat = ?, queued = 1, plan_id = ? WHERE id = ?");
    for (const t of plan.tasks) {
      const id = idByKey.get(t.key) as number;
      mark.run(t.why_this_seat || null, planId, id);
      for (const d of t.depends_on) setDep.run(id, idByKey.get(d) as number);
    }
    return [...idByKey.values()];
  }

  /** Writes the Chair's details into one-line tasks that are still waiting for them. */
  private fillTasks(tableId: number, planId: number, fill: FillPlan): { ids: number[]; skipped: number[] } {
    const ids: number[] = [];
    const skipped: number[] = [];
    const update = this.db.prepare(
      `UPDATE tasks SET title = ?, details = ?, seat = ?, why_this_seat = ?, acceptance = ?, chair_fills = 0, queued = 1, plan_id = ?, updated_at = ${NOW}
       WHERE id = ? AND table_id = ? AND chair_fills = 1 AND state = 'todo'`,
    );
    for (const t of fill.tasks) {
      const res = update.run(t.title, t.details, t.seat, t.why_this_seat || null, JSON.stringify(t.acceptance), planId, t.id, tableId);
      (res.changes > 0 ? ids : skipped).push(t.id);
    }
    return { ids, skipped };
  }

  private notReady(plan: PlanInfo): string {
    switch (plan.status) {
      case "planning":
        return "The Chair is still working on this plan.";
      case "approved":
        return "This plan was approved already.";
      case "cancelled":
        return "This plan was cancelled.";
      default:
        return "This plan failed. Ask the Chair again.";
    }
  }

  private tasksChanged(tableId: number): void {
    this.bus.publish({ type: "tasks", tableId });
  }

  private chatChanged(tableId: number): void {
    this.bus.publish({ type: "chat", tableId });
  }
}
