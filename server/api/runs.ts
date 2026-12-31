// Routes: start and stop a task's run, list its runs, and read a run's log. The notes feed is in notes.ts.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import {
  SEAT_IDS,
  type RunEventsResponse,
  type StartTaskResponse,
  type TaskChanges,
  type TaskChecksResponse,
  type TaskInfo,
  type TaskRunsResponse,
} from "../../shared/types.js";
import { getRun, listRunEvents, listRuns } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask, openDependencies } from "../db/tasks.js";
import type { CheckLoop } from "../chair/check.js";
import { taskChanges } from "../runs/changes.js";
import { RunError } from "../runs/manager.js";
import type { Starter } from "../runs/starter.js";

const id = z.coerce.number().int().positive();
const startBody = z.object({ seat: z.enum(SEAT_IDS).optional() }).optional().default({});
const approveBody = z.object({ pushAnyway: z.string().max(64).optional() });
const feedbackBody = z.object({ text: z.string() });
const after = z.coerce.number().int().min(0).optional().default(0);

export function runsApi(db: Database, runs: Starter, checks?: CheckLoop): Hono {
  const api = new Hono();

  // The check loop (Step 9): the check history, "Approve" (push and open the PR) and feedback for another round.
  api.get("/tasks/:id/checks", (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    return c.json<TaskChecksResponse>({ checks: checks?.checks(taskId.data) ?? [] });
  });

  api.post("/tasks/:id/approve", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    if (!checks) return c.json({ error: "The check loop isn't running here" }, 400);
    const body = approveBody.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: "Invalid request" }, 400);
    try {
      return c.json<TaskInfo>(await checks.approve(taskId.data, body.data.pushAnyway));
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  // "Commit and check": git refused the commit after a run, and the cause is fixed now.
  api.post("/tasks/:id/commit", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    if (!checks) return c.json({ error: "The check loop isn't running here" }, 400);
    try {
      return c.json<TaskInfo>(await checks.commitAndCheck(taskId.data), 202);
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/feedback", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    if (!checks) return c.json({ error: "The check loop isn't running here" }, 400);
    const body = feedbackBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Write what should change first" }, 400);
    try {
      return c.json<TaskInfo>(await checks.feedback(taskId.data, body.data.text), 202);
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  // Look at the PRs in Review now (the page calls this when it gets focus), so a PR
  // merged on GitHub moves to Done without waiting for the next timed look. It answers
  // at once: GitHub can take minutes, and the page hears of a merge by its "tasks" event.
  api.post("/prs/refresh", (c) => {
    void checks?.tick().catch((err: unknown) => console.error("Couldn't look at the pull requests:", err));
    return c.json({ ok: true }, 202);
  });

  api.post("/tasks/:id/start", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success) return c.json({ error: "No such task" }, 404);
    const raw: unknown = await c.req.json().catch(() => undefined);
    const body = startBody.safeParse(raw);
    if (!body.success) return c.json({ error: "That isn't a seat Roundtable knows" }, 400);
    // It would work without what it waits for. Rounds that Roundtable starts itself don't come this way.
    const state = getTask(db, taskId.data)?.state;
    const waits = state === "todo" || state === "failed" ? openDependencies(db, taskId.data).map((d) => `#${d}`) : [];
    if (waits.length > 0) return c.json({ error: `This task waits for ${waits.join(" and ")}. Start it once ${waits.length > 1 ? "those are" : "that one is"} done, or take that off in the task's details.` }, 409);
    try {
      await runs.ready(taskId.data, body.data.seat);
      return c.json<StartTaskResponse>(runs.start(taskId.data, body.data.seat), 202);
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/stop", (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    try {
      if (!runs.stop(taskId.data)) return c.json({ error: "Nothing is running for this task" }, 409);
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.get("/tasks/:id/runs", (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    return c.json<TaskRunsResponse>({ runs: listRuns(db, taskId.data) });
  });

  api.get("/tasks/:id/changes", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    const task = taskId.success ? getTask(db, taskId.data) : null;
    const table = task ? getTable(db, task.tableId) : null;
    if (!task || !table) return c.json({ error: "No such task" }, 404);
    return c.json<TaskChanges>(await taskChanges(db, table, task.id));
  });

  api.get("/runs/:id/events", (c) => {
    const runId = id.safeParse(c.req.param("id"));
    if (!runId.success || !getRun(db, runId.data)) return c.json({ error: "No such run" }, 404);
    const from = after.safeParse(c.req.query("after"));
    return c.json<RunEventsResponse>({ events: listRunEvents(db, runId.data, from.success ? from.data : 0) });
  });

  return api;
}
