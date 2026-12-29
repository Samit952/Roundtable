// A project's folder that was moved or renamed: its table keeps its tasks and gets the
// new place. Which folder it is shows in git: only the moved one has the tasks' branches,
// a fresh clone doesn't.
import { existsSync } from "node:fs";
import type { Database } from "better-sqlite3";
import type { TableInfo } from "../../shared/types.js";
import { emptyTable, getTable, listTables, moveTable, projectName, tableAt } from "../db/tables.js";
import { GitError, git, inspectFolder, type RepoInfo } from "./repo.js";

/** The table as the page gets it: with a flag when its folder isn't there anymore. */
export function withFolder(table: TableInfo): TableInfo {
  return existsSync(table.path) ? table : { ...table, folderGone: true };
}

/** Does this repo hold the table's work? "unknown": no task has a branch that would tell. */
async function holdsWork(db: Database, tableId: number, root: string): Promise<"yes" | "no" | "unknown"> {
  const tasks = db.prepare("SELECT branch, state FROM tasks WHERE table_id = ? AND branch IS NOT NULL").all(tableId) as { branch: string; state: string }[];
  const start = db.prepare("SELECT r.base_sha AS sha FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.table_id = ? AND r.base_sha IS NOT NULL ORDER BY r.id DESC LIMIT 1").get(tableId) as { sha: string } | undefined;
  if (start && (await git(["cat-file", "-e", `${start.sha}^{commit}`], { cwd: root })).code !== 0) return "no";
  const refs = await git(["for-each-ref", "--format=%(refname:short)", "refs/heads/rt/", "refs/roundtable/done/"], { cwd: root });
  const here = new Set(refs.stdout.split(/\r?\n/).filter(Boolean).map((r) => r.replace(/^(?:refs\/)?roundtable\/done\//, "")));
  if (tasks.some((t) => here.has(t.branch))) return "yes";
  return tasks.some((t) => t.state !== "done") ? "no" : "unknown";
}

async function move(db: Database, table: TableInfo, info: RepoInfo): Promise<TableInfo> {
  moveTable(db, table.id, info, table.name === projectName(table.path, table.githubRepo) ? projectName(info.root, info.githubRepo) : table.name);
  // The tasks' own folders point at the old place: git writes the new one into them.
  await git(["worktree", "repair"], { cwd: info.root, timeoutMs: 60_000 });
  return getTable(db, table.id) as TableInfo;
}

/** The table whose folder was moved to this new place, already pointed at it. Null when there is none. */
export async function findMoved(db: Database, info: RepoInfo): Promise<TableInfo | null> {
  if (tableAt(db, info.root)) return null;
  for (const table of listTables(db)) {
    if (!existsSync(table.path) && (await holdsWork(db, table.id, info.root)) === "yes") return move(db, table, info);
  }
  return null;
}

/** "Where is it now?": points a table whose folder is gone at its new place. */
export async function moveTo(db: Database, table: TableInfo, folder: string): Promise<TableInfo> {
  if (existsSync(table.path)) throw new GitError(`The project's folder is still at ${table.path}`);
  const found = await inspectFolder(folder);
  if (found.kind === "not-repo") throw new GitError(`${found.path} isn't a git repo, so it can't be this project`);
  const { info } = found;
  const held = await holdsWork(db, table.id, info.root);
  if (held === "no") throw new GitError("That folder doesn't have the branches of this table's tasks, so it's another project or a fresh copy. Pick the folder you moved, or put it back where it was");
  if (held === "unknown" && table.githubRepo && info.githubRepo && table.githubRepo.toLowerCase() !== info.githubRepo.toLowerCase()) {
    throw new GitError(`That folder is ${info.githubRepo} on GitHub, and this table is ${table.githubRepo}`);
  }
  const other = tableAt(db, info.root);
  // Connected at its new place before: that made a second table. It goes when nothing was done with it.
  if (other && !emptyTable(db, other.id)) throw new GitError(`That folder is already connected as "${other.name}", which has tasks or notes of its own`);
  return move(db, table, info);
}
