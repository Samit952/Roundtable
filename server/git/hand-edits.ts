// What you changed yourself in a task's folder while it waited for you. The seat's work
// was committed when its run ended, and a tool can leave files behind too, so what lay in
// the folder uncommitted at the last check is noted, and what is new or different since
// then is yours. Approve commits it. A date alone doesn't tell: a file you copy or move in
// keeps its old ones, on Windows all of them when it takes the place of another.
import { lstatSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLocalEnvFile } from "../secrets.js";
import { commitText } from "./github-text.js";
import { newPackages, packageFolder } from "./nested.js";
import { git, gitReason, gitSaid } from "./repo.js";
import { commitLeftovers, parsePorcelainZ, writeRoundtableFile, type CommitResult } from "./worktrees.js";

/** When a file last changed or was made, or its folder when the file is gone. On Windows a copy keeps the old dates, but is newly made. */
function changedAt(worktree: string, file: string): number {
  for (let at = path.join(worktree, file); at.length >= worktree.length; at = path.dirname(at)) {
    try {
      const { ctimeMs, birthtimeMs } = lstatSync(at);
      return Math.max(ctimeMs, birthtimeMs);
    } catch {
      // gone: ask the folder it was in
    }
  }
  return 0;
}

/** Tells a file from another version of it, without reading it. */
function stamp(worktree: string, file: string): string {
  try {
    const { size, mtimeMs } = lstatSync(path.join(worktree, file));
    return `${size} ${Math.round(mtimeMs)}`;
  } catch {
    return "gone";
  }
}

/** Files that no commit holds, each with its stamp. */
export type FolderLeft = Record<string, string>;
/** More than this isn't noted: then the dates decide. */
const MAX_LEFT = 5000;

/** Files in the worktree that no commit holds, except what never goes along. Null when git can't say. */
async function uncommitted(worktree: string): Promise<string[] | null> {
  const r = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], { cwd: worktree, timeoutMs: 60_000, maxOutput: 64_000_000 });
  if (r.code !== 0) return null;
  // A folder with its own .git ends in a slash; the look before the push deals with it.
  return parsePorcelainZ(r.stdout).filter((f) => !f.startsWith(".roundtable/") && !f.endsWith("/") && !isLocalEnvFile(f));
}

const stamps = (worktree: string, files: string[]): FolderLeft | null => (files.length > MAX_LEFT ? null : Object.fromEntries(files.map((f) => [f, stamp(worktree, f)])));

/** What lies uncommitted in the folder now, to compare with later. */
export async function folderLeft(worktree: string): Promise<FolderLeft | null> {
  const files = await uncommitted(worktree);
  return files && stamps(worktree, files);
}

export type HandEdits = {
  /** New or different since the last check. */
  yours: string[];
  /** Not committed either, but there already: usually what a tool made. */
  others: string[];
  /** `others`, to compare with the next time. */
  left: FolderLeft | null;
};

/** Files in the worktree that no commit holds, by whether they were there at the last check: `left`, or when that wasn't noted, `since`. Null when git can't say. */
export async function handEdits(worktree: string, left: FolderLeft | null, since: number): Promise<HandEdits | null> {
  const files = await uncommitted(worktree);
  if (!files) return null;
  const packages = new Set(await newPackages(worktree, files));
  const kept = files.filter((f) => !packages.has(packageFolder(f) ?? ""));
  const isYours = (f: string) => (left ? !Object.hasOwn(left, f) || left[f] !== stamp(worktree, f) : changedAt(worktree, f) > since);
  const yours = kept.filter(isYours);
  const mine = new Set(yours);
  const others = kept.filter((f) => !mine.has(f));
  return { yours, others, left: stamps(worktree, others) };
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
