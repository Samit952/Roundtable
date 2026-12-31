// The Chair (A8): turns a goal into a plan of tasks, fills in one-line tasks,
// and turns approved plans into real tasks. Nothing runs until the user
// approves. Planning happens in the background; the page hears about it over
// the event bus ("chat" and "tasks" events).
import path from "node:path";
import type { Database } from "better-sqlite3";
import { parseChat, quickDraft } from "../../shared/chat.js";
import type { Difficulty, TaskKind } from "../../shared/models.js";
import {
  SEAT_INFO,
  type ChatMessage,
  type RouteInfo,
  type FillPlan,
  type FillTask,
  type Plan,
  type PlanInfo,
  type SeatId,
  type TableInfo,
  type TaskInfo,
} from "../../shared/types.js";
import { addMessage, createPlan, getPlan, movePlan, planningPlans, plansFor, tasksInOpenFills } from "../db/plans.js";
import { latestNotes } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { cleanTitle, createTask, getTask, listTasks } from "../db/tasks.js";
import { runsToday } from "../db/usage.js";
import { saverFor } from "../db/saver.js";
import type { UsageService } from "../usage/service.js";
import type { EventBus } from "../events.js";
import { clip } from "../seats/claude-stream.js";
import { findClaude } from "../seats/claude.js";
import { findCodex } from "../seats/codex.js";
import { assignableSeats, problemText, seatProblem } from "../../shared/usable.js";
import { CHAIR_SEAT_IDS, findModel } from "../../shared/models.js";
import { whenText } from "../../shared/when.js";
import { seatPassRates } from "../db/outcomes.js";
import { classifyTask } from "../routing/classify.js";
import { routeContext } from "../routing/context.js";
import { routePlan } from "../routing/router.js";
import { redactSecrets } from "../secrets.js";
import { countedCall } from "./counted.js";
import { fillPrompt, planPrompt, type ChairContext, type Retry } from "./prompts.js";
import { seatChairCall, type ChairCall } from "./runner.js";
import { MAX_FILL_TASKS, checkFill, checkPlan, readFillAnswer, readPlanAnswer, type Checked } from "./schemas.js";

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
  /** Marks the Chair's seat out when its error is a usage limit. */
  limits?: {
    markOut: (seat: SeatId, text: string) => string | null;
    /** Who "Move it" would give a task to. */
    moveTarget?: (taskId: number, from: SeatId) => SeatId | null;
  };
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

