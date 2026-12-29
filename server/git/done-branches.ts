// Branches of merged tasks (A12). Each would stay in your branch list for ever, so once
// GitHub has all of it, and the task's folder is gone, the branch is moved to a place of
// Roundtable's own: refs/roundtable/done/rt/1-footer. Its commits stay in the project, and
// a task that is started again gets its branch back.
import { containsCommit } from "./base.js";
import { git } from "./repo.js";

const DONE = "refs/roundtable/done/";

async function commitOf(repo: string, ref: string): Promise<string | null> {
  const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repo });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** Marks a branch as merged, when the merged pull request's last commit holds all of it. False: it stays where it is. */
export async function noteMerged(repo: string, branch: string, prHead: string): Promise<boolean> {
  const tip = /^rt\/\d+-/.test(branch) ? await commitOf(repo, `refs/heads/${branch}`) : null;
  if (!tip || !(await containsCommit(repo, prHead, tip))) return false;
  return (await git(["update-ref", `${DONE}${branch}`, tip], { cwd: repo })).code === 0;
}

/** Takes the marked branches out of the branch list. One that is open in a folder, or has moved on since, stays. */
export async function clearMerged(repo: string): Promise<void> {
  const list = await git(["for-each-ref", "--format=%(objectname) %(refname)", DONE], { cwd: repo });
  for (const line of list.stdout.split(/\r?\n/).filter(Boolean)) {
    const [sha, ref = ""] = line.split(" ");
    const branch = ref.slice(DONE.length);
    // Git itself refuses to delete a branch that is open somewhere.
    if ((await commitOf(repo, `refs/heads/${branch}`)) === sha) await git(["branch", "--quiet", "-D", branch], { cwd: repo });
  }
}

/** Before a task starts again: its branch is back in the list, and no longer marked. */
export async function bringBackBranch(repo: string, branch: string): Promise<void> {
  const sha = await commitOf(repo, `${DONE}${branch}`);
  if (!sha) return;
  if (!(await commitOf(repo, `refs/heads/${branch}`)) && (await git(["update-ref", `refs/heads/${branch}`, sha, ""], { cwd: repo })).code !== 0) return;
  await git(["update-ref", "-d", `${DONE}${branch}`], { cwd: repo });
}

/** Is this the name of a merged task's branch? */
export async function isMergedBranch(repo: string, branch: string): Promise<boolean> {
  return (await commitOf(repo, `${DONE}${branch}`)) !== null;
}
