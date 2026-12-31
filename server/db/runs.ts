// Queries for runs, their log events, and shared notes.
import type { Database } from "better-sqlite3";
import { isEffort, type Effort } from "../../shared/models.js";
import { RETIRED_SEAT_IDS, SEAT_IDS, STARTABLE_SEATS, type AnySeatId, type ChangedFile, type NoteInfo, type PushHold, type RunEvent, type RunEventData, type RunInfo, type RunStatus, type SeatId, type TaskResult, type TokenUsage, type PrState } from "../../shared/types.js";
import type { SeatResult } from "../seats/claude-stream.js";
import type { EarlierRun } from "../runs/resume.js";
import type { NoteLine } from "../runs/task-files.js";
import { redactSecrets } from "../secrets.js";

type RunRow = {
  id: number;
  task_id: number;
  seat: string;
  round: number;
  status: string;
  pid: number | null;
  session_id: string | null;
  worktree_path: string | null;
  exit_code: number | null;
  summary: string | null;
  branch: string | null;
  files: string;
  more_files: number;
  error: string | null;
  commit_error: string | null;
  note: string | null;
  model: string | null;
  effort: string | null;
  route_why: string | null;
  usage: string | null;
  started_at: string;
  ended_at: string | null;
};

function parseUsage(json: string | null): TokenUsage | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<TokenUsage> | null;
    if (!v || typeof v !== "object") return null;
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    return { input: n(v.input), output: n(v.output), cached: n(v.cached), reasoning: n(v.reasoning), costUsd: n(v.costUsd) };
  } catch {
    return null;
  }
}

/** Run columns plus the note it left. */
const SELECT_RUN = "SELECT r.*, (SELECT n.text FROM notes n WHERE n.run_id = r.id ORDER BY n.id DESC LIMIT 1) AS note FROM runs r";

function parseFiles(json: string): ChangedFile[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v)
      ? v.filter((x): x is ChangedFile => typeof x === "object" && x !== null && typeof (x as ChangedFile).path === "string" && typeof (x as ChangedFile).status === "string")
      : [];
  } catch {
    return [];
  }
}

/** `('claude', 'agy')`: seats with a process Roundtable starts. Built from the shared list, so it can't drift. */
export const AUTOMATIC_SEATS_SQL = `(${STARTABLE_SEATS.map((s) => `'${s}'`).join(", ")})`;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const STATUSES: readonly RunStatus[] = ["running", "finished", "failed", "stopped", "interrupted"];

/** A seat a saved run or note names: today's seats, or a retired one (old records keep their name). */
function asSeat(s: string | null): AnySeatId | null {
  return s !== null && ([...SEAT_IDS, ...RETIRED_SEAT_IDS] as readonly string[]).includes(s) ? (s as AnySeatId) : null;
}

function toRun(r: RunRow): RunInfo {
  return {
    id: r.id,
    taskId: r.task_id,
    seat: asSeat(r.seat) ?? "claude",
    round: r.round,
    status: (STATUSES as readonly string[]).includes(r.status) ? (r.status as RunStatus) : "failed",
    sessionId: r.session_id,
    worktreePath: r.worktree_path,
    exitCode: r.exit_code,
    summary: r.summary,
    branch: r.branch,
    model: r.model ?? null,
    effort: isEffort(r.effort) ? r.effort : null,
    routeWhy: r.route_why ?? null,
    tokens: parseUsage(r.usage ?? null),
    files: parseFiles(r.files),
    moreFiles: r.more_files,
    error: r.error,
    commitError: r.commit_error ?? null,
    note: r.note,
    startedAt: r.started_at,
    endedAt: r.ended_at,
  };
}

export function createRun(
  db: Database,
  r: { taskId: number; seat: SeatId; round: number; resumedAfter?: "restart" | "wake" | null; model?: string | null; effort?: Effort | null; routeWhy?: string | null },
): RunInfo {
  const res = db
    .prepare(
      // Above every run there was, also a deleted one: its outcome is kept under its number.
      `INSERT INTO runs (id, task_id, seat, round, resumed_after, model, effort, route_why)
       SELECT MAX(IFNULL((SELECT MAX(id) FROM runs), 0), IFNULL((SELECT MAX(id) FROM deleted_runs), 0), IFNULL((SELECT MAX(run_id) FROM run_outcomes), 0)) + 1, ?, ?, ?, ?, ?, ?, ?`,
    )
    .run(r.taskId, r.seat, r.round, r.resumedAfter ?? null, r.model ?? null, r.effort ?? null, r.routeWhy ?? null);
  const run = getRun(db, Number(res.lastInsertRowid));
  if (!run) throw new Error("Run vanished right after insert");
  // Its own check notes what it leaves in the folder.
  setFolderLeft(db, r.taskId, null);
  return run;
}

