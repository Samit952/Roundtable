import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import type { Database } from "better-sqlite3";
import { migrationsDir } from "../paths.js";
import { NewerDatabase, appliedVersions, loadMigrations, migrate } from "./migrate.js";

/** The copy made before the last update that changed the database. */
export const BEFORE_UPDATE_FILE = "roundtable-before-update.db";

/**
 * Opens (creating if needed) the database, turns on WAL and foreign keys, and migrates it.
 * Throws NewerDatabase, before anything is written, when it comes from a newer version.
 */
export function openDb(file: string, dir: string = migrationsDir): Database {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const migrations = loadMigrations(dir);
  const db = new BetterSqlite3(file);
  const applied = appliedVersions(db);
  if (Math.max(0, ...applied) > (migrations.at(-1)?.version ?? 0)) {
    db.close();
    throw new NewerDatabase();
  }
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  if (file === ":memory:") {
    migrate(db, migrations);
    return db;
  }
  const copy = path.join(path.dirname(file), BEFORE_UPDATE_FILE);
  if (applied.size > 0 && migrations.some((m) => !applied.has(m.version))) keepCopy(db, copy);
  migrate(db, migrations);
  rmSync(`${copy}.going`, { force: true });
  return db;
}

/** An update can't be undone, so the database is copied first. Without room for a copy, the update goes on. */
function keepCopy(db: Database, copy: string): void {
  const part = `${copy}.part`;
  // There until the update is through: one that was cut off halfway goes on, and its copy stays.
  const going = `${copy}.going`;
  if (existsSync(going) && existsSync(copy)) return;
  try {
    rmSync(part, { force: true });
    db.prepare("VACUUM INTO ?").run(part);
    renameSync(part, copy);
    writeFileSync(going, "");
  } catch (err) {
    console.warn(`Couldn't copy the database before updating it: ${err instanceof Error ? err.message : String(err)}`);
    try {
      rmSync(part, { force: true });
    } catch {
      // Left for the next update.
    }
  }
}
