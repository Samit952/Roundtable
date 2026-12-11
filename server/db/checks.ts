// Queries for checks (A8): one row per round, plus the user's own feedback.
import type { Database } from "better-sqlite3";
import type { CheckInfo, Checker } from "../../shared/types.js";

type CheckRow = {
  id: number;
  task_id: number;
  run_id: number | null;
  round: number;
  source: string;
  command: string | null;
  command_passed: number | null;
  command_output: string | null;
  checker: string;
  pass: number | null;
  problems: string;
  feedback: string | null;
  error: string | null;
  created_at: string;
};

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const bool = (n: number | null): boolean | null => (n === null ? null : n === 1);

function toCheck(r: CheckRow): CheckInfo {
  return {
    id: r.id,
    taskId: r.task_id,
    runId: r.run_id,
    round: r.round,
    source: r.source === "user" ? "user" : "check",
    command: r.command,
    commandPassed: bool(r.command_passed),
    commandOutput: r.command_output,
    checker: r.checker === "me" ? "me" : "chair",
    pass: bool(r.pass),
    problems: parseList(r.problems),
    feedback: r.feedback,
    error: r.error,
    createdAt: r.created_at,
  };
}

export function createCheck(
  db: Database,
  c: { taskId: number; runId: number | null; round: number; checker: Checker; source?: "check" | "user"; command?: string | null; commandPassed?: boolean | null; commandOutput?: string | null; pass?: boolean | null; feedback?: string | null },
): CheckInfo {
  const flag = (b: boolean | null | undefined) => (b === null || b === undefined ? null : b ? 1 : 0);
  const res = db
    .prepare("INSERT INTO checks (task_id, run_id, round, checker, source, command, command_passed, command_output, pass, feedback) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(c.taskId, c.runId, c.round, c.checker, c.source ?? "check", c.command ?? null, flag(c.commandPassed), c.commandOutput ?? null, flag(c.pass), c.feedback ?? null);
  return getCheck(db, Number(res.lastInsertRowid)) as CheckInfo;
}

export function getCheck(db: Database, id: number): CheckInfo | null {
  const row = db.prepare("SELECT * FROM checks WHERE id = ?").get(id) as CheckRow | undefined;
  return row ? toCheck(row) : null;
}

/** The Checker's verdict, or why there is none. */
export function setVerdict(db: Database, id: number, v: { checker?: Checker; pass: boolean | null; problems?: string[]; feedback?: string | null; error?: string | null }): void {
  db.prepare("UPDATE checks SET checker = COALESCE(?, checker), pass = ?, problems = ?, feedback = ?, error = ? WHERE id = ?").run(
    v.checker ?? null,
    v.pass === null ? null : v.pass ? 1 : 0,
    JSON.stringify(v.problems ?? []),
    v.feedback ?? null,
    v.error ?? null,
    id,
  );
}

/** A task's checks, newest first. */
export function listChecks(db: Database, taskId: number): CheckInfo[] {
  return (db.prepare("SELECT * FROM checks WHERE task_id = ? ORDER BY id DESC").all(taskId) as CheckRow[]).map(toCheck);
}

/**
 * The feedback the next run should read in TASK.md: from the task's latest
 * check, when that one failed (or is the user's own feedback). Null otherwise.
 */
export function pendingFeedback(db: Database, taskId: number): string | null {
  const row = db.prepare("SELECT * FROM checks WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(taskId) as CheckRow | undefined;
  if (!row || row.pass !== 0) return null;
  const check = toCheck(row);
  const parts: string[] = [];
  if (check.feedback?.trim()) parts.push(check.feedback.trim());
  if (check.problems.length > 0) parts.push(["Problems found:", ...check.problems.map((p) => `- ${p}`)].join("\n"));
  if (check.commandPassed === false && check.command) parts.push(`The check command \`${check.command}\` failed. Run it yourself and make it pass.`);
  return parts.length > 0 ? parts.join("\n\n") : null;
}
