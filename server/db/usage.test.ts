import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { createTable } from "./tables.js";
import { createTask } from "./tasks.js";
import { runsToday } from "./usage.js";

describe("runs today", () => {
  it("counts runs since local midnight per seat", () => {
    const db = openDb(":memory:");
    const table = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table;
    const task = createTask(db, { tableId: table.id, title: "T", details: "", seat: "agy", acceptance: [], dependsOn: [] });
    const now = new Date(2026, 11, 9, 15, 0, 0);
    const at = (h: number, day = 9) => new Date(2026, 11, day, h, 0, 0).toISOString();
    const insert = db.prepare("INSERT INTO runs (task_id, seat, started_at) VALUES (?, ?, ?)");
    insert.run(task.id, "agy", at(1));
    insert.run(task.id, "agy", at(14));
    insert.run(task.id, "agy", at(23, 8)); // yesterday
    insert.run(task.id, "claude", at(9));
    const counts = runsToday(db, now);
    expect(counts.agy).toBe(2);
    expect(counts.claude).toBe(1);
    expect(counts["gemini-app"]).toBe(0);
    db.close();
  });
});
