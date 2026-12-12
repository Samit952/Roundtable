// CONTEXT.md (A9), built in one place for every seat. It is a snapshot taken
// when the run starts.
import type { Database } from "better-sqlite3";
import { latestNotes, taskWorktree } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { listTasks } from "../db/tasks.js";
import { git } from "../git/repo.js";
import { RT_DIR } from "../git/worktrees.js";
import { contextMarkdown, type BusyTask } from "./task-files.js";

/** Files named per busy task in CONTEXT.md. */
const MAX_FILES = 10;
const GIT_TIMEOUT = 10_000;

/** Paths from `git status --porcelain -z`. A rename lists the new path (the old one follows it and is skipped). */
export function parsePorcelainZ(output: string): string[] {
  const parts = output.split("\0");
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? "";
    if (entry.length < 4) continue;
    const x = entry.charAt(0);
    files.push(entry.slice(3));
    if (x === "R" || x === "C") i += 1;
  }
  return files;
}

/**
 * What a task's branch is changing right now: committed since `baseSha`, plus
 * anything uncommitted. `--no-optional-locks` keeps git from taking the index
 * lock in a worktree a seat is busy in.
 */
export async function touchedFiles(worktree: string, baseSha: string | null): Promise<string[]> {
  const found = new Set<string>();
  if (baseSha) {
    const diff = await git(["--no-optional-locks", "diff", "--name-only", "-z", "--no-renames", baseSha, "HEAD"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
    if (diff.code === 0) for (const f of diff.stdout.split("\0")) if (f) found.add(f);
  }
  const status = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (status.code === 0) for (const f of parsePorcelainZ(status.stdout)) found.add(f);
  return [...found].filter((f) => !f.startsWith(`${RT_DIR}/`)).sort();
}

/** Where a task's branch started: the commit its first run began from. */
function branchStart(db: Database, taskId: number): string | null {
  const row = db.prepare("SELECT base_sha FROM runs WHERE task_id = ? AND base_sha IS NOT NULL ORDER BY id LIMIT 1").get(taskId) as
    | { base_sha: string }
    | undefined;
  return row?.base_sha ?? null;
}

/** States whose branch is finished but not merged yet: its changes reach the base branch soon. */
const WAITING_TO_MERGE = new Set(["checking", "needs_you", "review"]);

/** The other tasks in Working, and finished ones not merged yet, each with the files it is changing. */
async function busyTasks(db: Database, tableId: number, taskId: number): Promise<BusyTask[]> {
  const working = listTasks(db, tableId).filter((t) => t.id !== taskId && t.branch && (t.state === "working" || t.state === "todo" || WAITING_TO_MERGE.has(t.state)) && (t.state !== "todo" || taskWorktree(db, t.id).path));
  return Promise.all(
    working.map(async (t): Promise<BusyTask> => {
      const base: BusyTask = { id: t.id, title: t.title, seat: t.seat, branch: t.branch, ...(WAITING_TO_MERGE.has(t.state) ? { waitingToMerge: true } : {}) };
      const wt = taskWorktree(db, t.id).path;
      if (!wt) return base;
      const all = await touchedFiles(wt, branchStart(db, t.id)).catch(() => null);
      if (all === null) return base;
      return { ...base, files: all.slice(0, MAX_FILES), moreFiles: Math.max(0, all.length - MAX_FILES) };
    }),
  );
}

/** CONTEXT.md for one task: seat roles, who else is working and on which files, and the latest notes. */
export async function buildContext(db: Database, tableId: number, taskId: number): Promise<string> {
  const table = getTable(db, tableId);
  if (!table) throw new Error("The table was deleted");
  const busy = await busyTasks(db, tableId, taskId);
  return contextMarkdown({ table, taskId, notes: latestNotes(db, tableId), busy });
}

/**
 * Which other unmerged tasks are changing each path (A waits for B, file by file).
 * Tasks in Working, To do with a worktree, or finished but not merged yet.
 */
export async function fileOwners(db: Database, tableId: number, taskId: number, paths: string[]): Promise<Map<string, number[]>> {
  const owners = new Map<string, number[]>(paths.map((p) => [p, []]));
  const others = listTasks(db, tableId).filter((t) => t.id !== taskId && (t.state === "working" || t.state === "todo" || WAITING_TO_MERGE.has(t.state)));
  for (const t of others) {
    const wt = taskWorktree(db, t.id).path;
    if (!wt) continue;
    const files = new Set(await touchedFiles(wt, branchStart(db, t.id)).catch(() => []));
    for (const p of paths) if (files.has(p)) owners.get(p)?.push(t.id);
  }
  return owners;
}
