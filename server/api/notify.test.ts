import { afterAll, describe, expect, it } from "vitest";
import type { NotifySettings } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { EventBus } from "../events.js";
import { Notifier } from "../notify/notifier.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";

const token = generateToken();
const db = openDb(":memory:");
const bus = new EventBus();
const posted: string[] = [];
let ok = true;
const notifier = new Notifier({
  db,
  bus,
  fetch: async (url) => {
    posted.push(url);
    return new Response(ok ? "{}" : "nope", { status: ok ? 200 : 500 });
  },
});
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, bus, notifier });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

afterAll(() => db.close());

describe("notify routes", () => {
  it("turn pushes on, change events and the server, and make a new topic", async () => {
    const first = await call<NotifySettings>("GET", "/notify");
    expect(first.json.on).toBe(false);
    const saved = await call<NotifySettings>("PUT", "/notify", { on: true, server: "https://push.example.com/", events: { plan_done: false } });
    expect(saved.json).toMatchObject({ on: true, server: "https://push.example.com", topic: first.json.topic });
    expect(saved.json.events.plan_done).toBe(false);
    expect(saved.json.events.pr_ready).toBe(true);
    const fresh = await call<NotifySettings>("PUT", "/notify", { newTopic: true });
    expect(fresh.json.topic).not.toBe(first.json.topic);
  });

  it("refuse a server that isn't a full address", async () => {
    const bad = await call<{ error: string }>("PUT", "/notify", { server: "ntfy.sh" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/full address/);
    const link = await call<{ error: string }>("PUT", "/notify", { server: "https://push.example.com/roundtable-abc" });
    expect(link).toMatchObject({ status: 400, json: { error: "Leave out the topic: just https://push.example.com" } });
  });

  it("send a test, and say why it failed", async () => {
    const good = await call<NotifySettings>("POST", "/notify/test");
    expect(good.status).toBe(200);
    expect(posted).toEqual(["https://push.example.com"]);
    ok = false;
    const bad = await call<{ error: string }>("POST", "/notify/test");
    expect(bad.status).toBe(502);
    expect(bad.json.error).toBe("https://push.example.com answered 500: nope");
  });
});
