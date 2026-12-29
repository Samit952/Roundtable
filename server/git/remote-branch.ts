// The task's own branch on GitHub can move without Roundtable: "Update branch", an
// edit or a conflict fixed on the website. Those commits are merged into the worktree
// before the next round and before every push. Nothing is ever forced over them.
import { redactSecrets } from "../secrets.js";
import type { RunResult } from "../system/which.js";
import { git } from "./repo.js";

export type OwnBranch = {
  /** "same": nothing new there. "merged": brought in. "conflicts": the merge is open, with markers in `files`. "failed": nothing changed. */
  outcome: "same" | "merged" | "conflicts" | "failed";
  files: string[];
  message: string;
};

function said(r: RunResult): string {
  if (r.timedOut) return "timed out";
  return redactSecrets(r.error ?? (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-2).join(" "));
}

/** Has this branch been on the remote? */
export async function wasPushed(worktree: string, branch: string): Promise<boolean> {
  return (await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], { cwd: worktree })).code === 0;
}

/** Merges what the task's branch on GitHub has and the worktree doesn't. `base` is what the branch is compared with. */
export async function mergeOwnBranch(worktree: string, branch: string, base: string): Promise<OwnBranch> {
  const result = (outcome: OwnBranch["outcome"], message = "", files: string[] = []): OwnBranch => ({ outcome, files, message });
  const run = (args: string[], timeoutMs = 60_000) => git(args, { cwd: worktree, timeoutMs });

  const there = await run(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${branch}`]);
  if (there.code === 2) return result("same");
  const sha = /^([0-9a-f]{40,64})\t/m.exec(there.stdout)?.[1];
  if (there.code !== 0 || !sha) return result("failed", `couldn't read ${branch} on GitHub: ${said(there)}`);
  if ((await run(["merge-base", "--is-ancestor", sha, "HEAD"])).code === 0) return result("same");

  // Only the remote-tracking copy moves here ("+"), never a branch of yours.
  const fetched = await run(["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], 2 * 60_000);
  if (fetched.code !== 0) return result("failed", `couldn't fetch ${branch}: ${said(fetched)}`);
  const shared = await run(["merge-base", "HEAD", sha]);
  const own = await run(["rev-list", "--count", shared.stdout.trim(), "--not", base]);
  if (shared.code !== 0 || own.stdout.trim() === "0") {
    return result("failed", `${branch} on GitHub holds other commits that don't build on this task's work. Rename or delete that branch on GitHub first`);
  }
  const merge = await run(["merge", "--no-edit", sha, "-m", `Merge ${branch} from GitHub`], 2 * 60_000);
  if (merge.code === 0) return result("merged", `Merged the commits that were added to ${branch} on GitHub.`);
  const unmerged = await run(["diff", "--name-only", "-z", "--diff-filter=U"]);
  const files = unmerged.stdout.split("\0").filter(Boolean);
  if (files.length > 0) return result("conflicts", `${files.length} file(s) conflict with the commits that were added to ${branch} on GitHub.`, files);
  await run(["merge", "--abort"]);
  return result("failed", said(merge));
}

/** Why GitHub (or git) refused a push, from `git push --porcelain`. */
export function pushRefused(r: RunResult): string {
  const reason = /^!\t[^\t]*\t(.+)$/m.exec(r.stdout)?.[1];
  if (!reason) return said(r);
  if (/fetch first|non-fast-forward|stale info/.test(reason)) return "commits were added to it on GitHub just now. Press Approve to bring them in and try again.";
  const remote = r.stderr.split(/\r?\n/).flatMap((l) => /^remote: +(\S.*)$/.exec(l)?.[1]?.trim() ?? []).filter((l) => !/^-+$/.test(l));
  return redactSecrets([reason, ...remote.slice(0, 6)].join(" ").slice(0, 600));
}
