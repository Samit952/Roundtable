// What a task's whole branch changes, over all its rounds: the "Changes" tab, and what its pull request shows.
import { existsSync } from "node:fs";
import type { Database } from "better-sqlite3";
import type { ChangedFile, TableInfo, TaskChanges } from "../../shared/types.js";
import { listRuns, taskWorktree } from "../db/runs.js";
import { git } from "../git/repo.js";
import { parseNameStatus } from "../git/worktrees.js";
import { comparedWith } from "./context.js";

/** The page lists at most this many files. */
const MAX_LISTED = 500;

/** Every file that differs between the branch and the point where it left the base branch. Null: git can't say (any more). */
async function branchFiles(db: Database, table: TableInfo, taskId: number): Promise<ChangedFile[] | null> {
  const wt = taskWorktree(db, taskId).path;
  const here = wt && existsSync(wt);
  // Once the work is merged its folder is gone, but the project still has the commits.
  const lastHead = here ? null : (db.prepare("SELECT head_sha FROM runs WHERE task_id = ? AND head_sha IS NOT NULL ORDER BY id DESC LIMIT 1").pluck().get(taskId) as string | undefined);
  if (!here && !lastHead) return null;
  const cwd = here ? wt : table.path;
  const head = lastHead ?? "HEAD";
  const from = await comparedWith(db, table, taskId, cwd, head);
  if (!from) return null;
  // Merged with all its commits: then the base branch has them too, and there is nothing left to compare.
  if (!here && (await git(["merge-base", "--is-ancestor", head, from], { cwd })).code === 0) return null;
  const r = await git(["--no-optional-locks", "diff", "--name-status", "-z", "--no-renames", `${from}...${head}`], { cwd, maxOutput: 16_000_000 });
  return r.code === 0 ? parseNameStatus(r.stdout) : null;
}

/** Without the branch: what each run changed, taken together. A file that was changed back is still in it. */
function filesOfRuns(runs: { files: ChangedFile[] }[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const f of runs.flatMap((r) => r.files)) if (!files.has(f.path)) files.set(f.path, f);
  return [...files.values()];
}

export async function taskChanges(db: Database, table: TableInfo, taskId: number): Promise<TaskChanges> {
  const runs = listRuns(db, taskId); // newest first
  const branch = await branchFiles(db, table, taskId).catch(() => null);
  // Work git refused to commit is in the folder, not in the branch yet.
  const held = runs.filter((r) => r.commitError !== null);
  const files = (branch ? filesOfRuns([...held, { files: branch }]) : filesOfRuns(runs)).sort((a, b) => (a.path < b.path ? -1 : 1));
  // Each run lists only its first files, so without the branch the rest is known by number alone.
  const unlisted = Math.max(0, ...(branch ? held : runs).map((r) => r.moreFiles));
  return { files: files.slice(0, MAX_LISTED), more: Math.max(0, files.length - MAX_LISTED) + unlisted, compared: branch !== null, branch: taskWorktree(db, taskId).branch };
}
