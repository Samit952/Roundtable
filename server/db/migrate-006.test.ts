// Migration 006 rebuilds `seats` and `tasks` (new seat list) with foreign keys off.
// This runs migrations 1 to 5, fills them like a real database from before, then 006.
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrationsDir } from "../paths.js";
import { loadMigrations, migrate } from "./migrate.js";

describe("migration 006: Codex in, the handoff seats out", () => {
  it("keeps every task, run, check and note, retires the old seats and adds Codex", () => {
    const db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
    const all = loadMigrations(migrationsDir);
    migrate(db, all.filter((m) => m.version <= 5));

    db.prepare("INSERT INTO tables (id, name, path) VALUES (1, 'Site', 'C:/site')").run();
    const seat = db.prepare("INSERT INTO seats (table_id, seat, role, enabled) VALUES (1, ?, ?, ?)");
    seat.run("claude", "Website and app code", 1);
    seat.run("agy", "Videos, media scripts, Gemini-model work", 1);
    seat.run("agy-app", "x", 1);
    seat.run("gemini-app", "x", 1);
    seat.run("chatgpt", "x", 0);
    const task = db.prepare("INSERT INTO tasks (id, table_id, title, seat, state, queued, pr_url) VALUES (?, 1, ?, ?, ?, ?, ?)");
    task.run(1, "Code", "claude", "review", 0, "https://github.com/me/site/pull/1");
    task.run(2, "Research", "gemini-app", "working", 0, null);
    task.run(3, "Captions", "chatgpt", "todo", 1, null);
    db.prepare("INSERT INTO task_deps (task_id, depends_on) VALUES (3, 1)").run();
    db.prepare("INSERT INTO runs (id, task_id, seat, status) VALUES (1, 1, 'claude', 'finished')").run();
    db.prepare("INSERT INTO runs (id, task_id, seat, status) VALUES (2, 2, 'gemini-app', 'running')").run();
    db.prepare("INSERT INTO run_events (run_id, kind, data) VALUES (1, 'status', '{}')").run();
    db.prepare("INSERT INTO checks (task_id, run_id, round, checker, pass) VALUES (1, 1, 1, 'chair', 1)").run();
    db.prepare("INSERT INTO notes (table_id, task_id, seat, text) VALUES (1, 2, 'gemini-app', 'Found three sources')").run();

    expect(migrate(db, all.filter((m) => m.version <= 6))).toEqual([6]);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);

    const seats = db.prepare("SELECT seat, role, enabled FROM seats ORDER BY seat").all();
    expect(seats).toEqual([
      { seat: "agy", role: "Videos, media scripts, research, ideas and captions", enabled: 1 },
      { seat: "claude", role: "Website and app code", enabled: 1 },
      { seat: "codex", role: "Second coder: fixes, tests, small features", enabled: 1 },
    ]);
    const tasks = db.prepare("SELECT id, seat, state, queued, pr_url FROM tasks ORDER BY id").all();
    expect(tasks).toEqual([
      { id: 1, seat: "claude", state: "review", queued: 0, pr_url: "https://github.com/me/site/pull/1" },
      { id: 2, seat: null, state: "failed", queued: 0, pr_url: null },
      { id: 3, seat: null, state: "todo", queued: 0, pr_url: null },
    ]);
    // Nothing that pointed at a task was lost when the table was rebuilt.
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_deps").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM runs").get()).toEqual({ n: 2 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM run_events").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM checks").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT seat, task_id FROM notes").get()).toEqual({ seat: "gemini-app", task_id: 2 });
    expect(db.prepare("SELECT status, error FROM runs WHERE id = 2").get()).toMatchObject({ status: "stopped", error: expect.stringContaining("removed") });
    expect(db.prepare("SELECT auto_merge FROM tables").get()).toEqual({ auto_merge: 0 });
    // The new CHECK holds, and the foreign keys still work after the rebuild.
    expect(() => db.prepare("INSERT INTO tasks (table_id, title, seat) VALUES (1, 'x', 'gemini-app')").run()).toThrow(/CHECK/);
    db.prepare("DELETE FROM tasks WHERE id = 1").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE task_id = 1").get()).toEqual({ n: 0 });
    db.close();
  });
});