export function getRun(db: Database, id: number): RunInfo | null {
  const row = db.prepare(`${SELECT_RUN} WHERE r.id = ?`).get(id) as RunRow | undefined;
  return row ? toRun(row) : null;
}

export function listRuns(db: Database, taskId: number): RunInfo[] {
  return (db.prepare(`${SELECT_RUN} WHERE r.task_id = ? ORDER BY r.id DESC`).all(taskId) as RunRow[]).map(toRun);
}

/** The program doing the run now, and when it was started; null once it has ended. */
export function setRunPid(db: Database, id: number, pid: number | null, at = new Date().toISOString()): void {
  db.prepare("UPDATE runs SET pid = ?, pid_at = ? WHERE id = ?").run(pid, pid === null ? null : at, id);
}

/** You pressed Stop. Saved at once: Roundtable may be closed before the run has ended. */
export function setRunStopping(db: Database, id: number): void {
  db.prepare("UPDATE runs SET stopping = 1 WHERE id = ?").run(id);
}

export function setRunSession(db: Database, id: number, sessionId: string): void {
  db.prepare("UPDATE runs SET session_id = ? WHERE id = ?").run(sessionId, id);
}

export function setRunWorktree(db: Database, id: number, w: { path: string; branch: string; baseSha: string | null }): void {
  db.prepare("UPDATE runs SET worktree_path = ?, branch = ?, base_sha = ? WHERE id = ?").run(w.path, w.branch, w.baseSha, id);
}

export function runBaseSha(db: Database, id: number): string | null {
  const row = db.prepare("SELECT base_sha FROM runs WHERE id = ?").get(id) as { base_sha: string | null } | undefined;
  return row?.base_sha ?? null;
}

/** The commits this task's runs started from, the newest first. */
export function taskBaseShas(db: Database, taskId: number): string[] {
  return (db.prepare("SELECT base_sha AS sha FROM runs WHERE task_id = ? AND base_sha IS NOT NULL ORDER BY id DESC").all(taskId) as { sha: string }[]).map((r) => r.sha);
}

/** What the run changed, worked out once it has ended. */
export function setRunChanges(db: Database, id: number, c: { headSha: string | null; files: ChangedFile[]; more?: number }): void {
  db.prepare("UPDATE runs SET head_sha = ?, files = ?, more_files = ? WHERE id = ?").run(c.headSha, JSON.stringify(c.files), c.more ?? 0, id);
}

/**
 * Claude Code reports what a resumed session cost since it began, so what its earlier
 * runs cost is taken off. The session's own total is kept beside it for the next run.
 */
function ownCost(db: Database, id: number, usage: TokenUsage): TokenUsage & { sessionCostUsd?: number } {
  const total = usage.costUsd;
  if (total === null) return usage;
  const row = db
    .prepare("SELECT usage FROM runs WHERE id < ? AND session_id = (SELECT session_id FROM runs WHERE id = ?) AND json_extract(usage, '$.costUsd') IS NOT NULL ORDER BY id DESC LIMIT 1")
    .get(id, id) as { usage: string } | undefined;
  const last = row ? (JSON.parse(row.usage) as { costUsd: number; sessionCostUsd?: number }) : null;
  // Runs saved before the total was kept hold the total as their cost.
  const before = last ? (last.sessionCostUsd ?? last.costUsd) : 0;
  return { ...usage, costUsd: total >= before ? Number((total - before).toFixed(6)) : total, sessionCostUsd: total };
}

/** What the run used and did, as its seat reported it, saved once it has ended. */
export function setRunStats(
  db: Database,
  id: number,
  s: { usage?: TokenUsage | null; turns?: number | null; durationMs?: number | null; linesAdded?: number | null; linesRemoved?: number | null },
): void {
  db.prepare("UPDATE runs SET usage = COALESCE(?, usage), turns = COALESCE(?, turns), duration_ms = COALESCE(?, duration_ms), lines_added = COALESCE(?, lines_added), lines_removed = COALESCE(?, lines_removed) WHERE id = ?").run(
    s.usage ? JSON.stringify(ownCost(db, id, s.usage)) : null,
    s.turns ?? null,
    s.durationMs ?? null,
    s.linesAdded ?? null,
    s.linesRemoved ?? null,
    id,
  );
}

