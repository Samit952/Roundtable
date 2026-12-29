import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import type { CheckStatus, SeatId } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import type { RunManager } from "../runs/manager.js";
import { makeStarter } from "../runs/starter.js";
import { SetupWatch } from "../seats/setup.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { Dispatcher } from "./dispatcher.js";

let db: Database;
let bus: EventBus;
let limits: LimitService;
let dispatcher: Dispatcher;
let setup: SetupWatch;
let tableId: number;
/** Every start, as "task id, seat". */
let started: [number, SeatId | null][];

beforeEach(() => {
  db = openDb(":memory:");
  bus = new EventBus();
  started = [];
  setup = new SetupWatch(() => Promise.reject(new Error("no looking in tests")));
  const usage = new UsageService(db, bus, { readAgy: async () => null, codexSessionsDir: null, setup });
  limits = new LimitService(db, bus, usage, { intervalMs: 0 });
  const runs = {
    isActive: () => false,
    start: (id: number) => {
      db.prepare("UPDATE tasks SET state = 'working', queued = 0 WHERE id = ?").run(id);
      started.push([id, getTask(db, id)?.seat ?? null]);
      bus.publish({ type: "tasks", tableId });
    },
  } as unknown as RunManager;
  dispatcher = new Dispatcher(db, makeStarter(runs, undefined, limits), bus, 1, () => usage.snapshot());
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
});
afterEach(() => {
  dispatcher.stop();
  db.close();
});

function queued(seat: SeatId): number {
  const t = createTask(db, { tableId, title: "T", details: "", seat, acceptance: [], dependsOn: [] });
  updateTask(db, t.id, { queued: true });
  return t.id;
}
const on = (...seats: SeatId[]) => updateTable(db, tableId, { seats: (["claude", "agy", "codex"] as const).map((seat) => ({ seat, role: "", enabled: seats.includes(seat) })) });
const settled = () => new Promise((r) => setTimeout(r, 60));
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

describe("the dispatcher", () => {
  it("starts waiting tasks when their AI is turned on", async () => {
    on("claude");
    const id = queued("codex");
    expect(dispatcher.tick(tableId)).toBe(0);
    on("claude", "codex");
    bus.publish({ type: "table", tableId });
    await settled();
    expect(started).toEqual([[id, "codex"]]);
  });

  it("keeps tasks queued while their AI isn't installed or signed in", () => {
    on("claude", "codex");
    const found = (id: SeatId, status: CheckStatus) => setup.note([{ id, label: id, optional: false, status, detail: "" }]);
    found("claude", "signed-out");
    found("codex", "missing");
    const id = queued("claude");
    queued("codex");
    expect(dispatcher.tick(tableId)).toBe(0);
    expect(getTask(db, id)).toMatchObject({ state: "todo", queued: true });
    found("claude", "ok");
    expect(dispatcher.tickAll()).toBe(1);
    expect(started).toEqual([[id, "claude"]]);
  });

  it("starts tasks that move to another AI one at a time", async () => {
    on("claude", "codex");
    updateTable(db, tableId, { limitFallback: "move" });
    limits.setOut("codex", inHours(3));
    const own = queued("claude");
    const moved = [queued("codex"), queued("codex")];
    dispatcher.tick(tableId);
    await settled();
    expect(started).toEqual([[own, "claude"]]);
    for (const id of moved) expect(getTask(db, id)).toMatchObject({ seat: "claude", state: "todo", queued: true });
    updateTask(db, own, { state: "done" });
    bus.publish({ type: "tasks", tableId });
    await settled();
    expect(started).toEqual([[own, "claude"], [moved[0], "claude"]]);
  });

  it("counts an AI as taken once a moved task started on it", async () => {
    on("claude", "codex");
    updateTable(db, tableId, { limitFallback: "move" });
    limits.setOut("codex", inHours(3));
    const moved = queued("codex");
    queued("claude");
    dispatcher.tick(tableId);
    await settled();
    expect(started).toEqual([[moved, "claude"]]);
  });
});
