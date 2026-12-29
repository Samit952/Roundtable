// Queries for tasks and their dependencies (task_deps: "task_id waits for depends_on").
import { readdirSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { outdateChecks } from "./checks.js";
import { AUTOMATIC_SEATS_SQL } from "./runs.js";
import { PR_STATES, SEAT_IDS, TASK_STATES, type Checker, type LimitRule, type PushHold, type SeatId, type TaskInfo, type TaskResult, type TaskState } from "../../shared/types.js";
import { asLimitRule } from "./tables.js";
import { redactSecrets } from "../secrets.js";
import { cutTo } from "../../shared/text.js";
import { isDifficulty, isEffort, isTaskKind, type Difficulty, type Effort, type TaskKind } from "../../shared/models.js";

type TaskRow = {
  id: number;
  table_id: number;
  title: string;
  details: string;
  seat: string | null;
  why_this_seat: string | null;
  kind: string | null;
  difficulty: string | null;
  model: string | null;
  effort: string | null;
  state: string;
  acceptance: string;
  round: number;
  branch: string | null;
  base_branch: string | null;
  pr_url: string | null;
  pr_state: string | null;
  pr_base: string | null;
  push_hold: string | null;
  issue_url: string | null;
  chair_fills: number;
  queued: number;
  plan_id: number | null;
  checker: string | null;
  limit_fallback: string | null;
  run_id: number | null;
  running: number;
  result: string | null;
  changed: number;
  uncommitted: number;
  from_issue: number;
  created_at: string;
  updated_at: string;
};

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function asSeat(s: string | null): SeatId | null {
  return s !== null && (SEAT_IDS as readonly string[]).includes(s) ? (s as SeatId) : null;
}

function asState(s: string): TaskState {
  return (TASK_STATES as readonly string[]).includes(s) ? (s as TaskState) : "todo";
}

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseHold(json: string | null): PushHold | null {
  try {
    const v = json ? (JSON.parse(json) as Partial<PushHold>) : null;
    return v && typeof v.key === "string" && Array.isArray(v.items) ? { key: v.key, items: v.items } : null;
  } catch {
    return null;
  }
}

const TASK_RESULTS: readonly string[] = ["pr", "pushed", "local", "nothing"] satisfies TaskResult[];

/** A task finished before results were saved, or moved to Review by hand: the files its runs changed tell a branch from an answer. */
function resultOf(row: TaskRow): TaskResult | null {
  if (row.state !== "review" && row.state !== "done") return null;
  if (row.pr_url) return "pr";
  if (row.result !== null && row.result !== "pr" && TASK_RESULTS.includes(row.result)) return row.result as TaskResult;
  return row.branch !== null && row.changed === 1 ? "local" : "nothing";
}

function toInfo(row: TaskRow, deps: number[]): TaskInfo {
  return {
    id: row.id,
    tableId: row.table_id,
    title: row.title,
    details: row.details,
    seat: asSeat(row.seat),
    whyThisSeat: row.why_this_seat,
    kind: isTaskKind(row.kind) ? row.kind : null,
    difficulty: isDifficulty(row.difficulty) ? row.difficulty : null,
    model: row.model || null,
    effort: isEffort(row.effort) ? row.effort : null,
    state: asState(row.state),
    acceptance: parseList(row.acceptance),
    dependsOn: deps,
    round: row.round,
    branch: row.branch,
    baseBranch: row.base_branch ?? null,
    prUrl: row.pr_url,
    prState: row.pr_url ? (PR_STATES.find((s) => s === row.pr_state) ?? null) : null,
    prBase: row.pr_url ? row.pr_base : null,
    result: resultOf(row),
    pushHold: parseHold(row.push_hold),
    uncommitted: row.uncommitted === 1,
    issueUrl: row.issue_url ?? null,
    fromIssue: row.from_issue === 1,
    chairFills: row.chair_fills === 1,
    queued: row.queued === 1,
    planId: row.plan_id,
    checker: row.checker === "chair" || row.checker === "me" ? row.checker : null,
    limitFallback: asLimitRule(row.limit_fallback),
    runId: row.run_id,
    running: row.running === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Task columns plus its latest run and whether a run is going. */
const SELECT_TASK = `SELECT t.*,
  (SELECT MAX(r.id) FROM runs r WHERE r.task_id = t.id) AS run_id,
  EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.status = 'running' AND r.seat IN ${AUTOMATIC_SEATS_SQL}) AS running,
  EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.files <> '[]') AS changed,
  EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id AND r.commit_error IS NOT NULL) AS uncommitted,
  EXISTS (SELECT 1 FROM issue_links l WHERE l.table_id = t.table_id AND l.task_id = t.id AND l.imported = 1) AS from_issue
  FROM tasks t`;

function depsOf(db: Database, taskId: number): number[] {
  const rows = db.prepare("SELECT depends_on FROM task_deps WHERE task_id = ? ORDER BY depends_on").all(taskId) as {
    depends_on: number;
  }[];
  return rows.map((r) => r.depends_on);
}

export function listTasks(db: Database, tableId: number): TaskInfo[] {
  const rows = db.prepare(`${SELECT_TASK} WHERE t.table_id = ? ORDER BY t.id`).all(tableId) as TaskRow[];
  const depRows = db
    .prepare(
      "SELECT d.task_id, d.depends_on FROM task_deps d JOIN tasks t ON t.id = d.task_id WHERE t.table_id = ? ORDER BY d.depends_on",
    )
    .all(tableId) as { task_id: number; depends_on: number }[];
  const deps = new Map<number, number[]>();
  for (const d of depRows) deps.set(d.task_id, [...(deps.get(d.task_id) ?? []), d.depends_on]);
  return rows.map((r) => toInfo(r, deps.get(r.id) ?? []));
}

export function getTask(db: Database, id: number): TaskInfo | null {
  const row = db.prepare(`${SELECT_TASK} WHERE t.id = ?`).get(id) as TaskRow | undefined;
  return row ? toInfo(row, depsOf(db, row.id)) : null;
}

function setDeps(db: Database, taskId: number, dependsOn: number[]): void {
  db.prepare("DELETE FROM task_deps WHERE task_id = ?").run(taskId);
  const insert = db.prepare("INSERT INTO task_deps (task_id, depends_on) VALUES (?, ?)");
  for (const dep of new Set(dependsOn)) insert.run(taskId, dep);
}

export type NewTask = {
  tableId: number;
  title: string;
  details: string;
  seat: SeatId | null;
  acceptance: string[];
  dependsOn: number[];
  chairFills?: boolean | undefined;
  kind?: TaskKind | null | undefined;
  difficulty?: Difficulty | null | undefined;
  model?: string | null | undefined;
  effort?: Effort | null | undefined;
};

/** A title goes into issues, pull requests, commits, branch names and phone pushes, so it never holds a key (A14 rule 6). */
export function cleanTitle(title: string): string {
  const clean = redactSecrets(title);
  return clean === title ? title : cutTo(clean, 200);
}

/** The next task number. Never one that was used before, also when that task is deleted. */
function nextNumber(db: Database): number {
  db.prepare("UPDATE task_numbers SET last = MAX(last, COALESCE((SELECT MAX(id) FROM tasks), 0)) + 1").run();
  return (db.prepare("SELECT last FROM task_numbers").get() as { last: number }).last;
}

/**
 * Counts numbers whose task folders are still on disk as used: tasks deleted before
 * task_numbers existed, or made with a database that is gone.
 */
export function countTaskFolders(db: Database, dataDir: string): void {
  const names = (dir: string) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  const root = path.join(dataDir, "worktrees");
  const used = names(root).flatMap((table) => names(path.join(root, table)).map((f) => Number(/^task-(\d{1,9})/.exec(f)?.[1] ?? 0)));
  db.prepare("UPDATE task_numbers SET last = MAX(last, ?)").run(used.reduce((a, b) => Math.max(a, b), 0));
}

export function createTask(db: Database, t: NewTask): TaskInfo {
  const title = cleanTitle(t.title);
  // What you typed isn't lost: the task on this computer keeps it in its details.
  const details = title !== t.title && !t.details.trim() ? t.title : t.details;
  const id = db.transaction(() => {
    const res = db
      .prepare("INSERT INTO tasks (id, table_id, title, details, seat, acceptance, chair_fills, kind, difficulty, model, effort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(nextNumber(db), t.tableId, title, details, t.seat, JSON.stringify(t.acceptance), t.chairFills ? 1 : 0, t.kind ?? null, t.difficulty ?? null, t.model ?? null, t.effort ?? null);
    const taskId = Number(res.lastInsertRowid);
    setDeps(db, taskId, t.dependsOn);
    return taskId;
  })();
  const task = getTask(db, id);
  if (!task) throw new Error("Task vanished right after insert");
  return task;
}

export type TaskPatch = {
  title?: string | undefined;
  details?: string | undefined;
  seat?: SeatId | null | undefined;
  acceptance?: string[] | undefined;
  dependsOn?: number[] | undefined;
  state?: TaskState | undefined;
  chairFills?: boolean | undefined;
  checker?: Checker | null | undefined;
  limitFallback?: LimitRule | null | undefined;
  queued?: boolean | undefined;
  kind?: TaskKind | null | undefined;
  difficulty?: Difficulty | null | undefined;
  model?: string | null | undefined;
  effort?: Effort | null | undefined;
};

/** Applies a patch (already validated) and bumps updated_at. Returns null if the task doesn't exist. */
export function updateTask(db: Database, id: number, patch: TaskPatch): TaskInfo | null {
  const before = getTask(db, id);
  if (!before) return null;
  const textChanged =
    (patch.title !== undefined && patch.title !== before.title) ||
    (patch.details !== undefined && patch.details !== before.details) ||
    (patch.acceptance !== undefined && JSON.stringify(patch.acceptance) !== JSON.stringify(before.acceptance));
  // Moving finished work on by hand is an approval too.
  const accepted = before.state === "needs_you" && (patch.state === "review" || patch.state === "done");
  db.transaction(() => {
    if (textChanged) outdateChecks(db, id, "all");
    else if (accepted) outdateChecks(db, id, "chair");
    const sets: string[] = [`updated_at = ${NOW}`];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    const title = patch.title === undefined ? undefined : cleanTitle(patch.title);
    if (title !== undefined) set("title", title);
    // As in createTask: the details keep what you typed when the title can't.
    if (title !== patch.title && !(patch.details ?? before.details).trim()) set("details", patch.title);
    else if (patch.details !== undefined) set("details", patch.details);
    if (patch.seat !== undefined) set("seat", patch.seat);
    // The reason praises the AI it was given for.
    if (patch.seat !== undefined && patch.seat !== before.seat) set("why_this_seat", null);
    if (patch.acceptance !== undefined) set("acceptance", JSON.stringify(patch.acceptance));
    if (patch.state !== undefined) {
      set("state", patch.state);
      // You decided where it goes, so no check waits any more.
      set("check_later", null);
    }
    if (patch.chairFills !== undefined) set("chair_fills", patch.chairFills ? 1 : 0);
    if (patch.checker !== undefined) set("checker", patch.checker);
    if (patch.limitFallback !== undefined) set("limit_fallback", patch.limitFallback);
    if (patch.queued !== undefined) set("queued", patch.queued ? 1 : 0);
    if (patch.kind !== undefined) set("kind", patch.kind);
    if (patch.difficulty !== undefined) set("difficulty", patch.difficulty);
    if (patch.model !== undefined) set("model", patch.model);
    if (patch.effort !== undefined) set("effort", patch.effort);
    db.prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
    if (patch.dependsOn !== undefined) setDeps(db, id, patch.dependsOn);
  })();
  return getTask(db, id);
}

/** Deletes a task. Its dependency rows (both directions) go with it (ON DELETE CASCADE). */
export function deleteTask(db: Database, id: number): boolean {
  return db.transaction(() => {
    // Its GitHub issue stays known (never imported back), but no longer points at a task id that could be reused.
    db.prepare("UPDATE issue_links SET task_id = NULL WHERE task_id = ?").run(id);
    return db.prepare("DELETE FROM tasks WHERE id = ?").run(id).changes > 0;
  })();
}

/**
 * Would giving `taskId` these dependencies make a loop? Walks from each new
 * dependency through the existing edges; reaching `taskId` means a cycle.
 */
export function wouldCycle(db: Database, taskId: number, dependsOn: number[]): boolean {
  const next = db.prepare("SELECT depends_on FROM task_deps WHERE task_id = ?");
  const seen = new Set<number>();
  const stack = [...dependsOn];
  while (stack.length > 0) {
    const cur = stack.pop() as number;
    if (cur === taskId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const r of next.all(cur) as { depends_on: number }[]) stack.push(r.depends_on);
  }
  return false;
}

/** The tasks it waits for that aren't done yet. */
export function openDependencies(db: Database, taskId: number): number[] {
  const rows = db.prepare("SELECT d.depends_on AS id FROM task_deps d JOIN tasks t ON t.id = d.depends_on WHERE d.task_id = ? AND t.state <> 'done' ORDER BY d.depends_on").all(taskId) as { id: number }[];
  return rows.map((r) => r.id);
}

/** Ids from `ids` that are not tasks of this table. */
export function foreignTaskIds(db: Database, tableId: number, ids: number[]): number[] {
  const own = db.prepare("SELECT 1 FROM tasks WHERE id = ? AND table_id = ?");
  return ids.filter((id) => own.get(id, tableId) === undefined);
}
