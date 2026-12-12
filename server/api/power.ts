// Routes: sleep and wake (A13).
import { Hono } from "hono";
import { z } from "zod";
import type { PowerSettings } from "../../shared/types.js";
import type { KeepAwake } from "../system/keep-awake.js";

const body = z.object({ keepAwake: z.boolean() });

export function powerApi(keepAwake: KeepAwake): Hono {
  const api = new Hono();
  api.get("/power", (c) => c.json<PowerSettings>(keepAwake.status()));
  api.put("/power", async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, 400);
    return c.json<PowerSettings>(keepAwake.setEnabled(parsed.data.keepAwake));
  });
  return api;
}
