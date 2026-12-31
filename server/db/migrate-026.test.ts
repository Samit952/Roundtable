// Migration 026 on a database from before: which Done tasks count as merged.
import BetterSqlite3 from "better-sqlite3";
import { expect, it } from "vitest";
import { migrationsDir } from "../paths.js";
import { loadMigrations, migrate } from "./migrate.js";
import { getTask } from "./tasks.js";

it("migration 026 calls a Done task merged only when its log says so", () => {
  const db = new BetterSqlite3(":memory:");
  db.pragma("foreign_keys = ON");
  const all = loadMigrations(migrationsDir);
  migrate(db, all.filter((m) => m.version < 26));
  db.prepare("INSERT INTO tables (id, name, path) VALUES (1, 'Site', 'C:/site')").run();
  const task = db.prepare("INSERT INTO tasks (id, table_id, title, seat, state, pr_url) VALUES (?, 1, 'x', 'claude', ?, ?)");
  const pr = "https://github.com/me/demo/pull/5";
  task.run(1, "done", pr);
  task.run(2, "done", pr);
  task.run(3, "review", pr);
  task.run(4, "done", null);
  for (const id of [1, 2, 3, 4]) db.prepare("INSERT INTO runs (id, task_id, seat, status) VALUES (?, ?, 'claude', 'finished')").run(id, id);
  db.prepare("INSERT INTO run_events (run_id, kind, data) VALUES (1, 'status', ?)").run(JSON.stringify({ kind: "status", text: "The pull request was merged on GitHub. Done." }));

  migrate(db, all);
  expect([1, 2, 3, 4].map((id) => getTask(db, id)?.prState)).toEqual(["merged", null, null, null]);
  expect(getTask(db, 2)).toMatchObject({ state: "done", prUrl: pr });
  db.close();
});
