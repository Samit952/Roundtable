import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import type { UsageResponse } from "../../shared/types.js";
import { runsToday } from "../db/usage.js";

export function usageApi(db: Database): Hono {
  const api = new Hono();
  api.get("/usage", (c) => c.json<UsageResponse>({ runsToday: runsToday(db) }));
  return api;
}
