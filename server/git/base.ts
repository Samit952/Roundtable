// Questions about a task's branch and the base branch it will be merged into (A12):
// has the base moved, does a commit hold it already, and is what sits on top of a
// checked commit only the base. Nothing here pushes.
import { git } from "./repo.js";

const SHA = /^[0-9a-f]{40,64}$/i;

/** Fetches the base branch and says where it is now. `cwd` is any worktree of the repo. */
export async function fetchBase(cwd: string, baseBranch: string): Promise<{ sha: string } | { error: string }> {
  const fetched = await git(["fetch", "origin", baseBranch], { cwd, timeoutMs: 2 * 60_000 });
  if (fetched.code !== 0) return { error: fetched.timedOut ? "timed out" : (fetched.error ?? fetched.stderr.trim().split(/\r?\n/).slice(-1)[0] ?? "git fetch failed") };
  const at = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${baseBranch}^{commit}`], { cwd });
  const sha = at.stdout.trim();
  return at.code === 0 && SHA.test(sha) ? { sha } : { error: `origin has no ${baseBranch}` };
}

/** Does `commit` hold everything in `older`? False too when git can't tell (a commit that isn't here). */
export async function containsCommit(cwd: string, commit: string, older: string): Promise<boolean> {
  return (await git(["merge-base", "--is-ancestor", older, commit], { cwd })).code === 0;
}

/** Is everything on top of `from` in this worktree a merge of the base branch, or nothing at all? What `known` holds doesn't count. */
export async function onlyBaseMerges(worktree: string, from: string, baseBranch: string, known: string | null = null): Promise<boolean> {
  if (!(await containsCommit(worktree, "HEAD", from))) return false;
  const own = await git(["rev-list", "--no-merges", "--count", `${from}..HEAD`, `^refs/remotes/origin/${baseBranch}`, ...(known ? [`^${known}`] : [])], { cwd: worktree });
  return own.code === 0 && own.stdout.trim() === "0";
}

/** Did any of these files change between two commits? */
export async function changedBetween(worktree: string, from: string, to: string, files: string[]): Promise<boolean> {
  return (await git(["diff", "--quiet", from, to, "--", ...files], { cwd: worktree })).code === 1;
}

/**
 * Puts tracked files back to `commit`. Only for a worktree that had no uncommitted
 * changes before Roundtable's own step (a base merge, the check command) began.
 */
export async function resetTracked(worktree: string, commit: string): Promise<boolean> {
  return (await git(["reset", "--hard", "--quiet", commit], { cwd: worktree, timeoutMs: 60_000 })).code === 0;
}

/** Undoes a merge that stopped on conflicts: the worktree is as it was before it. */
export async function abortMerge(worktree: string): Promise<void> {
  await git(["merge", "--abort"], { cwd: worktree, timeoutMs: 60_000 });
}

/** Do two commits hold exactly the same files? */
export async function sameFiles(cwd: string, a: string, b: string): Promise<boolean> {
  return (await git(["diff", "--quiet", "--no-ext-diff", a, b], { cwd })).code === 0;
}
