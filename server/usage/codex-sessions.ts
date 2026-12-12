// Finding the Codex CLI's usage numbers (A10). `codex exec --json` prints no rate
// limits, but Codex writes each session to a "rollout" file,
// `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` (CODEX_HOME
// defaults to ~/.codex), and after every model reply it adds a `token_count` line
// whose `rate_limits` hold the 5-hour and weekly windows (see codexUsage).
//
// Roundtable reads only the rollout files of its own Codex runs (found by the
// thread id the run printed), only their last part, and only the `token_count`
// lines in it. It never opens ~/.codex/auth.json or any other file there (A14 rule 2).
import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where Codex keeps its session files. */
export function codexSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.CODEX_HOME?.trim() || join(homedir(), ".codex");
  return join(home, "sessions");
}

/** How many of the newest day folders to look through for a session's file. */
const DAYS_TO_SEARCH = 14;
/** How much of the end of a rollout file to read: the newest token_count line is near the end. */
const TAIL_BYTES = 512 * 1024;

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** The rollout file of one Codex thread, newest day folders first. Null when it isn't there. */
export function findCodexRollout(sessionsDir: string, threadId: string): string | null {
  if (!/^[\w-]+$/.test(threadId)) return null;
  const suffix = `-${threadId}.jsonl`;
  let seen = 0;
  for (const y of subdirs(sessionsDir)) {
    for (const m of subdirs(join(sessionsDir, y))) {
      for (const d of subdirs(join(sessionsDir, y, m))) {
        if (seen++ >= DAYS_TO_SEARCH) return null;
        const dir = join(sessionsDir, y, m, d);
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          continue;
        }
        const hit = names.find((n) => n.startsWith("rollout-") && n.endsWith(suffix));
        if (hit) return join(dir, hit);
      }
    }
  }
  return null;
}

/** The token_count lines from the end of a rollout file, plus its size and change time. Null when it can't be read. */
export function readCodexTokenLines(file: string): { lines: string[]; size: number; mtimeMs: number } | null {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const { size, mtimeMs } = fstatSync(fd);
    const length = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, size - length);
    const lines = buf.toString("utf8").split("\n").filter((l) => l.includes('"token_count"'));
    return { lines, size, mtimeMs };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
