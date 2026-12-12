import { Hono } from "hono";
import type { UsageResponse } from "../../shared/types.js";
import type { UsageService } from "../usage/service.js";

export function usageApi(usage: UsageService): Hono {
  const api = new Hono();
  api.get("/usage", (c) => c.json<UsageResponse>(usage.snapshot()));
  return api;
}