/** Changes the model a run is using (a model the CLI didn't know was dropped, and it ran with the default). */
export function setRunModel(db: Database, id: number, m: { model: string | null; effort: Effort | null; routeWhy: string | null }): void {
  db.prepare("UPDATE runs SET model = ?, effort = ?, route_why = ? WHERE id = ?").run(m.model, m.effort, m.routeWhy, id);
}

/** Ends a run. Only a run that is still running changes, so a late close can't overwrite a stop. */
export function endRun(
  db: Database,
  id: number,
  end: { status: Exclude<RunStatus, "running">; exitCode?: number | null; summary?: string | null; error?: string | null },
): boolean {
  return (
    db
      .prepare(
        `UPDATE runs SET status = ?, exit_code = ?, summary = COALESCE(?, summary), error = COALESCE(?, error), pid = NULL, ended_at = ${NOW} WHERE id = ? AND status = 'running'`,
      )
      .run(end.status, end.exitCode ?? null, end.summary ? redactSecrets(end.summary) : null, end.error ? redactSecrets(end.error) : null, id).changes > 0
  );
}

/** Adds to a run's error text (a run that finished can still have had a problem, like a failed commit). */
export function addRunError(db: Database, id: number, said: string): void {
  const text = redactSecrets(said);
  db.prepare("UPDATE runs SET error = CASE WHEN error IS NULL THEN ? ELSE error || char(10) || ? END WHERE id = ?").run(text, text, id);
}

/** Git refused to commit what this run left in its worktree: its work is only in that folder until a later commit works. */
export function setCommitError(db: Database, id: number, why: string): void {
  db.prepare("UPDATE runs SET commit_error = ? WHERE id = ?").run(redactSecrets(why), id);
}

/** Everything the task's runs left is committed now. */
export function clearCommitErrors(db: Database, taskId: number): void {
  db.prepare("UPDATE runs SET error = CASE WHEN status = 'finished' THEN NULL ELSE error END, commit_error = NULL WHERE task_id = ? AND commit_error IS NOT NULL").run(taskId);
}

/** The task's latest run whose work git refused to commit, or null when all of it is committed. */
export function uncommittedRun(db: Database, taskId: number): RunInfo | null {
  const row = db.prepare(`${SELECT_RUN} WHERE r.task_id = ? AND r.commit_error IS NOT NULL ORDER BY r.id DESC LIMIT 1`).get(taskId) as RunRow | undefined;
  return row ? toRun(row) : null;
}

/** A run still marked running when Roundtable starts: it was cut off. */
export type CutOffRun = RunInfo & { tableId: number; pid: number | null; pidAt: string | null; stopping: boolean };

/** Runs still marked running. After a crash or restart nobody follows them, but a program may still be there. */
export function runningRuns(db: Database): CutOffRun[] {
  const rows = db
    .prepare(`SELECT r.*, NULL AS note, t.table_id FROM runs r JOIN tasks t ON t.id = r.task_id WHERE r.status = 'running' AND r.seat IN ${AUTOMATIC_SEATS_SQL}`)
    .all() as (RunRow & { table_id: number; pid_at: string | null; stopping: number })[];
  return rows.map((r) => ({ ...toRun(r), tableId: r.table_id, pid: r.pid, pidAt: r.pid_at, stopping: r.stopping === 1 }));
}

// ---- Events ----

/** Every line of the log goes through here, so keys are hidden here, whoever wrote the line (A14 rule 6). */
export function addRunEvent(db: Database, runId: number, raw: RunEventData): RunEvent {
  const event = { ...raw };
  if ("text" in event) event.text = redactSecrets(event.text);
  if ("summary" in event) event.summary = redactSecrets(event.summary);
  const { kind, ...data } = event;
  const res = db.prepare("INSERT INTO run_events (run_id, kind, data) VALUES (?, ?, ?)").run(runId, kind, JSON.stringify(data));
  const row = db.prepare("SELECT id, ts FROM run_events WHERE id = ?").get(res.lastInsertRowid) as { id: number; ts: string };
  return { ...event, id: row.id, runId, ts: row.ts };
}

/** Events after `after` (an event id), oldest first. */
export function listRunEvents(db: Database, runId: number, after = 0, limit = 1000): RunEvent[] {
  const rows = db
    .prepare("SELECT id, ts, kind, data FROM run_events WHERE run_id = ? AND id > ? ORDER BY id LIMIT ?")
    .all(runId, after, limit) as { id: number; ts: string; kind: string; data: string }[];
  return rows.flatMap((r) => {
    try {
      const data = JSON.parse(r.data) as object;
      return [{ ...data, kind: r.kind, id: r.id, runId, ts: r.ts } as RunEvent];
    } catch {
      return [];
    }
  });
}

