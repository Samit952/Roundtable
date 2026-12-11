// Routes: start and stop a task's run, list its runs, and read a run's log. The notes feed is in notes.ts.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import {
  SEAT_IDS,
  type HandoffResponse,
  type OpenAppResponse,
  type PasteResultResponse,
  type RunEventsResponse,
  type StartTaskResponse,
  type TaskChecksResponse,
  type TaskInfo,
  type TaskRunsResponse,
} from "../../shared/types.js";
import { getRun, listRunEvents, listRuns } from "../db/runs.js";
import { getTask } from "../db/tasks.js";
import type { CheckLoop } from "../chair/check.js";
import type { HandoffManager } from "../runs/handoffs.js";
import { RunError } from "../runs/manager.js";
import type { Starter } from "../runs/starter.js";

const id = z.coerce.number().int().positive();
const startBody = z.object({ seat: z.enum(SEAT_IDS).optional() }).optional().default({});
const pasteBody = z.object({ text: z.string() });
const feedbackBody = z.object({ text: z.string() });
const after = z.coerce.number().int().min(0).optional().default(0);

export function runsApi(db: Database, runs: Starter, handoffs: HandoffManager, checks?: CheckLoop): Hono {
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
    try {
      return c.json<TaskInfo>(await checks.approve(taskId.data));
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
      return c.json<TaskInfo>(checks.feedback(taskId.data, body.data.text), 202);
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/start", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success) return c.json({ error: "No such task" }, 404);
    const raw: unknown = await c.req.json().catch(() => undefined);
    const body = startBody.safeParse(raw);
    if (!body.success) return c.json({ error: "That isn't a seat Roundtable knows" }, 400);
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

  // Handoff seats (Gemini app, ChatGPT): the prompt to copy, and the answer pasted back.
  api.get("/tasks/:id/handoff", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    try {
      return c.json<HandoffResponse>(await handoffs.handoff(taskId.data));
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/paste-result", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    const body = pasteBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Paste the answer first" }, 400);
    try {
      return c.json<PasteResultResponse>(handoffs.paste(taskId.data, body.data.text));
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  // Antigravity app seat: open the task's folder in the app, and "I'm done".
  api.post("/tasks/:id/open-app", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    try {
      return c.json<OpenAppResponse>(await handoffs.openApp(taskId.data));
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });

  api.post("/tasks/:id/done", async (c) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    try {
      return c.json<PasteResultResponse>(await handoffs.finish(taskId.data));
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

  api.get("/runs/:id/events", (c) => {
    const runId = id.safeParse(c.req.param("id"));
    if (!runId.success || !getRun(db, runId.data)) return c.json({ error: "No such run" }, 404);
    const from = after.safeParse(c.req.query("after"));
    return c.json<RunEventsResponse>({ events: listRunEvents(db, runId.data, from.success ? from.data : 0) });
  });

  return api;
}
