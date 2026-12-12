import { afterAll, describe, expect, it } from "vitest";
import type { PowerSettings } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import { KeepAwake } from "../system/keep-awake.js";

const token = generateToken();
const db = openDb(":memory:");
const bus = new EventBus();
const keepAwake = new KeepAwake(db, bus, { helper: null });
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, bus, keepAwake });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

afterAll(() => db.close());

describe("power routes", () => {
  it("read and change the keep-awake setting", async () => {
    const first = await app.request("/api/power", { headers });
    expect(await first.json()).toEqual<PowerSettings>({ keepAwake: true, active: false, supported: false });
    const off = await app.request("/api/power", { method: "PUT", headers, body: JSON.stringify({ keepAwake: false }) });
    expect(((await off.json()) as PowerSettings).keepAwake).toBe(false);
    const bad = await app.request("/api/power", { method: "PUT", headers, body: JSON.stringify({ keepAwake: "yes" }) });
    expect(bad.status).toBe(400);
  });
});
