// Routes: start and stop a task's run, list its runs, read a run's log, and the shared notes feed.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import { STARTABLE_SEATS, type NotesResponse, type RunEventsResponse, type StartTaskResponse, type TaskRunsResponse } from "../../shared/types.js";
import { getRun, listNotes, listRunEvents, listRuns } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask } from "../db/tasks.js";
import { RunError, type RunManager } from "../runs/manager.js";

const id = z.coerce.number().int().positive();
const startBody = z.object({ seat: z.enum(STARTABLE_SEATS).optional() }).optional().default({});
const after = z.coerce.number().int().min(0).optional().default(0);

export function runsApi(db: Database, runs: RunManager): Hono {
  const api = new Hono();

  api.post("/tasks/:id/start", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success) return c.json({ error: "No such task" }, 404);
    const raw: unknown = await c.req.json().catch(() => undefined);
    const body = startBody.safeParse(raw);
    if (!body.success) return c.json({ error: "Roundtable can only start Claude Code tasks by itself for now" }, 400);
    try {
      return c.json<StartTaskResponse>(runs.start(taskId.data, body.data.seat), 202);
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/stop", (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    if (!runs.stop(taskId.data)) return c.json({ error: "Nothing is running for this task" }, 409);
    return c.json({ ok: true });
  });

  api.get("/tasks/:id/runs", (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    return c.json<TaskRunsResponse>({ runs: listRuns(db, taskId.data) });
  });

  api.get("/runs/:id/events", (c) => {
    const runId = id.safeParse(c.req.param("id"));
    if (!runId.success || !getRun(db, runId.data)) return c.json({ error: "No such run" }, 404);
    const from = after.safeParse(c.req.query("after"));
    return c.json<RunEventsResponse>({ events: listRunEvents(db, runId.data, from.success ? from.data : 0) });
  });

  // The shared notes feed (A9), newest first.
  api.get("/notes", (c) => {
    const tableId = id.safeParse(c.req.query("tableId"));
    if (!tableId.success) return c.json({ error: "Say which table: ?tableId=" }, 400);
    if (!getTable(db, tableId.data)) return c.json({ error: "No such table" }, 404);
    return c.json<NotesResponse>({ notes: listNotes(db, tableId.data) });
  });

  return api;
}