/** What the run's AI said when it finished well, if that was the last it did. */
export function savedAnswer(db: Database, runId: number): SeatResult | null {
  const row = db.prepare("SELECT kind, data FROM run_events WHERE run_id = ? AND kind IN ('session', 'text', 'tool', 'tool_result', 'result') ORDER BY id DESC LIMIT 1").get(runId) as { kind: string; data: string } | undefined;
  if (row?.kind !== "result") return null;
  const said = JSON.parse(row.data) as SeatResult;
  return said.ok ? said : null;
}

/**
 * How many of the task's latest runs, in a row, picked up after an interruption
 * (A13). A fresh start or a check-loop round ends the streak.
 */
export function resumeStreak(db: Database, taskId: number): number {
  const rows = db.prepare("SELECT resumed_after FROM runs WHERE task_id = ? ORDER BY id DESC LIMIT 10").all(taskId) as { resumed_after: string | null }[];
  let n = 0;
  for (const r of rows) {
    if (r.resumed_after === null) break;
    n++;
  }
  return n;
}

/** How the task's latest runs ended, newest first (runs/resume.ts decides from it how the next one goes on). */
export function earlierRuns(db: Database, taskId: number): EarlierRun[] {
  const rows = db
    .prepare("SELECT r.seat, r.status, r.session_id, r.resumed_after, o.result FROM runs r LEFT JOIN run_outcomes o ON o.run_id = r.id WHERE r.task_id = ? ORDER BY r.id DESC LIMIT 20")
    .all(taskId) as { seat: string; status: RunStatus; session_id: string | null; resumed_after: string | null; result: string | null }[];
  return rows.map((r) => ({ seat: r.seat, status: r.status, sessionId: r.session_id, pickup: r.resumed_after !== null, limit: r.result === "limit" }));
}

/** Roundtable was closed while it checked this run. True the first time only, and never for a check you stopped. */
export function checkCutOff(db: Database, runId: number): boolean {
  return db.prepare("UPDATE runs SET check_cut = 1 WHERE id = ? AND status = 'finished' AND check_cut = 0 AND stopping = 0").run(runId).changes > 0;
}

// ---- Task fields set by runs ----

export function setTaskWorktree(db: Database, taskId: number, worktreePath: string, branch: string, baseBranch: string | null = null): void {
  db.prepare(`UPDATE tasks SET worktree_path = ?, branch = ?, base_branch = COALESCE(?, base_branch), updated_at = ${NOW} WHERE id = ?`).run(worktreePath, branch, baseBranch, taskId);
}

/** This run is checked once the Chair is back. null: it isn't waiting for that. */
export function setCheckLater(db: Database, taskId: number, runId: number | null): void {
  db.prepare("UPDATE tasks SET check_later = ? WHERE id = ?").run(runId, taskId);
}

/** What lay uncommitted in the task's folder at its last check, or null when that isn't known (git/hand-edits.ts). */
export function getFolderLeft(db: Database, taskId: number): Record<string, string> | null {
  const row = db.prepare("SELECT folder_left FROM tasks WHERE id = ?").get(taskId) as { folder_left: string | null } | undefined;
  return row?.folder_left ? (JSON.parse(row.folder_left) as Record<string, string>) : null;
}

export function setFolderLeft(db: Database, taskId: number, left: Record<string, string> | null): void {
  db.prepare("UPDATE tasks SET folder_left = ? WHERE id = ?").run(left && JSON.stringify(left), taskId);
}

/** Tasks in Needs you whose latest run waits for the Chair. */
export function checksWaiting(db: Database): { taskId: number; tableId: number; runId: number }[] {
  return db
    .prepare("SELECT id AS taskId, table_id AS tableId, check_later AS runId FROM tasks WHERE state = 'needs_you' AND check_later IS NOT NULL AND check_later = (SELECT MAX(id) FROM runs WHERE task_id = tasks.id) ORDER BY id")
    .all() as { taskId: number; tableId: number; runId: number }[];
}

/** How the task's finished work left Roundtable, for the page. */
export function setTaskResult(db: Database, taskId: number, result: TaskResult): void {
  db.prepare("UPDATE tasks SET result = ? WHERE id = ?").run(result, taskId);
}

