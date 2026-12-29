// The task's own branch on GitHub can move without Roundtable: "Update branch", an
// edit or a conflict fixed on the website. Those commits are merged into the worktree
// before the next round and before every push. Nothing is ever forced over them.
import type { RunResult } from "../system/which.js";
import { abortMerge } from "./base.js";
import { MERGE_SETTINGS, mergeHead, noteConflicts, type Conflict } from "./conflict-files.js";
import { fetchBranch, git, gitSaid, gitReason } from "./repo.js";
import { takeSubmodulesAlong } from "./submodules.js";

export type OwnBranch = {
  /** "same": nothing new there. "merged": brought in. "conflicts": the merge is open, with markers in `files`. "failed": nothing changed. */
  outcome: "same" | "merged" | "conflicts" | "failed";
  files: string[];
  conflicts: Conflict[];
  message: string;
};

/** Without the full stop: the sentence around it has its own. */
const said = (r: RunResult) => gitSaid(r).replace(/\.$/, "");

/** Has this branch been on the remote? */
export async function wasPushed(worktree: string, branch: string): Promise<boolean> {
  return (await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], { cwd: worktree })).code === 0;
}

/** Is the merge that is open here one of what was added to this branch on GitHub, not of the base? GitHub sees no conflict then. */
export async function mergesOwnBranch(worktree: string, branch: string): Promise<boolean> {
  const [head, own] = await Promise.all([mergeHead(worktree), git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], { cwd: worktree })]);
  return head !== null && own.stdout.trim() === head;
}

/** What the remote has of this branch now, for a clone that doesn't keep a copy of every branch by itself. */
export async function notePushed(worktree: string, branch: string, sha: string): Promise<void> {
  await git(["update-ref", "-m", "roundtable: on the remote", `refs/remotes/origin/${branch}`, sha], { cwd: worktree });
}

/** Does `sha` hold the worktree's commits under new numbers? "Update with rebase" on GitHub makes such copies. */
async function holdsCopies(worktree: string, sha: string): Promise<boolean> {
  const count = async (...args: string[]) => {
    const r = await git(["rev-list", "--count", "--no-merges", "--right-only", ...args, `HEAD...${sha}`], { cwd: worktree, timeoutMs: 60_000 });
    return r.code === 0 ? Number(r.stdout.trim()) : NaN;
  };
  return (await count()) > (await count("--cherry-pick"));
}

/**
 * Commits of `sha` that are copies of what was pushed from here and isn't in the folder
 * anymore: "Update with rebase" on GitHub, and a seat that rewrote the same commits.
 */
async function copiesOfPushed(worktree: string, branch: string, sha: string): Promise<string[]> {
  const lines = async (...args: string[]) => (await git(args, { cwd: worktree, timeoutMs: 60_000 })).stdout.split(/\r?\n/).filter(Boolean);
  const log = await lines("reflog", "show", "--format=%H %gs", `refs/remotes/origin/${branch}`);
  const pushed = new Set(log.filter((l) => /^\S+ (?:update by push|roundtable: on the remote)/.test(l)).map((l) => l.slice(0, l.indexOf(" "))));
  for (const p of [...pushed].slice(0, 10)) {
    if (p === sha || (await git(["merge-base", "--is-ancestor", p, "HEAD"], { cwd: worktree })).code === 0) continue;
    const copies = (await lines("rev-list", "--right-only", "--cherry-mark", "--no-merges", `${p}...${sha}`)).filter((l) => l.startsWith("="));
    if (copies.length > 0) return copies.map((l) => l.slice(1));
  }
  return [];
}

/** What git's log of a folder or a branch says about a commit that was made there, by the seat or by Roundtable (before-push.ts). */
const MADE_HERE = /^\S+ (?:roundtable: one commit|commit|cherry-pick|revert|am|merge(?!.*: Fast-forward)|rebase(?! \((?:start|finish|abort)\)|: checkout))/;

/**
 * The seat can rewrite commits that are on GitHub already (an amend, a rebase). Its version
 * then goes on top of the old one: a merge commit that keeps the seat's files as they are,
 * so the push needs no force. Only commits made by this task count, so nothing that was
 * added on GitHub is ever taken for old. Returns a line for the log, or null.
 */
