// Routes: phone notifications through ntfy (A11).
import { Hono } from "hono";
import { z } from "zod";
import { NOTIFY_EVENTS, type NotifySettings } from "../../shared/types.js";
import { cleanServer, saveNotifySettings, withoutTopic } from "../db/notify.js";
import type { Database } from "better-sqlite3";
import type { Notifier } from "../notify/notifier.js";

const body = z.object({
  on: z.boolean().optional(),
  server: z.string().max(300).optional(),
  events: z.partialRecord(z.enum(NOTIFY_EVENTS), z.boolean()).optional(),
  newTopic: z.boolean().optional(),
});

export function notifyApi({ db, notifier }: { db: Database; notifier: Notifier }): Hono {
  const api = new Hono();
  api.get("/notify", (c) => c.json<NotifySettings>(notifier.settings()));

  api.put("/notify", async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, 400);
    const { server, ...rest } = parsed.data;
    let clean: string | undefined;
    if (server !== undefined) {
      const s = cleanServer(server);
      const root = s ? null : withoutTopic(server);
      if (root) return c.json({ error: `Leave out the topic: just ${root}` }, 400);
      if (!s) return c.json({ error: "The server needs a full address, like https://ntfy.sh" }, 400);
      clean = s;
    }
    return c.json<NotifySettings>(saveNotifySettings(db, { ...rest, ...(clean ? { server: clean } : {}) }));
  });

  api.post("/notify/test", async (c) => {
    try {
      return c.json<NotifySettings>(await notifier.test());
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  });
  return api;
}
