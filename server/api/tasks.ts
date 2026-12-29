// Routes: tasks (list, create, edit, move, delete) and the live event stream.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  CHECKERS,
  SEAT_IDS,
  STATE_LABELS,
  TASK_STATES,
  canMove,
  type CreateTaskResponse,
  type ServerEvent,
  type TaskInfo,
  type TasksResponse,
} from "../../shared/types.js";
import { DIFFICULTIES, EFFORT_LEVELS, TASK_KINDS, isModelName } from "../../shared/models.js";
import { getTable } from "../db/tables.js";
import { createTask, deleteTask, foreignTaskIds, getTask, listTasks, updateTask, wouldCycle } from "../db/tasks.js";
import type { EventBus } from "../events.js";

const id = z.coerce.number().int().positive();
const title = z.string().trim().min(1, "Give the task a title").max(200, "Keep the title under 200 characters");
const details = z.string().max(20_000, "The details are too long");
const seat = z.enum(SEAT_IDS).nullable();
const acceptance = z
  .array(z.string().trim().max(500, "Keep each criterion under 500 characters"))
  .max(50, "That's a lot of criteria; keep it under 50")
  .transform((list) => list.filter((c) => c.length > 0));
const dependsOn = z.array(z.number().int().positive()).max(100);

const createBody = z.object({
  tableId: id,
  title,
  details: details.optional().default(""),
  seat,
  acceptance: acceptance.optional().default([]),
  dependsOn: dependsOn.optional().default([]),
  chairFills: z.boolean().optional().default(false),
  /** Start a run right away (quick tasks made with @claude). */
  start: z.boolean().optional().default(false),
});

const updateBody = z.object({
  title: title.optional(),
  details: details.optional(),
  seat: seat.optional(),
  acceptance: acceptance.optional(),
  dependsOn: dependsOn.optional(),
  state: z.enum(TASK_STATES).optional(),
  chairFills: z.boolean().optional(),
  checker: z.enum(CHECKERS).nullable().optional(),
  kind: z.enum(TASK_KINDS).nullable().optional(),
  difficulty: z.enum(DIFFICULTIES).nullable().optional(),
  /** A pinned model for this task; null = the seat's setting. */
  model: z.string().trim().refine(isModelName, "That isn't a model name the CLI would take").nullable().optional(),
  effort: z.enum(EFFORT_LEVELS).nullable().optional(),
});

function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Invalid request";
}

/** How often the stream sends a comment so proxies and the browser keep it open. */
export const HEARTBEAT_MS = 20_000;

/**
 * How many pages get live updates over an open line. A browser allows six connections
 * to one address, shared by all its tabs, and buttons need some of them. The page that
 * has had its line the longest gives it up ("rest") and looks by itself from time to
 * time; it gets a line again when you use it.
 */
export const MAX_STREAMS = 3;

export type TaskRunHooks = {
  /** Is a seat process working on this task right now? Such a task can't be moved or deleted until it stops. */
  isRunning: (taskId: number) => boolean;
  /** Starts a run; used by POST /tasks with start: true. */
  start: (taskId: number) => { task: TaskInfo } | { error: string };
  /** The button on its card whose work is still going, if any. */
  pressed?: (taskId: number) => TaskInfo["pressed"];
};

const NO_RUNS: TaskRunHooks = { isRunning: () => false, start: () => ({ error: "Runs aren't available here" }) };

