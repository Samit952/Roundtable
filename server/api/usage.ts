// Routes: the usage meters (A10), their settings and alerts, "I hit the limit",
// the limit card's Move and Wait, and the opt-in Claude Code usage bridge.
import { Hono } from "hono";
import { z } from "zod";
import {
  SEAT_IDS,
  type AlertsResponse,
  type SeatId,
  type SeatOut,
  type TaskInfo,
  type UsageBridgeInfo,
  type UsageResponse,
  type UsageSettings,
} from "../../shared/types.js";
import { getTask } from "../db/tasks.js";
import type { Database } from "better-sqlite3";
import { RunError } from "../runs/manager.js";
import { BridgeError, type ClaudeBridge } from "../usage/claude-bridge.js";
import type { LimitService } from "../usage/limits.js";
import type { UsageService } from "../usage/service.js";

const id = z.coerce.number().int().positive();
const seat = z.enum(SEAT_IDS);
const levels = z.array(z.number().int("Use whole numbers").min(1, "Levels go from 1 to 100").max(100, "Levels go from 1 to 100")).max(6, "Six levels at most");
const settingsBody = z.object({
  stopAt: z.number().int().min(1, "Between 1 and 100").max(100, "Between 1 and 100").optional(),
  alertLevels: z.object({ claude: levels.optional(), agy: levels.optional(), codex: levels.optional() }).optional(),
});
const limitBody = z.object({ until: z.string().datetime({ offset: true }).nullable() });
const moveBody = z.object({ seat });

/** A return time a seat can be out until: in the future, at most 8 days ahead. */
const MAX_OUT_MS = 8 * 24 * 3_600_000;

export type UsageApiDeps = { db: Database; usage: UsageService; limits: LimitService; bridge: ClaudeBridge | null };

function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Invalid request";
}

export function usageApi({ db, usage, limits, bridge }: UsageApiDeps): Hono {
  const api = new Hono();
  api.get("/usage", (c) => c.json<UsageResponse>(usage.snapshot()));

  api.get("/usage/settings", (c) => c.json<UsageSettings>(limits.settings()));
  api.put("/usage/settings", async (c) => {
    const body = settingsBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    return c.json<UsageSettings>(limits.saveSettings(body.data));
  });

  api.get("/alerts", (c) => c.json<AlertsResponse>({ alerts: limits.alerts() }));
  api.post("/alerts/:id/dismiss", (c) => {
    const alertId = id.safeParse(c.req.param("id"));
    if (!alertId.success || !limits.dismiss(alertId.data)) return c.json({ error: "No such alert" }, 404);
    return c.json({ ok: true });
  });

  // "I hit the limit" (with when it comes back), or { until: null } for "It's back".
  api.post("/seats/:seat/limit", async (c) => {
    const s = seat.safeParse(c.req.param("seat"));
    if (!s.success) return c.json({ error: "No such seat" }, 404);
    const body = limitBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Pick when the seat comes back" }, 400);
    const until = body.data.until;
    if (until !== null) {
      const ms = new Date(until).getTime() - Date.now();
      if (ms <= 0) return c.json({ error: "Pick a time in the future" }, 400);
      if (ms > MAX_OUT_MS) return c.json({ error: "Pick a time within the next week" }, 400);
    }
    const out = limits.setOut(s.data as SeatId, until ? new Date(until).toISOString() : null);
    return c.json<{ out: SeatOut | null }>({ out });
  });

  const taskAction = (fn: (taskId: number, body: unknown) => void) => async (c: import("hono").Context) => {
    const taskId = id.safeParse(c.req.param("id"));
    if (!taskId.success || !getTask(db, taskId.data)) return c.json({ error: "No such task" }, 404);
    try {
      fn(taskId.data, await c.req.json().catch(() => null));
    } catch (err) {
      if (err instanceof RunError) return c.json({ error: err.message }, err.status);
      throw err;
    }
    return c.json<TaskInfo>(getTask(db, taskId.data) as TaskInfo);
  };

  // The limit card: hand a waiting task to another seat, or let it wait for its own.
  api.post(
    "/tasks/:id/move-seat",
    taskAction((taskId, raw) => {
      const body = moveBody.safeParse(raw);
      if (!body.success) throw new RunError("Pick a seat", 400);
      limits.moveTask(taskId, body.data.seat);
    }),
  );
  api.post(
    "/tasks/:id/wait",
    taskAction((taskId) => limits.chooseWait(taskId)),
  );

  // The opt-in Claude Code usage bridge: status, turn on, turn off.
  api.get("/usage/bridge", (c) => (bridge ? c.json<UsageBridgeInfo>(bridge.status()) : c.json({ error: "The usage bridge isn't available here" }, 404)));
  api.post("/usage/bridge", (c) => {
    if (!bridge) return c.json({ error: "The usage bridge isn't available here" }, 404);
    try {
      return c.json<UsageBridgeInfo>(bridge.install());
    } catch (err) {
      if (err instanceof BridgeError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });
  api.delete("/usage/bridge", (c) => {
    if (!bridge) return c.json({ error: "The usage bridge isn't available here" }, 404);
    try {
      return c.json<UsageBridgeInfo>(bridge.uninstall());
    } catch (err) {
      if (err instanceof BridgeError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });
  return api;
}
