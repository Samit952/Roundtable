// What you changed yourself in a task's folder while it waited for you. The seat's work
// was committed when its run ended, and the check command can leave files behind too, so
// only files that changed after the last check are yours. Approve commits them.
import { lstatSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLocalEnvFile } from "../secrets.js";
import { commitText } from "./github-text.js";
import { newPackages, packageFolder } from "./nested.js";
import { git, gitReason, gitSaid } from "./repo.js";
import { commitLeftovers, parsePorcelainZ, writeRoundtableFile, type CommitResult } from "./worktrees.js";

/** When a file last changed, or its folder when the file is gone. A copy can keep an old date, but not an old ctime. */
function changedAt(worktree: string, file: string): number {
  for (let at = path.join(worktree, file); at.length >= worktree.length; at = path.dirname(at)) {
    try {
      return lstatSync(at).ctimeMs;
    } catch {
      // gone: ask the folder it was in
    }
  }
  return 0;
}

export type HandEdits = {
  /** Changed after `since`. */
  yours: string[];
  /** Not committed either, but older: usually what a tool made. */
  others: string[];
};

/** Files in the worktree that no commit holds, by when they changed. Null when git can't say. */
export async function handEdits(worktree: string, since: number): Promise<HandEdits | null> {
  const r = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], { cwd: worktree, timeoutMs: 60_000, maxOutput: 64_000_000 });
  if (r.code !== 0) return null;
  // A folder with its own .git ends in a slash; the look before the push deals with it.
  const files = parsePorcelainZ(r.stdout).filter((f) => !f.startsWith(".roundtable/") && !f.endsWith("/") && !isLocalEnvFile(f));
  const packages = await newPackages(worktree, files);
  const inPackages = (f: string) => packages.includes(packageFolder(f) ?? "");
  const kept = files.filter((f) => !inPackages(f));
  const yours = kept.filter((f) => changedAt(worktree, f) > since);
  return { yours, others: kept.filter((f) => !yours.includes(f)) };
}

/** Commits exactly these files. The rest stays as it is. */
export async function commitHandEdits(worktree: string, files: string[], message: string): Promise<CommitResult> {
  // An open merge can only be committed whole, and only once nothing in it conflicts.
  if ((await git(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree })).code === 0) return commitLeftovers(worktree, message);
  const list = writeRoundtableFile(worktree, "COMMIT_FILES", "");
  writeFileSync(list, files.join("\0"), "utf8");
  const add = await git(["--literal-pathspecs", "add", "-A", `--pathspec-from-file=${list}`, "--pathspec-file-nul"], { cwd: worktree, timeoutMs: 60_000 });
  if (add.code !== 0) return { committed: false, reason: "failed", error: gitSaid(add) };
  const commit = await git(["commit", "-F", writeRoundtableFile(worktree, "COMMIT_MSG", `${commitText(message)}\n`)], { cwd: worktree, timeoutMs: 10 * 60_000 });
  if (commit.code !== 0) return { committed: false, reason: "failed", error: gitReason(commit) };
  const sha = await git(["rev-parse", "--short", "HEAD"], { cwd: worktree });
  return { committed: true, sha: sha.stdout.trim() };
}
