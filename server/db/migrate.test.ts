import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { loadMigrations, migrate } from "./migrate.js";
import { migrationsDir } from "../paths.js";

const A15_TABLES = [
  "tables",
  "seats",
  "tasks",
  "task_deps",
  "runs",
  "run_events",
  "checks",
  "notes",
  "usage_readings",
  "alerts_sent",
  "settings",
];

function tableNames(db: ReturnType<typeof openDb>): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
    (r) => r.name,
  );
}

describe("migrations", () => {
  it("creates every table from PLAN.md A15", () => {
    const db = openDb(":memory:");
    expect(tableNames(db)).toEqual(expect.arrayContaining([...A15_TABLES, "schema_migrations"]));
    db.close();
  });

  it("is a no-op the second time", () => {
    const db = openDb(":memory:");
    expect(migrate(db, loadMigrations(migrationsDir))).toEqual([]);
    db.close();
  });

  it("enforces foreign keys and the task state list", () => {
    const db = openDb(":memory:");
    expect(() => db.prepare("INSERT INTO tasks (table_id, title) VALUES (999, 'x')").run()).toThrow();
    db.prepare("INSERT INTO tables (name, path) VALUES ('t', 'C:/x')").run();
    expect(() => db.prepare("INSERT INTO tasks (table_id, title, state) VALUES (1, 'x', 'bogus')").run()).toThrow();
    db.prepare("INSERT INTO tasks (table_id, title) VALUES (1, 'x')").run();
    db.close();
  });

  it("applies only new migrations, in order, and rolls back a broken one", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt migrations "));
    try {
      writeFileSync(path.join(dir, "001_a.sql"), "CREATE TABLE a (id INTEGER);");
      writeFileSync(path.join(dir, "notes.txt"), "ignored");
      const db = openDb(":memory:", dir);
      writeFileSync(path.join(dir, "002_b.sql"), "CREATE TABLE b (id INTEGER);");
      writeFileSync(path.join(dir, "003_bad.sql"), "CREATE TABLE c (id INTEGER); THIS IS NOT SQL;");
      expect(() => migrate(db, loadMigrations(dir))).toThrow();
      expect(tableNames(db)).toContain("b");
      expect(tableNames(db)).not.toContain("c");
      const versions = (db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as {
        version: number;
      }[]).map((r) => r.version);
      expect(versions).toEqual([1, 2]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates the database file and its folder, with WAL on", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt data "));
    try {
      const db = openDb(path.join(dir, "nested folder", "roundtable.db"));
      expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
