import { describe, expect, it } from "vitest";
import type { CheckLoop } from "../chair/check.js";
import { openDb } from "../db/index.js";
import type { Starter } from "../runs/starter.js";
import { createTable } from "../db/tables.js";
import { createTask, updateTask } from "../db/tasks.js";
import { runsApi } from "./runs.js";

describe("the look at GitHub when you come back to the page", () => {
  it("answers at once, however long GitHub takes", async () => {
    const db = openDb(":memory:");
    let looks = 0;
    const slow = { tick: () => (looks++, new Promise<number>(() => undefined)) } as unknown as CheckLoop;
    const answer = Promise.resolve(runsApi(db, {} as Starter, slow).request("/prs/refresh", { method: "POST" }));
    const late = new Promise<string>((resolve) => setTimeout(() => resolve("still waiting"), 500));
    expect(await Promise.race([answer.then((r) => r.status), late])).toBe(202);
    expect(looks).toBe(1);
    db.close();
  });
});

describe("starting a task that waits for another one", () => {
  it("is refused until that one is done", async () => {
    const db = openDb(":memory:");
    const tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
    const make = (title: string, dependsOn: number[]) => createTask(db, { tableId, title, details: "", seat: "claude", acceptance: [], dependsOn, chairFills: true }).id;
    const first = make("first", []);
    const second = make("second", [first]);
    const started: number[] = [];
    const api = runsApi(db, { ready: () => Promise.resolve(), start: (id: number) => (started.push(id), {}) } as unknown as Starter);
    const press = async () => {
      const r = await api.request(`/tasks/${second}/start`, { method: "POST" });
      return { status: r.status, error: ((await r.json()) as { error?: string }).error };
    };
    expect(await press()).toEqual({ status: 409, error: "This task waits for #1. Start it once that one is done, or take that off in the task's details." });
    expect(started).toEqual([]);
    updateTask(db, first, { state: "done" });
    expect((await press()).status).toBe(202);
    expect(started).toEqual([second]);
    db.close();
  });
});