export function tasksApi(db: Database, bus: EventBus, opts: TaskRunHooks = NO_RUNS): Hono {
  const isRunning = opts.isRunning;
  const api = new Hono();

  const now = (t: TaskInfo): TaskInfo => {
    const pressed = opts.pressed?.(t.id);
    return pressed ? { ...t, pressed } : t;
  };

  const changed = (tableId: number) => bus.publish({ type: "tasks", tableId });

  /** A seat that is off at this table can't take tasks. Returns an error message or null. */
  function seatProblem(tableId: number, s: string | null): string | null {
    if (s === null) return null;
    const enabled = getTable(db, tableId)?.seats.find((x) => x.seat === s)?.enabled ?? false;
    return enabled ? null : "That seat is turned off at this table";
  }

  function depsProblem(tableId: number, taskId: number | null, deps: number[]): string | null {
    if (taskId !== null && deps.includes(taskId)) return "A task can't wait for itself";
    if (foreignTaskIds(db, tableId, deps).length > 0) return "A task can only wait for tasks at the same table";
    if (taskId !== null && wouldCycle(db, taskId, deps)) return "That would make tasks wait for each other in a loop";
    return null;
  }

  api.get("/tasks", (c) => {
    const tableId = id.safeParse(c.req.query("tableId"));
    if (!tableId.success) return c.json({ error: "Say which table: ?tableId=" }, 400);
    if (!getTable(db, tableId.data)) return c.json({ error: "No such table" }, 404);
    return c.json<TasksResponse>({ tasks: listTasks(db, tableId.data).map(now) });
  });

  api.get("/tasks/:id", (c) => {
    const task = getTask(db, Number(c.req.param("id")));
    return task ? c.json(now(task)) : c.json({ error: "No such task" }, 404);
  });

  api.post("/tasks", async (c) => {
    const body = createBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const b = body.data;
    if (!getTable(db, b.tableId)) return c.json({ error: "No such table" }, 404);
    const problem = seatProblem(b.tableId, b.seat) ?? depsProblem(b.tableId, null, b.dependsOn);
    if (problem) return c.json({ error: problem }, 400);
    const { start, ...fields } = b;
    const task = createTask(db, fields);
    changed(task.tableId);
    if (!start) return c.json<CreateTaskResponse>(task, 201);
    // "@claude ..." starts at once. The task is kept even if it can't start; the reply says why.
    const started = opts.start(task.id);
    return c.json<CreateTaskResponse>("error" in started ? { ...task, startError: started.error } : started.task, 201);
  });

  api.patch("/tasks/:id", async (c) => {
    const taskId = Number(c.req.param("id"));
    const body = updateBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const current = getTask(db, taskId);
    if (!current) return c.json({ error: "No such task" }, 404);
    const p = body.data;

    if (p.state !== undefined && p.state !== current.state) {
      if (isRunning(taskId)) return c.json({ error: "A seat is working on this task. Stop it first." }, 409);
      if (!canMove(current.state, p.state)) {
        return c.json({ error: `A task can't go from ${STATE_LABELS[current.state]} to ${STATE_LABELS[p.state]}` }, 400);
      }
      // Only the runner sets Working, when it starts a seat (POST /tasks/:id/start).
      if (p.state === "working") return c.json({ error: "Use Start to put a seat to work on this task" }, 400);
      if (p.state === "review") return c.json({ error: "Use Approve to finish this task: it pushes the branch and opens the pull request" }, 400);
      if (p.state === "waiting_for_limit") return c.json({ error: "Use Start: the task waits by itself when its AI is out of usage" }, 400);
    }
    // The AI at work, the Chair's check and the next round all go by these, so they hold until that is over.
    const reworded =
      (p.seat !== undefined && p.seat !== current.seat) ||
      (p.title !== undefined && p.title !== current.title) ||
      (p.details !== undefined && p.details !== current.details) ||
      (p.acceptance !== undefined && JSON.stringify(p.acceptance) !== JSON.stringify(current.acceptance));
    if (reworded && isRunning(taskId)) {
      return c.json({ error: "This task is being worked on or checked. Change its AI and its text once that's done, or stop it first." }, 409);
    }
    const problem =
      (p.seat !== undefined ? seatProblem(current.tableId, p.seat) : null) ??
      (p.dependsOn !== undefined ? depsProblem(current.tableId, taskId, p.dependsOn) : null);
    if (problem) return c.json({ error: problem }, 400);

    // Back to To do from Waiting for limit: it waits for you now, not for the seat.
    const unqueue = current.state === "waiting_for_limit" && p.state === "todo";
    // A pinned model belongs to its seat: a new seat drops it, unless a new one comes with it.
    const seatMoved = p.seat !== undefined && p.seat !== current.seat && p.model === undefined && current.model !== null;
    const patch = { ...p, ...(unqueue ? { queued: false } : {}), ...(seatMoved ? { model: null } : {}) };
    const task = updateTask(db, taskId, patch);
    changed(current.tableId);
    return c.json(task);
  });

  api.delete("/tasks/:id", (c) => {
    const task = getTask(db, Number(c.req.param("id")));
    if (!task) return c.json({ error: "No such task" }, 404);
    if (isRunning(task.id)) return c.json({ error: "A seat is working on this task. Stop it first." }, 409);
    deleteTask(db, task.id);
    changed(task.tableId);
    return c.json({ ok: true });
  });

  const lines = new Set<() => void>();

  // Live updates. ?tableId= limits the stream to one table.
  api.get("/events", (c) => {
    const only = id.safeParse(c.req.query("tableId"));
    const tableId = only.success ? only.data : null;
    return streamSSE(c, async (stream) => {
      const queue: ServerEvent[] = [];
      let wake: (() => void) | null = null;
      let resting = false;
      const rest = () => {
        resting = true;
        wake?.();
      };
      lines.add(rest);
      if (lines.size > MAX_STREAMS) {
        const oldest = [...lines][0];
        if (oldest) {
          lines.delete(oldest);
          oldest();
        }
      }
      const unsubscribe = bus.subscribe((event) => {
        if (tableId !== null && "tableId" in event && event.tableId !== tableId) return;
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        lines.delete(rest);
        unsubscribe();
        wake?.();
      });

      await stream.writeSSE({ event: "ready", data: "{}" });
      while (!stream.aborted) {
        if (resting) {
          await stream.writeSSE({ event: "rest", data: "{}" });
          break;
        }
        const event = queue.shift();
        if (event) {
          await stream.writeSSE({ event: "change", data: JSON.stringify(event) });
          continue;
        }
        // Sleep until an event arrives, the tab closes, or it's time for a heartbeat.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, HEARTBEAT_MS);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
        if (!stream.aborted && !resting && queue.length === 0) await stream.write(": heartbeat\n\n");
      }
      lines.delete(rest);
      unsubscribe();
    });
  });

  return api;
}
