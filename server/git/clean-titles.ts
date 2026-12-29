// Titles are cleaned when a task is saved (A14 rule 6). Tasks saved by an older
// version, or before a new pattern was added, are cleaned once at startup, with
// a branch that was named after the old title and never left this computer.
import { existsSync } from "node:fs";
import type { Database } from "better-sqlite3";
import { cleanTitle } from "../db/tasks.js";
import { git } from "./repo.js";
import { branchName } from "./worktrees.js";

type Row = { id: number; title: string; details: string; branch: string | null; pr_url: string | null; path: string };

async function has(repo: string, ref: string): Promise<boolean> {
  return (await git(["rev-parse", "--verify", "--quiet", ref], { cwd: repo })).code === 0;
}

/** The branch the task goes on with: renamed when it can be, else the one it has. */
async function renamedBranch(row: Row, title: string): Promise<string | null> {
  const from = row.branch;
  if (!from || row.pr_url || from !== branchName(row.id, row.title) || !existsSync(row.path)) return from;
  const to = branchName(row.id, title);
  // On GitHub already: a second name there would only add a copy.
  if (await has(row.path, `refs/remotes/origin/${from}`)) return from;
  if (!(await has(row.path, `refs/heads/${from}`))) return to;
  const r = await git(["branch", "-m", from, to], { cwd: row.path });
  return r.code === 0 ? to : from;
}

/** Cleans the titles of saved tasks. Returns how many changed. */
export async function cleanOldTitles(db: Database): Promise<number> {
  const rows = db.prepare("SELECT t.id, t.title, t.details, t.branch, t.pr_url, b.path FROM tasks t JOIN tables b ON b.id = t.table_id").all() as Row[];
  let changed = 0;
  for (const row of rows) {
    const title = cleanTitle(row.title);
    if (title === row.title) continue;
    const branch = await renamedBranch(row, title);
    db.transaction(() => {
      db.prepare("UPDATE tasks SET title = ?, details = ?, branch = ? WHERE id = ?").run(title, row.details.trim() ? row.details : row.title, branch, row.id);
      if (branch !== row.branch) db.prepare("UPDATE runs SET branch = ? WHERE task_id = ? AND branch = ?").run(branch, row.id, row.branch);
    })();
    changed++;
  }
  return changed;
}