export class Chair {
  private readonly call: ChairCall;
  private readonly working = new Map<number, { done: Promise<void>; abort: AbortController }>();

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly opts: ChairOptions,
  ) {
    this.call = countedCall(db, bus, opts.call ?? seatChairCall({ claude: findClaude, codex: findCodex }));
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
    const waiting = listTasks(this.db, tableId)
      .filter((t) => t.chairFills && t.state === "todo" && !t.running && !busy.has(t.id) && (taskIds === undefined || taskIds.includes(t.id)))
      .slice(0, MAX_FILL_TASKS);
    if (waiting.length === 0) {
      throw new ChairError(taskIds?.length === 1 ? "That task isn't waiting for the Chair (or the Chair is on it already)." : "No one-line tasks are waiting for the Chair.", 400);
    }
    const ids = waiting.map((t) => t.id);
    const ask = `Fill in ${list(ids)}`;
    const plan = createPlan(this.db, { tableId, kind: "fill", goal: ask, seat: table.chairSeat, model: table.planModel });
    const message = addMessage(this.db, { tableId, role: "user", text: ask, planId: plan.id });
    // A seat you picked may be nearly full, but not off.
    const picked = waiting.flatMap((t) => (t.seat && enabledSeats(table).includes(t.seat) ? [t.seat] : []));
    this.work(
      plan,
      table,
      (retry) => fillPrompt(this.context(table, plan.id), waiting, retry),
      (answer) => readFillAnswer(answer, [...new Set([...this.assignable(table), ...picked])], ids),
      (value) => {
        const wrote = new Map(waiting.map((t) => [t.id, t.details.trim() || t.title]));
        return this.routeFill(table, { ...value, tasks: value.tasks.map((t) => withWas(t, wrote.get(t.id))) });
      },
    );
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
      const final = this.checked(draft === undefined ? plan.draft : draft, (raw) => checkPlan(raw, enabledSeats(table), "you"));
      ids = this.db.transaction(() => {
        if (!movePlan(this.db, planId, "ready", "approved", { draft: final })) throw new ChairError("Someone else approved or cancelled this plan just now.", 409);
        return this.makeTasks(table.id, planId, final);
      })();
    } else {
      const asked = plan.draft?.tasks.map((t) => t.id) ?? [];
      const wrote = new Map(plan.draft?.tasks.map((t) => [t.id, t.was]));
      const checked = this.checked(draft === undefined ? plan.draft : draft, (raw) => checkFill(raw, enabledSeats(table), asked, "you"));
      const final: FillPlan = { ...checked, tasks: checked.tasks.map((t) => withWas(t, wrote.get(t.id))) };
      ({ ids, skipped } = this.db.transaction(() => {
        if (!movePlan(this.db, planId, "ready", "approved", { draft: final })) throw new ChairError("Someone else approved or cancelled this plan just now.", 409);
        return this.fillTasks(table.id, planId, final);
      })());
    }

    const verb = plan.kind === "goal" ? "Added" : "Filled in";
    let text = ids.length > 0 ? `Approved. ${verb} ${list(ids)}.` : "Approved, but there was nothing left to change.";
    if (skipped.length > 0) text += ` Left ${list(skipped)} as they were: they changed or started meanwhile. Ask the Chair again if you want details for how they are now.`;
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
    const now = this.opts.usage?.snapshot();
    const problem = seatProblem(seat, table, now);
    if (problem?.why === "missing") throw new ChairError(problemText(problem), 400);
    const name = SEAT_INFO[seat].name;
    const when = (taskId: number) => {
      if (problem?.why === "signed-out") return `It starts by itself once ${name} is signed in.`;
      if (problem?.why !== "out") return `It starts as soon as ${name} is free.`;
      const to = table.limitFallback === "move" ? this.opts.limits?.moveTarget?.(taskId, seat) : null;
      const then = to
        ? `${SEAT_INFO[to].name} takes it`
        : table.limitFallback === "move"
          ? "it waits until an AI has room"
          : table.limitFallback === "wait"
            ? "it waits and starts by itself then"
            : "it waits in Waiting for limit. Move it to another AI there, or let it wait";
      return `${name} is out of usage until ${whenText(now?.out[seat]?.until ?? null)}, so ${then}.`;
    };
    const draft = quickDraft(text, seat);
    const { message, task } = this.db.transaction(() => {
      const created = createTask(this.db, { tableId: table.id, ...draft });
      this.db.prepare(`UPDATE tasks SET queued = 1, updated_at = ${NOW} WHERE id = ?`).run(created.id);
      const message = addMessage(this.db, { tableId: table.id, role: "user", text: `@${seat} ${text}`, taskId: created.id });
      const reply = `Added #${created.id} for ${name}. ${when(created.id)}`;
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
    this.work(
      plan,
      table,
      (retry) => planPrompt(this.context(table, plan.id), goal, retry),
      (answer) => readPlanAnswer(answer, this.assignable(table)),
      (value) => this.routeGoal(table, value),
    );
    this.chatChanged(table.id);
    return { message, plan };
  }

  private chairCanPlan(table: TableInfo): void {
    if (!(CHAIR_SEAT_IDS as readonly SeatId[]).includes(table.chairSeat)) {
      throw new ChairError(`The ${SEAT_INFO[table.chairSeat].name} can't be the Chair. Pick Claude Code or Codex CLI as the Chair in the table's settings, or start with @${table.chairSeat} to skip planning.`, 400);
    }
  }

  /**
   * The router's pass over a goal plan (A8 "routing"): every task gets a kind and
   * difficulty (the Chair's, or a guess from its words) and then the seat, model
   * and effort with the least usage that is still likely to pass. The Chair's
   * seat only breaks near ties.
   */
  private routeGoal(table: TableInfo, plan: Plan): Plan {
    const tasks = plan.tasks.map((t) => this.shape(noPins(t)));
    const routes = routePlan(tasks, this.routeContext(table));
    return { ...plan, tasks: tasks.map((t, i) => this.applyRoute(t, routes[i] ?? null)) };
  }

  /** The same for a fill plan, keeping what you set yourself on the one-line task: seat, model, effort, kind and difficulty. */
  private routeFill(table: TableInfo, fill: FillPlan): FillPlan {
    const yours = new Map(fill.tasks.map((t) => [t.id, getTask(this.db, t.id)]));
    // A model you set with no seat belongs to the seat that has it.
    const on = enabledSeats(table);
    // One you picked that is off by now can't do it, nor can its model.
    const isOff = (id: number) => {
      const seat = yours.get(id)?.seat;
      return seat && !on.includes(seat) ? seat : null;
    };
    const seatOf = (id: number) => {
      const t = yours.get(id);
      return isOff(id) ? null : (t?.seat ?? on.find((s) => findModel(s, t?.model)) ?? null);
    };
    const tasks = fill.tasks.map((t) => {
      const mine = yours.get(t.id);
      const shaped = this.shape({ ...noPins(t), ...(mine?.kind ? { kind: mine.kind } : {}), ...(mine?.difficulty ? { difficulty: mine.difficulty } : {}) });
      return { ...shaped, seat: seatOf(t.id) ?? t.seat, ...(mine?.model && !isOff(t.id) ? { model: mine.model } : {}), ...(mine?.effort ? { effort: mine.effort } : {}) };
    });
    const routes = routePlan(
      tasks.map((t) => ({ ...t, keepSeat: seatOf(t.id) !== null })),
      this.routeContext(table),
    );
    return {
      ...fill,
      tasks: tasks.map((t, i) => {
        const routed = this.applyRoute(t, routes[i] ?? null);
        const off = isOff(t.id);
        return off ? { ...routed, why_this_seat: `You picked ${SEAT_INFO[off].name}, which is off at this table.` } : routed;
      }),
    };
  }

  private shape<T extends { title: string; details: string; acceptance: string[]; kind?: TaskKind; difficulty?: Difficulty }>(t: T): T & { kind: TaskKind; difficulty: Difficulty } {
    const guess = classifyTask(t);
    return { ...t, kind: t.kind ?? guess.kind, difficulty: t.difficulty ?? guess.difficulty };
  }

  private applyRoute<T extends { seat: SeatId; why_this_seat: string }>(t: T, r: RouteInfo | null): T & { route?: RouteInfo } {
    if (!r) return t;
    if (r.seat === t.seat) return { ...t, route: r };
    const was = SEAT_INFO[t.seat].name;
    const known = Object.values(seatPassRates(this.db)).some((s) => s && s.runs > 0);
    return { ...t, seat: r.seat, why_this_seat: `${known ? "Picked for usage and past results" : "Picked for usage. There are no past results here yet"} (the Chair suggested ${was}).`, route: r };
  }

  private routeContext(table: TableInfo) {
    return routeContext(this.db, table, { seats: this.assignable(table), usage: this.opts.usage?.snapshot().seats ?? null });
  }

  private context(table: TableInfo, planId: number): ChairContext {
    const usage = this.opts.usage?.snapshot();
    return {
      table,
      tasks: listTasks(this.db, table.id),
      plans: plansFor(this.db, table.id, []).filter((p) => p.id !== planId),
      notes: latestNotes(this.db, table.id),
      runsToday: usage?.runsToday ?? runsToday(this.db),
      usage: usage?.seats ?? null,
      stopAt: usage?.stopAt ?? 90,
      out: usage?.out ?? {},
      ...(usage ? { setup: usage.setup } : {}),
      track: seatPassRates(this.db),
    };
  }

  /** The seats the Chair may give work to (A8 "assigning by usage", enforced in code). */
  private assignable(table: TableInfo): SeatId[] {
    return assignableSeats(table, this.opts.usage?.snapshot());
  }

  /**
   * Asks the Chair in the background. An answer that doesn't fit the format
   * gets one more try, with the problem spelled out (A8: retry once).
   */
  private work<T extends Plan | FillPlan>(plan: PlanInfo, table: TableInfo, prompt: (retry?: Retry) => string, read: (answer: string) => Checked<T>, refine: (value: T) => T): void {
    const abort = new AbortController();
    const ask = (input: string) =>
      this.call({
        input,
        seat: table.chairSeat === "codex" ? "codex" : "claude",
        model: table.planModel,
        effort: table.planEffort,
        cwd: path.join(this.opts.dataDir, "chair", String(table.id)),
        timeoutMs: this.opts.timeoutMs ?? 180_000,
        signal: abort.signal,
      });

    const done = (async () => {
      let outcome: Checked<T>;
      try {
        // Also when its seat counts as out: you asked for it now, and that time may be a guess.
        const first = await ask(prompt());
        if (!first.ok) {
          const limit = this.opts.limits?.markOut(table.chairSeat, first.error);
          outcome = limit ? { ok: false, error: `${limit} Ask again then, or pick another Chair in the table's settings.` } : first;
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
        try {
          outcome = { ok: true, value: refine(outcome.value) };
        } catch (err) {
          // Routing is an improvement, never a reason to lose the plan: keep the Chair's seats.
          console.error("Couldn't route the plan:", err instanceof Error ? err.message : err);
        }
      }
      const answer = outcome;
      const saver = saverFor(this.db);
      saver.save(() => this.db.transaction(() => this.keepAnswer(plan, table, answer))());
      await saver.idle();
      this.chatChanged(table.id);
    })().finally(() => this.working.delete(plan.id));
    this.working.set(plan.id, { done, abort });
  }

  /** Saves the Chair's plan, or why there is none, unless it was cancelled meanwhile. */
  private keepAnswer(plan: PlanInfo, table: TableInfo, outcome: Checked<Plan | FillPlan>): void {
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
      const shape = this.shape(t);
      const created = createTask(this.db, {
        tableId,
        title: t.title,
        details: t.details,
        seat: t.seat,
        acceptance: t.acceptance,
        dependsOn: [],
        kind: shape.kind,
        difficulty: shape.difficulty,
        model: t.model ?? null,
        effort: t.effort ?? null,
      });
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

  /** Writes the Chair's details into one-line tasks that still wait for them, as they were when it was asked. */
  private fillTasks(tableId: number, planId: number, fill: FillPlan): { ids: number[]; skipped: number[] } {
    const ids: number[] = [];
    const skipped: number[] = [];
    const update = this.db.prepare(
      `UPDATE tasks SET title = ?, details = ?, seat = ?, why_this_seat = ?, acceptance = ?, kind = ?, difficulty = ?, model = ?, effort = ?,
                        chair_fills = 0, queued = 1, plan_id = ?, updated_at = ${NOW}
       WHERE id = ? AND table_id = ? AND chair_fills = 1 AND state = 'todo'
         AND updated_at <= (SELECT created_at FROM plans WHERE id = ?)`,
    );
    for (const t of fill.tasks) {
      const shape = this.shape(t);
      const res = update.run(cleanTitle(t.title), t.details, t.seat, t.why_this_seat || null, JSON.stringify(t.acceptance), shape.kind, shape.difficulty, t.model ?? null, t.effort ?? null, planId, t.id, tableId, planId);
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

/** Your own line beside the Chair's words: once the plan is approved, the task holds only the latter. */
function withWas(t: FillTask, was: string | undefined): FillTask {
  return was ? { ...t, was } : t;
}

/**
 * Drops a model or effort the Chair wrote itself. Only you pin those (in the
 * plan editor or on a task); Roundtable picks the rest when each run starts.
 */
function noPins<T extends { model?: string | null; effort?: unknown }>(t: T): T {
  const copy = { ...t };
  delete copy.model;
  delete copy.effort;
  return copy;
}
