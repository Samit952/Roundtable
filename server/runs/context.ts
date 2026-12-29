// CONTEXT.md (A9), built in one place for every seat. It is a snapshot taken
// when the run starts.
import { existsSync } from "node:fs";
import type { Database } from "better-sqlite3";
import type { TableInfo, TaskInfo, TaskState } from "../../shared/types.js";
import { latestNotes, taskWorktree } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import { baseRef } from "../git/base.js";
import { GitError, git, gitSaid } from "../git/repo.js";
import { RT_DIR, parsePorcelainZ } from "../git/worktrees.js";
import { contextMarkdown, type BusyTask } from "./task-files.js";

/** Files named per busy task in CONTEXT.md. A file that isn't named isn't left alone, so this only stops a runaway list. */
const MAX_FILES = 300;
const GIT_TIMEOUT = 10_000;

/**
 * What a task's branch is changing right now: its commits since it left `base` (the base
 * branch, so what was merged in from there isn't the task's), plus anything uncommitted.
 * `--no-optional-locks` keeps git from taking the index lock in a worktree a seat is busy in.
 * Throws when git can't say: that isn't the same as nothing.
 */
export async function touchedFiles(worktree: string, base: string | null): Promise<string[]> {
  const names = async (args: string[]) => {
    const r = await git(["--no-optional-locks", "diff", "--name-only", "-z", "--no-renames", ...args], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
    if (r.code !== 0) throw new GitError(gitSaid(r));
    return r.stdout.split("\0").filter(Boolean);
  };
  const found = new Set<string>(base ? await names([`${base}...HEAD`]) : []);
  const status = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (status.code !== 0) throw new GitError(gitSaid(status));
  // While a merge is open, everything it brought in shows as changed: only what differs from it is the task's.
  const merging = await git(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  const own = merging.code === 0 ? new Set(await names(["MERGE_HEAD"])) : null;
  const untracked = new Set(own ? status.stdout.split("\0").filter((l) => l.startsWith("?? ")).map((l) => l.slice(3)) : []);
  for (const f of parsePorcelainZ(status.stdout)) if (!own || own.has(f) || untracked.has(f)) found.add(f);
  return [...found].filter((f) => !f.startsWith(`${RT_DIR}/`)).sort();
}

/** Where a task's branch started: the commit its first run began from. */
function branchStart(db: Database, taskId: number): string | null {
  const row = db.prepare("SELECT base_sha FROM runs WHERE task_id = ? AND base_sha IS NOT NULL ORDER BY id LIMIT 1").get(taskId) as
    | { base_sha: string }
    | undefined;
  return row?.base_sha ?? null;
}

/** What a task's branch is compared with: the base branch, or (when git doesn't know that one) where the branch started. */
export async function comparedWith(db: Database, table: TableInfo, taskId: number, worktree: string, head = "HEAD"): Promise<string | null> {
  const ref = await baseRef(worktree, getTask(db, taskId)?.baseBranch ?? table.baseBranch);
  const known = await git(["merge-base", ref, head], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  return known.code === 0 ? ref : branchStart(db, taskId);
}

/** States whose branch is finished but not merged yet: its changes reach the base branch soon. */
const WAITING_TO_MERGE = new Set(["checking", "needs_you", "review"]);

/** States of a task that stopped halfway: what it changed so far is still on its branch. */
const PAUSED: Partial<Record<TaskState, "limit" | "failed">> = { waiting_for_limit: "limit", failed: "failed" };

/** The other tasks with unmerged work: in Working, finished but not merged yet, or stopped halfway. */
function othersWithWork(db: Database, table: TableInfo, taskId: number): TaskInfo[] {
  return listTasks(db, table.id).filter((t) => t.id !== taskId && (t.state === "working" || t.state === "todo" || WAITING_TO_MERGE.has(t.state) || PAUSED[t.state]));
}

/** othersWithWork for CONTEXT.md, each with the files it is changing. One that hasn't started, or stopped before it changed anything, is left out. */
async function busyTasks(db: Database, table: TableInfo, taskId: number): Promise<BusyTask[]> {
  const others = othersWithWork(db, table, taskId).filter((t) => t.branch && ((t.state !== "todo" && !PAUSED[t.state]) || taskWorktree(db, t.id).path));
  const busy = await Promise.all(
    others.map(async (t): Promise<BusyTask> => {
      const paused = PAUSED[t.state];
      const base: BusyTask = { id: t.id, title: t.title, seat: t.seat, branch: t.branch, ...(WAITING_TO_MERGE.has(t.state) ? { waitingToMerge: true } : {}), ...(paused ? { paused } : {}) };
      const wt = taskWorktree(db, t.id).path;
      if (!wt) return base;
      const all = await touchedFiles(wt, await comparedWith(db, table, t.id, wt)).catch(() => null);
      if (all === null) return base;
      return { ...base, files: all.slice(0, MAX_FILES), moreFiles: Math.max(0, all.length - MAX_FILES) };
    }),
  );
  return busy.filter((t) => !t.paused || (t.files?.length ?? 0) > 0);
}

/** CONTEXT.md for one task: seat roles, who else is working and on which files, and the latest notes. */
export async function buildContext(db: Database, tableId: number, taskId: number): Promise<string> {
  const table = getTable(db, tableId);
  if (!table) throw new Error("The table was deleted");
  const busy = await busyTasks(db, table, taskId);
  return contextMarkdown({ table, taskId, notes: latestNotes(db, tableId), busy });
}

/**
 * Is `said` (a file or a folder a seat named) among these files? Capitals don't matter:
 * Windows takes src/app.tsx and src/App.tsx for the same file, and seats mix them up.
 */
export function namesOneOf(said: string, files: Iterable<string>): boolean {
  const want = said.toLowerCase();
  for (const f of files) {
    const file = f.toLowerCase();
    if (file === want || file.startsWith(`${want}/`)) return true;
  }
  return false;
}

/**
 * Which other unmerged tasks are changing each path (A waits for B, file by file).
 * Tasks in Working, To do with a worktree, finished but not merged yet, or stopped halfway.
 * When git can't say what a task changed, it may be any of them: waiting for it is safe, a guess isn't.
 */
export async function fileOwners(db: Database, table: TableInfo, taskId: number, paths: string[]): Promise<Map<string, number[]>> {
  const owners = new Map<string, number[]>(paths.map((p) => [p, []]));
  for (const t of othersWithWork(db, table, taskId)) {
    const wt = taskWorktree(db, t.id).path;
    if (!wt || !existsSync(wt)) continue;
    const look = async () => touchedFiles(wt, await comparedWith(db, table, t.id, wt));
    const files = await look().catch(look).catch(() => null);
    for (const p of paths) if (files === null || namesOneOf(p, files)) owners.get(p)?.push(t.id);
  }
  return owners;
}
