// Routes: what the router has learned (A8 "learning from outcomes").
// GET /routing/stats: pass rates per seat, model, effort and kind of task.
// GET /outcomes/export: every judged run as JSON Lines, to keep or to train a
// small routing model on later (docs/ROUTING-DATA.md). Local only, behind the
// same token as every other route; nothing leaves the computer by itself.
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { SEAT_MODELS, SOURCES } from "../../shared/models.js";
import type { ModelsResponse, RoutingStatsResponse } from "../../shared/types.js";
import { exportOutcomes, routingStats } from "../db/outcomes.js";

export function routingApi(db: Database): Hono {
  const api = new Hono();

  api.get("/routing/stats", (c) => c.json<RoutingStatsResponse>(routingStats(db)));

  // ?text=0 leaves out task titles and details (only numbers and labels).
  api.get("/outcomes/export", (c) => {
    const withText = c.req.query("text") !== "0";
    const body = exportOutcomes(db, { withText });
    // The day on your own clock.
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    return c.body(body ? `${body}\n` : "", 200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="roundtable-outcomes-${day}.jsonl"`,
      "Cache-Control": "no-store",
    });
  });

  // The model catalog the pickers show, with where each name came from.
  api.get("/models", (c) => c.json<ModelsResponse>({ seats: SEAT_MODELS, sources: SOURCES }));

  return api;
}
