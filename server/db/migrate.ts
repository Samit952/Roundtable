import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";

export type Migration = { version: number; name: string; sql: string };

const FILE_PATTERN = /^(\d+)_([\w-]+)\.sql$/;
/** First line of a migration that must run with foreign keys off (it rebuilds a table). */
const FK_OFF = /^--\s*roundtable:\s*foreign-keys-off\b/;

/** Reads `NNN_name.sql` files from a folder, sorted by number. */
export function loadMigrations(dir: string): Migration[] {
  const migrations = readdirSync(dir)
    .map((file) => {
      const m = FILE_PATTERN.exec(file);
      if (!m) return null;
      return { version: Number(m[1]), name: m[2] ?? file, sql: readFileSync(path.join(dir, file), "utf8") };
    })
    .filter((m): m is Migration => m !== null)
    .sort((a, b) => a.version - b.version);

  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i]?.version === migrations[i - 1]?.version) {
      throw new Error(`Two migrations share version ${migrations[i]?.version}`);
    }
  }
  return migrations;
}

/** The versions a database has, without writing to it. */
export function appliedVersions(db: Database): Set<number> {
  const made = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  return new Set(made ? (db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version) : []);
}

/** The database was made by a newer Roundtable than this one. */
export class NewerDatabase extends Error {
  constructor() {
    super(
      "This database was made by a newer Roundtable, so this older version can't use it. Nothing in it was changed.\nGet the newest version (git pull in the Roundtable folder, or download it again), then start Roundtable again.",
    );
  }
}

/** Applies every migration not yet applied, each in its own transaction. Returns the versions applied. */
export function migrate(db: Database, migrations: Migration[]): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);

  const applied = appliedVersions(db);
  const record = db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)");

  const done: number[] = [];
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    // A migration that rebuilds a table other tables point at needs foreign keys off
    // around it (sqlite.org/lang_altertable.html), or dropping the old table would
    // cascade. The pragma does nothing inside a transaction, so it is set outside.
    const fkOff = FK_OFF.test(m.sql);
    const fkWasOn = fkOff && db.pragma("foreign_keys", { simple: true }) === 1;
    if (fkWasOn) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(m.sql);
        if (fkOff) {
          const broken = db.pragma("foreign_key_check") as unknown[];
          if (broken.length > 0) throw new Error(`Migration ${m.version} left ${broken.length} broken foreign key(s)`);
        }
        record.run(m.version, m.name);
      })();
    } finally {
      if (fkWasOn) db.pragma("foreign_keys = ON");
    }
    done.push(m.version);
  }
  return done;
}
