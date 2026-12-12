import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AlertsResponse, SeatOut, TableInfo, TaskInfo, UsageBridgeInfo, UsageResponse, UsageSettings } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import { ClaudeBridge } from "../usage/claude-bridge.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";

const token = generateToken();
const db = openDb(":memory:");
const bus = new EventBus();
const usage = new UsageService(db, bus, { readAgy: async () => null });
const limits = new LimitService(db, bus, usage, { intervalMs: 0 });
const dir = mkdtempSync(path.join(tmpdir(), "rt-usage-api-"));
const bridge = new ClaudeBridge({ dataDir: dir, settingsPath: path.join(dir, "claude", "settings.json") });
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, bus, usage, limits, bridge });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

let tableId = 0;
beforeAll(() => {
  tableId = createTable(db, { root: "C:\\Code\\Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
});
afterAll(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

describe("usage settings", () => {
  it("reads the defaults and saves new levels and stop threshold", async () => {
    const got = await call<UsageSettings>("GET", "/usage/settings");
    expect(got.json).toEqual({ stopAt: 90, alertLevels: { claude: [75, 90], agy: [75, 90], codex: [75, 90] } });
    const saved = await call<UsageSettings>("PUT", "/usage/settings", { stopAt: 85, alertLevels: { agy: [90, 50, 50] } });
    expect(saved.json).toMatchObject({ stopAt: 85, alertLevels: { agy: [50, 90], claude: [75, 90] } });
    expect((await call<UsageResponse>("GET", "/usage")).json).toMatchObject({ stopAt: 85, alertLevels: { agy: [50, 90] } });
    expect((await call<{ error: string }>("PUT", "/usage/settings", { stopAt: 120 })).status).toBe(400);
    expect((await call<{ error: string }>("PUT", "/usage/settings", { alertLevels: { claude: [0] } })).status).toBe(400);
    await call("PUT", "/usage/settings", { stopAt: 90, alertLevels: { agy: [75, 90] } });
  });

  it("saves the table's limit rule", async () => {
    const r = await call<TableInfo>("PATCH", `/tables/${tableId}`, { limitFallback: "wait" });
    expect(r.json.limitFallback).toBe("wait");
    expect((await call("PATCH", `/tables/${tableId}`, { limitFallback: "later" })).status).toBe(400);
    await call("PATCH", `/tables/${tableId}`, { limitFallback: "ask" });
  });
});

describe("I hit the limit", () => {
  it("marks a seat out, holds its tasks on Start, and It's back lets them go", async () => {
    const out = await call<{ out: SeatOut | null }>("POST", "/seats/codex/limit", { until: inHours(1) });
    expect(out.json.out).toMatchObject({ manual: true, reason: "You said it hit its limit" });
    expect((await call<UsageResponse>("GET", "/usage")).json.out.codex).not.toBeNull();
    expect((await call<AlertsResponse>("GET", "/alerts")).json.alerts.map((a) => a.seat)).toEqual(["codex"]);

    const t = createTask(db, { tableId, title: "Tidy", details: "", seat: "codex", acceptance: [], dependsOn: [] });
    const start = await call<{ error: string }>("POST", `/tasks/${t.id}/start`, {});
    expect(start.status).toBe(409);
    expect(start.json.error).toMatch(/Codex CLI is out of usage until .*Waiting for limit/);
    expect(getTask(db, t.id)?.state).toBe("waiting_for_limit");

    const back = await call<{ out: SeatOut | null }>("POST", "/seats/codex/limit", { until: null });
    expect(back.json.out).toBeNull();
    expect(getTask(db, t.id)).toMatchObject({ state: "todo", queued: true });
    expect((await call<AlertsResponse>("GET", "/alerts")).json.alerts).toEqual([]);
  });

  it("refuses times in the past or more than a week ahead", async () => {
    expect((await call("POST", "/seats/agy/limit", { until: inHours(-1) })).status).toBe(400);
    expect((await call("POST", "/seats/agy/limit", { until: inHours(24 * 9) })).status).toBe(400);
    expect((await call("POST", "/seats/nobody/limit", { until: null })).status).toBe(404);
  });
});

describe("the limit card's Move and Wait", () => {
  it("moves a waiting task, and Wait keeps it on its seat", async () => {
    await call("POST", "/seats/claude/limit", { until: inHours(2) });
    const t = createTask(db, { tableId, title: "Header", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    await call("POST", `/tasks/${t.id}/start`, {});
    const waited = await call<TaskInfo>("POST", `/tasks/${t.id}/wait`);
    expect(waited.json).toMatchObject({ state: "waiting_for_limit", limitFallback: "wait" });
    expect((await call<{ error: string }>("POST", `/tasks/${t.id}/move-seat`, { seat: "claude" })).status).toBe(400);
    const moved = await call<TaskInfo>("POST", `/tasks/${t.id}/move-seat`, { seat: "agy" });
    expect(moved.json).toMatchObject({ seat: "agy", state: "todo", queued: true });
    expect((await call("POST", `/tasks/${t.id}/wait`)).status).toBe(400);
    await call("POST", "/seats/claude/limit", { until: null });
  });

  it("Back to To do stops it from starting by itself", async () => {
    await call("POST", "/seats/claude/limit", { until: inHours(2) });
    const t = createTask(db, { tableId, title: "Footer", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    await call("POST", `/tasks/${t.id}/start`, {});
    const back = await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { state: "todo" });
    expect(back.json).toMatchObject({ state: "todo", queued: false });
    await call("POST", "/seats/claude/limit", { until: null });
  });
});

describe("the usage bridge routes", () => {
  it("turn the bridge on and off", async () => {
    expect((await call<UsageBridgeInfo>("GET", "/usage/bridge")).json.installed).toBe(false);
    expect((await call<UsageBridgeInfo>("POST", "/usage/bridge")).json.installed).toBe(true);
    expect((await call<UsageBridgeInfo>("DELETE", "/usage/bridge")).json.installed).toBe(false);
  });
});
