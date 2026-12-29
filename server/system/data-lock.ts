// One Roundtable per data folder. A second copy would take the first one's live
// runs, checks and plans for leftovers of a crash and clean them up.
//
// The lock is held on a small SQLite file next to the database: the system lets go
// of it by itself when the program ends in any way, so a crash or a kill leaves
// nothing to clean up, and no process id has to be guessed at.
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";

export const LOCK_FILE = "roundtable.lock";

export type DataLock = { release: () => void };

/**
 * Takes the lock on a data folder, or returns null when another Roundtable has it.
 * Waits a moment first: a copy that is just closing lets go soon. When the folder's
 * disk can't lock files at all, Roundtable starts anyway and says so.
 */
export function lockDataDir(dir: string, waitMs = 2000): DataLock | null {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, LOCK_FILE);
  for (let attempt = 1; ; attempt++) {
    let db: BetterSqlite3.Database | null = null;
    try {
      db = new BetterSqlite3(file, { timeout: waitMs });
      db.exec("BEGIN EXCLUSIVE");
      const held = db;
      return { release: () => void held.close() };
    } catch (err) {
      db?.close();
      const code = String((err as { code?: unknown }).code ?? "");
      if (/^SQLITE_(BUSY|LOCKED)/.test(code)) return null;
      // Not a file SQLite can use: nothing of yours is in it, so make a new one, once.
      if (attempt === 1 && code === "SQLITE_NOTADB") {
        rmSync(file, { force: true });
        continue;
      }
      console.error(`Couldn't lock ${dir} (${err instanceof Error ? err.message : String(err)}). Make sure only one Roundtable uses this folder.`);
      return { release: () => undefined };
    }
  }
}

/** Is this port free to listen on? Asked before anything in the database changes. */
export function portFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", (err: NodeJS.ErrnoException) => resolve(err.code !== "EADDRINUSE"));
    probe.listen({ port, host, exclusive: true }, () => probe.close(() => resolve(true)));
  });
}
