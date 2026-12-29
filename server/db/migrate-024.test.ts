// Migration 024 on a database from before: tasks with a branch keep the base branch they had.
import BetterSqlite3 from "better-sqlite3";
import { expect, it } from "vitest";
import { migrationsDir } from "../paths.js";
import { loadMigrations, migrate } from "./migrate.js";
import { tableFor } from "./tables.js";
import { getTask } from "./tasks.js";

it("migration 024 keeps the base branch of every task that has a branch", () => {
  const db = new BetterSqlite3(":memory:");
  db.pragma("foreign_keys = ON");
  const all = loadMigrations(migrationsDir);
  migrate(db, all.filter((m) => m.version < 24));
  db.prepare("INSERT INTO tables (id, name, path, base_branch) VALUES (1, 'Site', 'C:/site', 'develop')").run();
  db.prepare("INSERT INTO tasks (id, table_id, title, seat, state, branch) VALUES (1, 1, 'x', 'claude', 'needs_you', 'rt/1-x'), (2, 1, 'y', 'claude', 'todo', NULL)").run();
  migrate(db, all);
  db.prepare("UPDATE tables SET base_branch = 'main'").run();
  const base = (id: number) => tableFor(db, getTask(db, id)!)?.baseBranch;
  expect([base(1), base(2)]).toEqual(["develop", "main"]);
});
