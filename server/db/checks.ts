// Queries for checks (A8): one row per round, plus the user's own feedback.
import type { Database } from "better-sqlite3";
import type { CheckInfo, Checker, SeatId } from "../../shared/types.js";
import { noteKind, type NoteRow } from "../runs/notes.js";
import { redactSecrets } from "../secrets.js";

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
  commit_sha: string | null;
  unseen: string | null;
  told_run_id: number | null;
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

/** What a check says is shown and goes to AIs, so it is saved without keys (A14 rule 6). */
const clean = (text: string | null | undefined): string | null => (text ? redactSecrets(text) : (text ?? null));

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
    commitSha: r.commit_sha ?? null,
    unseen: r.unseen ? parseList(r.unseen) : [],
    kind: noteKind({ source: r.source === "user" ? "user" : "check", feedback: r.feedback }),
    sent: r.told_run_id !== null,
    createdAt: r.created_at,
  };
}

export function createCheck(
  db: Database,
  c: { taskId: number; runId: number | null; round: number; checker: Checker; source?: "check" | "user"; error?: string | null; command?: string | null; commandPassed?: boolean | null; commandOutput?: string | null; pass?: boolean | null; problems?: string[]; feedback?: string | null; commitSha?: string | null },
): CheckInfo {
  const flag = (b: boolean | null | undefined) => (b === null || b === undefined ? null : b ? 1 : 0);
  const res = db
    .prepare("INSERT INTO checks (task_id, run_id, round, checker, source, command, command_passed, command_output, pass, problems, feedback, error, commit_sha) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(c.taskId, c.runId, c.round, c.checker, c.source ?? "check", clean(c.command), flag(c.commandPassed), clean(c.commandOutput), flag(c.pass), JSON.stringify((c.problems ?? []).map(redactSecrets)), clean(c.feedback), clean(c.error), c.commitSha ?? null);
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
    JSON.stringify((v.problems ?? []).map(redactSecrets)),
    clean(v.feedback),
    clean(v.error),
    id,
  );
}

/** The commit a passed check stands for: the one it was made on, or that one with the base branch merged in and the check command run again. Null = that still has to run. */
export function setCheckedCommit(db: Database, id: number, sha: string | null): void {
  db.prepare("UPDATE checks SET commit_sha = ? WHERE id = ?").run(sha, id);
}

/** Files whose changes were too long to show the Chair in full. */
export function setUnseen(db: Database, id: number, files: string[]): void {
  db.prepare("UPDATE checks SET unseen = ? WHERE id = ?").run(files.length > 0 ? JSON.stringify(files.slice(0, 500)) : null, id);
}

/** A task's checks, newest first. */
export function listChecks(db: Database, taskId: number): CheckInfo[] {
  return (db.prepare("SELECT * FROM checks WHERE task_id = ? ORDER BY id DESC").all(taskId) as CheckRow[]).map(toCheck);
}

/**
 * A task's checks, oldest first, with what became of the note in each (runs/notes.ts picks
 * from them). `seat`: who asks, so a note that another AI had counts as new to this one.
 */
export function noteRows(db: Database, taskId: number, seat: SeatId | null = null): NoteRow[] {
  const rows = db
    .prepare(
      `SELECT c.*, c.told_run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.id = c.told_run_id AND r.status <> 'finished') AS told,
        (SELECT r.seat FROM runs r WHERE r.id = c.told_run_id) AS told_seat
        FROM checks c WHERE c.task_id = ? ORDER BY c.id`,
    )
    .all(taskId) as (CheckRow & { told: number; told_seat: string | null; outdated: number })[];
  return rows.map((r) => ({ ...toCheck(r), told: r.told === 1, toldOther: seat !== null && r.told_seat !== null && r.told_seat !== seat, outdated: r.outdated === 1 }));
}

/** The rows after the last pass that still count: your own words, and every round that failed its check. */
function sinceLastPass(db: Database, taskId: number): NoteRow[] {
  const rows = noteRows(db, taskId);
  return rows.slice(rows.findLastIndex((r) => r.pass === true) + 1).filter((r) => r.pass === false && !r.outdated);
}

/**
 * How many rounds failed their check since the last pass. This is what the table's
 * "Rounds before it asks you" counts: waiting for a file, a conflict and your own
 * feedback start rounds too, but say nothing about the work.
 */
export function failedRounds(db: Database, taskId: number): number {
  return sinceLastPass(db, taskId).filter((r) => ["chair", "nested"].includes(noteKind(r))).length;
}

/** Has nobody found anything wrong with this work yet? */
export function firstTry(db: Database, taskId: number): boolean {
  return !sinceLastPass(db, taskId).some((r) => ["chair", "nested", "user"].includes(noteKind(r)));
}

/** These notes are in this run's TASK.md. They count as told once the run finishes. */
export function tellRun(db: Database, runId: number, notes: readonly { id: number }[]): void {
  const set = db.prepare("UPDATE checks SET told_run_id = ? WHERE id = ?");
  for (const n of notes) set.run(runId, n.id);
}

/** The run stopped to wait for files, so what it was asked for isn't done: its notes are told again. */
export function untellRun(db: Database, runId: number): void {
  db.prepare("UPDATE checks SET told_run_id = NULL WHERE told_run_id = ?").run(runId);
}

/**
 * The task's text changed after these checks ("all"), or you approved the work, which
 * settles what the Chair still wanted ("chair") but not what you asked for.
 */
export function outdateChecks(db: Database, taskId: number, which: "all" | "chair"): void {
  db.prepare(`UPDATE checks SET outdated = 1 WHERE task_id = ? AND outdated = 0${which === "chair" ? " AND source <> 'user'" : ""}`).run(taskId);
}
