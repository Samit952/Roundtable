// Routes: the chat bar and the Chair's plans (Step 5, A8).
// ChairError becomes a 400/404/409 answer in app.ts's error handler.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import type { ApprovePlanResponse, ChatReply, ChatResponse, PlanInfo } from "../../shared/types.js";
import type { Chair } from "../chair/chair.js";
import { getPlan, latestMessages, plansFor } from "../db/plans.js";
import { getTable } from "../db/tables.js";

const id = z.coerce.number().int().positive();
const chatBody = z.object({ tableId: id, text: z.string().max(20_000, "That message is too long") });
const fillBody = z.object({ tableId: id, taskIds: z.array(z.number().int().positive()).max(50).optional() });
// The draft's shape is checked by the Chair's own schemas, with this table's seats.
const approveBody = z.object({ draft: z.unknown().optional() }).optional().default({});

function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Invalid request";
}

export function chatApi(db: Database, chair: Chair): Hono {
  const api = new Hono();

  api.get("/chat", (c) => {
    const tableId = id.safeParse(c.req.query("tableId"));
    if (!tableId.success) return c.json({ error: "Say which table: ?tableId=" }, 400);
    if (!getTable(db, tableId.data)) return c.json({ error: "No such table" }, 404);
    const messages = latestMessages(db, tableId.data);
    const mentioned = messages.map((m) => m.planId).filter((p): p is number => p !== null);
    return c.json<ChatResponse>({ messages, plans: plansFor(db, tableId.data, mentioned) });
  });

  // A goal for the Chair (answers at once; the plan arrives over the event stream) or "@seat ...".
  api.post("/chat", async (c) => {
    const body = chatBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const out = chair.ask(body.data.tableId, body.data.text);
    return c.json<ChatReply>(out, out.plan ? 202 : 201);
  });

  api.get("/plans/:id", (c) => {
    const planId = id.safeParse(c.req.param("id"));
    const plan = planId.success ? getPlan(db, planId.data) : null;
    return plan ? c.json<PlanInfo>(plan) : c.json({ error: "No such plan" }, 404);
  });

  api.post("/plans/fill", async (c) => {
    const body = fillBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    return c.json(chair.fill(body.data.tableId, body.data.taskIds), 202);
  });

  api.post("/plans/:id/approve", async (c) => {
    const planId = id.safeParse(c.req.param("id"));
    if (!planId.success) return c.json({ error: "No such plan" }, 404);
    const raw: unknown = await c.req.json().catch(() => undefined);
    const body = approveBody.safeParse(raw);
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    return c.json<ApprovePlanResponse>(chair.approve(planId.data, body.data.draft));
  });

  api.post("/plans/:id/cancel", (c) => {
    const planId = id.safeParse(c.req.param("id"));
    if (!planId.success) return c.json({ error: "No such plan" }, 404);
    return c.json<PlanInfo>(chair.cancel(planId.data));
  });

  return api;
}
