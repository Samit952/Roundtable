// Questions about a task's branch and the base branch it will be merged into (A12):
// has the base moved, does a commit hold it already, and is what sits on top of a
// checked commit only the base. Nothing here pushes.
import { fetchBranch, git, gitSaid } from "./repo.js";
import { takeSubmodulesAlong } from "./submodules.js";

const SHA = /^[0-9a-f]{40,64}$/i;

/**
 * What a task's branch is compared with: the base branch on the remote when there is a copy
 * of it here, else the local one. The full name, because a tag can have the same short one.
 */
export async function baseRef(cwd: string, baseBranch: string): Promise<string> {
  const remote = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${baseBranch}^{commit}`], { cwd });
  // 1: it isn't there. When git gave no answer, the next command with this name says so.
  return remote.code === 1 ? `refs/heads/${baseBranch}` : `refs/remotes/origin/${baseBranch}`;
}

/** origin/main or main: how the log names it. */
export const refName = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, "");

/** Fetches the base branch and says where it is now. `cwd` is any worktree of the repo. */
export async function fetchBase(cwd: string, baseBranch: string): Promise<{ sha: string } | { error: string }> {
  const fetched = await fetchBranch(cwd, baseBranch);
  if (fetched.code !== 0) return { error: gitSaid(fetched).replace(/\.$/, "") || "git fetch failed" };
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

/**
 * How many of a branch's own commits (not merges of the base) are missing from `from`,
 * the commit its pull request was merged at. Null when git can't tell.
 */
export async function commitsNotIn(cwd: string, branch: string, from: string, baseBranch: string): Promise<number | null> {
  const r = await git(["rev-list", "--no-merges", "--count", branch, `^${from}`, `^refs/remotes/origin/${baseBranch}`], { cwd });
  const n = Number(r.stdout.trim());
  return r.code === 0 && r.stdout.trim() !== "" && Number.isInteger(n) ? n : null;
}

/** Makes sure a pull request's last commit is in this repo, also when it was pushed from somewhere else. */
export async function fetchPrHead(cwd: string, number: number, sha: string): Promise<boolean> {
  const here = async () => (await git(["cat-file", "-e", `${sha}^{commit}`], { cwd })).code === 0;
  if (await here()) return true;
  await git(["fetch", "origin", `refs/pull/${number}/head`], { cwd, timeoutMs: 2 * 60_000 });
  return here();
}

/**
 * The commit to merge into a branch whose pull request is in the base already. A squash
 * merge puts the branch's work on the base as one new commit that git can't connect to
 * the branch, so merging the base as it is would conflict with the branch's own work.
 * This makes a commit with exactly the base's files that comes after both the base and
 * the merged commit: git then sees only what is new on each side. Null when that fails.
 */
export async function baseAfterMergedPr(worktree: string, baseBranch: string, mergedHead: string): Promise<string | null> {
  const base = `refs/remotes/origin/${baseBranch}`;
  const r = await git(["commit-tree", `${base}^{tree}`, "-p", mergedHead, "-p", base, "-m", `Bring in ${baseBranch} after the pull request was merged`], { cwd: worktree });
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

/** The files that changed on `base` since it and `from` were the same. Empty when git can't tell. */
export async function filesOnBase(worktree: string, from: string, base: string): Promise<string[]> {
  const r = await git(["diff", "--name-only", "-z", "--no-renames", `${from}...${base}`], { cwd: worktree, timeoutMs: 60_000, maxOutput: 16_000_000 });
  return r.code === 0 ? r.stdout.split("\0").filter(Boolean) : [];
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
  return (await takeSubmodulesAlong(worktree, () => git(["reset", "--hard", "--quiet", commit], { cwd: worktree, timeoutMs: 60_000 }))).code === 0;
}

/** Undoes a merge that stopped on conflicts: the worktree is as it was before it. */
export async function abortMerge(worktree: string): Promise<void> {
  await takeSubmodulesAlong(worktree, () => git(["merge", "--abort"], { cwd: worktree, timeoutMs: 60_000 }));
}

/** Do two commits hold exactly the same files? */
export async function sameFiles(cwd: string, a: string, b: string): Promise<boolean> {
  return (await git(["diff", "--quiet", "--no-ext-diff", a, b], { cwd })).code === 0;
}