/** The task's pull request and what GitHub said about it. A task without a link has no state. */
export function setPr(db: Database, taskId: number, url: string | null, state: PrState | null): void {
  db.prepare(`UPDATE tasks SET pr_url = ?, pr_state = ?, pr_base = NULL, updated_at = ${NOW} WHERE id = ?`).run(url, url ? state : null, taskId);
}

export function setPrState(db: Database, taskId: number, state: PrState): void {
  db.prepare("UPDATE tasks SET pr_state = ? WHERE id = ? AND pr_url IS NOT NULL").run(state, taskId);
}

/** `base`: the branch the pull request goes into when it isn't the task's own base branch, else null. */
export function setPrBase(db: Database, taskId: number, base: string | null): void {
  db.prepare("UPDATE tasks SET pr_base = ? WHERE id = ? AND pr_url IS NOT NULL").run(base, taskId);
}

export function taskWorktree(db: Database, taskId: number): { path: string | null; branch: string | null } {
  const row = db.prepare("SELECT worktree_path, branch FROM tasks WHERE id = ?").get(taskId) as
    | { worktree_path: string | null; branch: string | null }
    | undefined;
  return { path: row?.worktree_path ?? null, branch: row?.branch ?? null };
}

/** Saves (or clears) what stopped a push. */
export function setPushHold(db: Database, taskId: number, hold: PushHold | null): void {
  db.prepare(`UPDATE tasks SET push_hold = ?, updated_at = ${NOW} WHERE id = ?`).run(hold ? JSON.stringify(hold) : null, taskId);
}

/**
 * Moves a task only if it is still in `from`. A run that ends late must not
 * undo a move the user made meanwhile. Returns true when it moved.
 */
export function moveTaskIf(db: Database, taskId: number, from: string, to: string, extra: { chairFills?: boolean } = {}): boolean {
  const chair = extra.chairFills === undefined ? "" : `, chair_fills = ${extra.chairFills ? 1 : 0}`;
  return db.prepare(`UPDATE tasks SET state = ?${chair}, updated_at = ${NOW} WHERE id = ? AND state = ?`).run(to, taskId, from).changes > 0;
}

// ---- Notes (A9) ----

type NoteRow = { id: number; table_id: number; task_id: number | null; run_id: number | null; seat: string | null; text: string; created_at: string };

function toNote(r: NoteRow): NoteInfo {
  return { id: r.id, tableId: r.table_id, taskId: r.task_id, runId: r.run_id, seat: asSeat(r.seat), text: r.text, createdAt: r.created_at };
}

export function addNote(db: Database, n: { tableId: number; taskId: number | null; runId?: number | null; seat: SeatId | null; text: string }): NoteInfo {
  const res = db
    .prepare("INSERT INTO notes (table_id, task_id, run_id, seat, text) VALUES (?, ?, ?, ?, ?)")
    .run(n.tableId, n.taskId, n.runId ?? null, n.seat, n.text);
  return toNote(db.prepare("SELECT * FROM notes WHERE id = ?").get(res.lastInsertRowid) as NoteRow);
}

/** Deletes a note. Returns what it was, or null when there was none. */
export function deleteNote(db: Database, id: number): NoteInfo | null {
  const row = db.prepare("SELECT * FROM notes WHERE id = ?").get(id) as NoteRow | undefined;
  if (!row) return null;
  db.prepare("DELETE FROM notes WHERE id = ?").run(id);
  return toNote(row);
}

/** Every note you wrote (they hold until you remove them) and the seats' newest `limit`, oldest first. */
function notesOf(db: Database, tableId: number, limit: number): NoteRow[] {
  return db
    .prepare("SELECT * FROM notes WHERE table_id = ? AND (seat IS NULL OR id IN (SELECT id FROM notes WHERE table_id = ? AND seat IS NOT NULL ORDER BY id DESC LIMIT ?)) ORDER BY id")
    .all(tableId, tableId, limit) as NoteRow[];
}

export function countNotes(db: Database, tableId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM notes WHERE table_id = ?").get(tableId) as { n: number }).n;
}

/** The notes feed: newest first. `limit` is for the seats' notes; -1 gives them all. */
export function listNotes(db: Database, tableId: number, limit = 50): NoteInfo[] {
  return notesOf(db, tableId, limit).reverse().map(toNote);
}

/** The notes every prompt gets, oldest first: all of yours, and the seats' latest. */
export function latestNotes(db: Database, tableId: number, limit = 10): NoteLine[] {
  return notesOf(db, tableId, limit).map((r) => ({ seat: asSeat(r.seat), taskId: r.task_id, text: r.text, createdAt: r.created_at }));
}
