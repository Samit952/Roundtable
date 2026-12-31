// Models, effort and routing over the API (A8 "routing"): the table and task
// settings, the model catalog, the stats and the export.
import { describe, expect, it, vi } from "vitest";
import type { ModelsResponse, RoutingStatsResponse, TableInfo, TaskInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { recordOutcome } from "../db/outcomes.js";
import { createRun, endRun } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";

const token = generateToken();
const db = openDb(":memory:");
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, bus: new EventBus() });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

const tableId = createTable(db, { root: "C:/repos/routing", githubRepo: null, baseBranch: "main" }, "Routing").table.id;

describe("table settings", () => {
  it("starts with Balanced routing and every seat on Auto", async () => {
    const { json } = await call<TableInfo>("GET", `/tables/${tableId}`);
    expect(json.routingMode).toBe("balanced");
    for (const s of json.seats) expect(s).toMatchObject({ model: "auto", effort: "auto" });
  });

  it("saves a seat's model and effort without touching its role", async () => {
    const before = (await call<TableInfo>("GET", `/tables/${tableId}`)).json.seats.find((s) => s.seat === "codex");
    const r = await call<TableInfo>("PATCH", `/tables/${tableId}`, { seats: [{ seat: "codex", role: before?.role, enabled: before?.enabled, model: "gpt-6.2-sol", effort: "high" }], routingMode: "save" });
    expect(r.status).toBe(200);
    expect(r.json.routingMode).toBe("save");
    expect(r.json.seats.find((s) => s.seat === "codex")).toMatchObject({ model: "gpt-6.2-sol", effort: "high", role: before?.role, enabled: before?.enabled });
  });

  it("switches the Chair to Codex with Codex's own models", async () => {
    const r = await call<TableInfo>("PATCH", `/tables/${tableId}`, { chairSeat: "codex" });
    expect(r.json).toMatchObject({ chairSeat: "codex", planModel: "gpt-6.1-terra", checkModel: "gpt-6.2-sol" });
    const back = await call<TableInfo>("PATCH", `/tables/${tableId}`, { chairSeat: "claude", planEffort: "low", checkEffort: "high" });
    expect(back.json).toMatchObject({ chairSeat: "claude", planModel: "haiku", checkModel: "sonnet", planEffort: "low", checkEffort: "high" });
  });

  it("refuses a model name that could be read as a flag, and an unknown effort or mode", async () => {
    expect((await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "claude", role: "", enabled: true, model: "--dangerously-skip-permissions" }] })).status).toBe(400);
    expect((await call("PATCH", `/tables/${tableId}`, { planModel: "-p" })).status).toBe(400);
    expect((await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "claude", role: "", enabled: true, effort: "turbo" }] })).status).toBe(400);
    expect((await call("PATCH", `/tables/${tableId}`, { routingMode: "cheap" })).status).toBe(400);
  });
});

describe("task pins", () => {
  it("pins a model and effort, and drops the model when the task moves to another seat", async () => {
    const task = createTask(db, { tableId, title: "Fix the header", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    const pinned = await call<TaskInfo>("PATCH", `/tasks/${task.id}`, { model: "opus", effort: "high", kind: "bugfix", difficulty: "hard" });
    expect(pinned.json).toMatchObject({ model: "opus", effort: "high", kind: "bugfix", difficulty: "hard" });
    const moved = await call<TaskInfo>("PATCH", `/tasks/${task.id}`, { seat: "codex" });
    expect(moved.json).toMatchObject({ seat: "codex", model: null });
    expect((await call("PATCH", `/tasks/${task.id}`, { model: "a b" })).status).toBe(400);
  });
});

describe("what the router learned", () => {
  it("lists the model catalog with its sources", async () => {
    const { json } = await call<ModelsResponse>("GET", "/models");
    expect(json.seats.claude.models.map((m) => m.id)).toEqual(["haiku", "sonnet", "opus", "fable"]);
    expect(json.sources.codex).toMatch(/^https:\/\//);
  });

  it("shows stats and exports JSON Lines, with or without the task's words", async () => {
    const task = createTask(db, { tableId, title: "Write the release notes", details: "Secret plan", seat: "agy", acceptance: [], dependsOn: [] });
    const run = createRun(db, { taskId: task.id, seat: "agy", round: 1, model: "gemini-4-hydrogen", effort: "low" });
    endRun(db, run.id, { status: "finished", exitCode: 0 });
    recordOutcome(db, run.id, "pass");

    const stats = await call<RoutingStatsResponse>("GET", "/routing/stats");
    expect(stats.json.total).toBe(1);
    expect(stats.json.stats[0]).toMatchObject({ seat: "agy", model: "gemini-4-hydrogen", runs: 1, passed: 1 });

    const res = await app.request("/api/outcomes/export", { headers });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="roundtable-outcomes-\d{4}-\d{2}-\d{2}\.jsonl"/);
    const line = JSON.parse((await res.text()).trim()) as Record<string, unknown>;
    expect(line).toMatchObject({ seat: "agy", result: "pass", passed: true, details: "Secret plan" });

    const bare = await app.request("/api/outcomes/export?text=0", { headers });
    expect(await bare.text()).not.toContain("Secret plan");
  });

  it("names the export after the day on your own clock", async () => {
    vi.stubEnv("TZ", "America/New_York");
    vi.useFakeTimers({ now: new Date("2026-12-29T01:43:00Z"), toFake: ["Date"] });
    try {
      const res = await app.request("/api/outcomes/export", { headers });
      expect(res.headers.get("content-disposition")).toContain("roundtable-outcomes-2026-12-28.jsonl");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("needs the token like every other route", async () => {
    const res = await app.request("/api/outcomes/export", { headers: { host: "127.0.0.1:4545" } });
    expect(res.status).toBe(401);
  });
});
