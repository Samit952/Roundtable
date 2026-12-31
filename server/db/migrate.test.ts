import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { BEFORE_UPDATE_FILE, openDb } from "./index.js";
import { NewerDatabase, loadMigrations, migrate } from "./migrate.js";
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
  it("creates every table from A15", () => {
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

  it("leaves a database from a newer version alone, and says what to do", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt newer "));
    try {
      const file = path.join(dir, "roundtable.db");
      const db = openDb(file);
      db.prepare("INSERT INTO schema_migrations (version, name) VALUES (999, 'later')").run();
      db.close();
      const before = readFileSync(file);
      expect(() => openDb(file)).toThrow(NewerDatabase);
      expect(() => openDb(file)).toThrow(/made by a newer Roundtable[\s\S]*Get the newest version/);
      expect(readFileSync(file).equals(before)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the copy from before an update that was cut off halfway", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt halfway "));
    const steps = path.join(dir, "steps");
    const file = path.join(dir, "roundtable.db");
    const inCopy = () => {
      const old = new BetterSqlite3(path.join(dir, BEFORE_UPDATE_FILE), { readonly: true });
      const tables = tableNames(old);
      old.close();
      return tables.filter((t) => t.length === 1);
    };
    try {
      mkdirSync(steps);
      const step = (name: string, sql: string) => writeFileSync(path.join(steps, name), sql);
      step("001_a.sql", "CREATE TABLE a (id INTEGER);");
      openDb(file, steps).close();
      step("002_b.sql", "CREATE TABLE b (id INTEGER);");
      step("003_c.sql", "not sql");
      expect(() => openDb(file, steps)).toThrow();
      // It isn't left open: the last one to close the database takes this file away.
      expect(existsSync(`${file}-wal`)).toBe(false);
      step("003_c.sql", "CREATE TABLE c (id INTEGER);");
      openDb(file, steps).close();
      expect(inCopy()).toEqual(["a"]);
      // The next update has a copy of its own.
      step("004_d.sql", "CREATE TABLE d (id INTEGER);");
      openDb(file, steps).close();
      expect(inCopy()).toEqual(["a", "b", "c"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("copies the database before an update changes it, and only then", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt copy "));
    const steps = path.join(dir, "steps");
    const file = path.join(dir, "roundtable.db");
    const copy = path.join(dir, BEFORE_UPDATE_FILE);
    try {
      mkdirSync(steps);
      writeFileSync(path.join(steps, "001_a.sql"), "CREATE TABLE a (id INTEGER); INSERT INTO a VALUES (7);");
      openDb(file, steps).close();
      openDb(file, steps).close();
      expect(existsSync(copy)).toBe(false);
      writeFileSync(path.join(steps, "002_b.sql"), "DROP TABLE a;");
      openDb(file, steps).close();
      const old = new BetterSqlite3(copy, { readonly: true });
      expect(old.prepare("SELECT id FROM a").get()).toEqual({ id: 7 });
      old.close();
      expect(existsSync(`${copy}.part`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
