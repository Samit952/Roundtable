// Migration 016 on a database from before: only what a seat never read counts as untold.
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrationsDir } from "../paths.js";
import { noteRows } from "./checks.js";
import { loadMigrations, migrate } from "./migrate.js";

describe("migration 016: which notes a seat has had", () => {
  it("keeps every check, and leaves the newest one to tell unless a later run finished", () => {
    const db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    const all = loadMigrations(migrationsDir);
    migrate(db, all.filter((m) => m.version < 16));
    db.prepare("INSERT INTO tables (id, name, path) VALUES (1, 'Site', 'C:/site')").run();
    const task = db.prepare("INSERT INTO tasks (id, table_id, title, seat, state) VALUES (?, 1, 'x', 'claude', 'needs_you')");
    const run = db.prepare("INSERT INTO runs (id, task_id, seat, status) VALUES (?, ?, 'claude', ?)");
    const check = db.prepare("INSERT INTO checks (id, task_id, run_id, round, checker, source, pass, feedback) VALUES (?, ?, ?, 1, 'chair', 'check', 0, 'fix it')");
    // Task 1: two failed rounds, the second never sent.
    task.run(1);
    run.run(1, 1, "finished");
    check.run(1, 1, 1);
    run.run(2, 1, "finished");
    check.run(2, 1, 2);
    // Task 2: the run that got the note was cut off. Task 3: it finished.
    task.run(2);
    run.run(3, 2, "finished");
    check.run(3, 2, 3);
    run.run(4, 2, "interrupted");
    task.run(3);
    run.run(5, 3, "finished");
    check.run(4, 3, 5);
    run.run(6, 3, "finished");

    migrate(db, all);
    const told = [1, 2, 3].flatMap((id) => noteRows(db, id)).map((n) => [n.id, n.told, n.outdated, n.feedback]);
    expect(told).toEqual([
      [1, true, false, "fix it"],
      [2, false, false, "fix it"],
      [3, false, false, "fix it"],
      [4, true, false, "fix it"],
    ]);
    db.close();
  });
});