async function onTopOfRewritten(worktree: string, branch: string, sha: string, base: string, copies: string[]): Promise<string | null> {
  const lines = async (...args: string[]) => (await git(args, { cwd: worktree, timeoutMs: 60_000 })).stdout.split(/\r?\n/).filter(Boolean);
  // Commits made in this folder, or on this branch in a folder it had before. One it only moved to (a fast-forward, taken back later) is somebody else's.
  const made = [...(await lines("reflog", "show", "--format=%H %gs", "HEAD")), ...(await lines("reflog", "show", "--format=%H %gs", `refs/heads/${branch}`))];
  const was = new Set([...copies, ...made.filter((l) => MADE_HERE.test(l)).map((l) => l.slice(0, l.indexOf(" ")))]);
  const old = (await lines("rev-list", "--topo-order", sha, "^HEAD")).find((c) => was.has(c));
  if (!old) return null;
  // Work from the base branch that only the old version holds comes in first, or this would take it back out.
  if ((await lines("rev-list", old, "^HEAD")).length !== (await lines("rev-list", old, "^HEAD", `^${base}`)).length) {
    const [shared] = await lines("merge-base", old, base);
    if (!shared || (await takeSubmodulesAlong(worktree, () => git(["merge", "--no-edit", "--ff", shared], { cwd: worktree, timeoutMs: 2 * 60_000 }))).code !== 0) {
      if (await mergeHead(worktree)) await abortMerge(worktree);
      return null;
    }
  }
  const merge = await git(["merge", "-s", "ours", "--no-ff", "--no-edit", "-m", "Replace the earlier version of this work", old], { cwd: worktree, timeoutMs: 60_000 });
  return merge.code === 0 ? "The seat rewrote commits that were on GitHub already, so its version goes on top of them." : null;
}

/** Merges what the task's branch on GitHub has and the worktree doesn't. `base` is what the branch is compared with. */
export async function mergeOwnBranch(worktree: string, branch: string, base: string): Promise<OwnBranch> {
  const result = (outcome: OwnBranch["outcome"], message = "", conflicts: Conflict[] = []): OwnBranch => ({ outcome, files: conflicts.map((c) => c.path), conflicts, message });
  const run = (args: string[], timeoutMs = 60_000) => git(args, { cwd: worktree, timeoutMs });

  const there = await run(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${branch}`]);
  if (there.code === 2) return result("same");
  const sha = /^([0-9a-f]{40,64})\t/m.exec(there.stdout)?.[1];
  if (there.code !== 0 || !sha) return result("failed", `couldn't read ${branch} on GitHub: ${said(there)}`);
  if ((await run(["merge-base", "--is-ancestor", sha, "HEAD"])).code === 0) {
    await notePushed(worktree, branch, sha);
    return result("same");
  }
  if (await mergeHead(worktree)) return result("failed", "another merge isn't finished in the task's folder");

  // Only the remote-tracking copy moves here, never a branch of yours.
  const fetched = await fetchBranch(worktree, branch);
  if (fetched.code !== 0) return result("failed", `couldn't fetch ${branch}: ${said(fetched)}`);
  const copies = await copiesOfPushed(worktree, branch, sha);
  const onTop = await onTopOfRewritten(worktree, branch, sha, base, copies);
  if (onTop && (await run(["merge-base", "--is-ancestor", sha, "HEAD"])).code === 0) return result("merged", onTop);
  const shared = await run(["merge-base", "HEAD", sha]);
  const own = await run(["rev-list", "--count", shared.stdout.trim(), "--not", base]);
  if (shared.code !== 0 || (own.stdout.trim() === "0" && copies.length === 0 && !(await holdsCopies(worktree, sha)))) {
    return result("failed", `${branch} on GitHub holds other commits that don't build on this task's work. Rename or delete that branch on GitHub first`);
  }
  const merge = await takeSubmodulesAlong(worktree, () => run([...MERGE_SETTINGS, "merge", "--no-edit", "--ff", sha, "-m", `Merge ${branch} from GitHub`], 2 * 60_000));
  if (merge.code === 0) return result("merged", `Merged the commits that were added to ${branch} on GitHub.`);
  const files = await noteConflicts(worktree, `origin/${branch}`);
  if (files.length > 0) return result("conflicts", `${files.length} file(s) conflict with the commits that were added to ${branch} on GitHub.`, files);
  await abortMerge(worktree);
  return result("failed", gitReason(merge));
}

/** Why GitHub (or git) refused a push, from `git push --porcelain`. */
export function pushRefused(r: RunResult): string {
  const reason = /^!\t[^\t]*\t(.+)$/m.exec(r.stdout)?.[1];
  if (reason && /fetch first|non-fast-forward|stale info/.test(reason)) return "commits were added to it on GitHub just now. Press Approve to bring them in and try again.";
  if (/'refs\/heads\/rt' exists/.test(`${r.stdout}\n${r.stderr}`)) return 'GitHub has a branch called "rt", and git can\'t keep rt/... branches beside it. Rename that branch on GitHub, then press Approve.';
  return gitReason(r);
}
