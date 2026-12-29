// Saving when the database can't be written for a while: the disk is full, or another
// program holds the file. Work that is going doesn't stop for it. What has to be saved
// waits here in order, and is written once the database takes it again.
import type { Database } from "better-sqlite3";

/** What is wrong, in one plain line, or null when an error isn't about saving. */
export function savingProblem(err: unknown): string | null {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  if (code === "SQLITE_FULL" || code === "ENOSPC" || code === "EDQUOT") return "The disk is full, so Roundtable can't save anything. Free some space.";
  if (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED")) return "Another program is using Roundtable's database, so nothing can be saved. Close that program.";
  if (code.startsWith("SQLITE_READONLY") || code.startsWith("SQLITE_CANTOPEN") || code.startsWith("SQLITE_IOERR")) return "Roundtable can't write to its database. Check that the disk is there and that its data folder isn't read-only.";
  return null;
}

/** How often it tries again. */
const RETRY_MS = 2000;
/** The most that waits: a day of a busy log, far under what fits in memory. */
const MAX_WAITING = 50_000;

export class Saver {
  private waiting: (() => void)[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly idlers: (() => void)[] = [];

  constructor(
    private readonly db: Database,
    private readonly say: (line: string) => void = (line) => console.error(line),
    private readonly retryMs = RETRY_MS,
  ) {}

  /** Saves now, or as soon as the database takes it, after what waits already. Never throws. */
  save(what: () => void): void {
    // Closed: Roundtable is ending, and picks its runs up from what was saved.
    if (!this.db.open) return;
    if (this.waiting.length > 0) {
      if (this.waiting.length < MAX_WAITING) this.waiting.push(what);
      return;
    }
    try {
      what();
    } catch (err) {
      const problem = savingProblem(err);
      if (!problem) return this.lost(err);
      this.say(`${problem} It goes on by itself once saving works again.`);
      this.waiting.push(what);
      this.again();
    }
  }

  /** Resolves once nothing waits to be saved. */
  async idle(): Promise<void> {
    if (this.waiting.length > 0) await new Promise<void>((done) => this.idlers.push(done));
  }

  private lost(err: unknown): void {
    this.say(`Couldn't save something: ${err instanceof Error ? err.message : String(err)}`);
  }

  private again(): void {
    this.timer = setTimeout(() => this.retry(), this.retryMs);
    this.timer.unref();
  }

  private retry(): void {
    if (!this.db.open) return;
    // A locked file makes every write wait, and the page with it: these tries wait only a moment.
    const wait = this.db.pragma("busy_timeout", { simple: true }) as number;
    this.db.pragma("busy_timeout = 100");
    try {
      while (this.waiting.length > 0) {
        try {
          this.waiting[0]?.();
        } catch (err) {
          if (savingProblem(err)) return this.again();
          this.lost(err);
        }
        this.waiting.shift();
      }
    } finally {
      this.db.pragma(`busy_timeout = ${wait}`);
    }
    this.say("Saving works again.");
    for (const done of this.idlers.splice(0)) done();
  }
}

const savers = new WeakMap<Database, Saver>();

/** The one saver of a database, so everything that waits keeps its order. */
export function saverFor(db: Database): Saver {
  let saver = savers.get(db);
  if (!saver) savers.set(db, (saver = new Saver(db)));
  return saver;
}
