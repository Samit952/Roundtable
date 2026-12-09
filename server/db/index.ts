import { mkdirSync } from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import type { Database } from "better-sqlite3";
import { migrationsDir } from "../paths.js";
import { loadMigrations, migrate } from "./migrate.js";

/** Opens (creating if needed) the database, turns on WAL and foreign keys, and migrates it. */
export function openDb(file: string, dir: string = migrationsDir): Database {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new BetterSqlite3(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db, loadMigrations(dir));
  return db;
}
