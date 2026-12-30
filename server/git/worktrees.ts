// Worktrees (A12): every automatic task works in its own copy of the repo, on
// its own rt/ branch, under %LOCALAPPDATA%\Roundtable\worktrees. The user's own
// folder is never touched: `git worktree add` only adds refs and a folder elsewhere.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { isLocalEnvFile, redactSecrets } from "../secrets.js";
import { abortMerge, baseRef, refName } from "./base.js";
import { mergeHead, unsettled, unsettledText } from "./conflict-files.js";
import { bringBackBranch, isMergedBranch } from "./done-branches.js";
import { commitText } from "./github-text.js";
import { dropEmptyLinks, newPackages, packageFolder, untrackedFiles, untrackedRepos } from "./nested.js";
import { mergeOwnBranch, wasPushed } from "./remote-branch.js";
import { backOnBranch, bringBack, leaveOtherBranch } from "./own-branch.js";
import { GitError, branchGone, fetchBranch, git, gitSaid, realPath, remoteAddress, remoteDefaultBranch, rtTaken } from "./repo.js";
import { stashProblem } from "./stash.js";
import { fetchSubmodules } from "./submodules.js";

const FETCH_TIMEOUT = 2 * 60_000;
const GIT_TIMEOUT = 60_000;
/** A commit runs the project's own hooks (a linter, sometimes its tests), so it gets longer. */
const COMMIT_TIMEOUT = 10 * 60_000;
/** Copying a big project onto a slow disk. */
const COPY_TIMEOUT = 15 * 60_000;
const LOCK_AGE = 3_000;

/** The folder `.roundtable/` lives in, inside each worktree. Never committed. */
export const RT_DIR = ".roundtable";

/** A ref-safe slug: lower case letters, digits and dashes, at most 40 characters. */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "task";
}

/** rt/<n>-<slug> (A12). */
export function branchName(taskId: number, title: string): string {
  return `rt/${taskId}-${slugify(title)}`;
}

/** <data>/worktrees/<table-id>/task-<n> (A12). */
export function worktreeDir(dataDir: string, tableId: number, taskId: number): string {
  return path.join(dataDir, "worktrees", String(tableId), `task-${taskId}`);
}

async function gitOk(args: string[], cwd: string, timeoutMs = GIT_TIMEOUT): Promise<string> {
  const r = await git(args, { cwd, timeoutMs });
  if (r.code !== 0) throw new GitError(`git ${args[0]} failed: ${gitSaid(r)}`);
  return r.stdout.trim();
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd });
  return r.code === 0;
}

/** What a folder is to git. "incomplete": git was stopped while it copied the project into it. "other": not a worktree of its own. */
type FolderState = "worktree" | "incomplete" | "other" | { problem: string };

async function folderState(dir: string): Promise<FolderState> {
  if (!existsSync(path.join(dir, ".git"))) return "other";
  const r = await git(["rev-parse", "--show-toplevel", "--absolute-git-dir"], { cwd: dir });
  if (r.code !== 0) return /not a git repository/i.test(r.stderr) ? "other" : { problem: gitSaid(r) };
  const [top = "", own = ""] = r.stdout.trim().split(/\r?\n/);
  if (!samePath(top, dir)) return "other";
  // Git writes the index last, when every file is there.
  return existsSync(path.join(own, "index")) ? "worktree" : "incomplete";
}

const samePath = (a: string, b: string) => realPath(a).toLowerCase() === realPath(b).toLowerCase();

/** Is `dir` the top of a git worktree of some repo? */
async function isWorktree(dir: string): Promise<boolean> {
  return (await folderState(dir)) === "worktree";
}

/**
 * Makes git forget the worktree at `dir`, and one that has `branch` open in a folder of
 * Roundtable's that is gone. Not `git worktree prune`: that forgets every folder that isn't
 * there right now, also yours on a drive that isn't plugged in.
 */
export async function forgetWorktree(repo: string, dir: string, branch: string | null = null): Promise<void> {
  const list = await git(["worktree", "list", "--porcelain"], { cwd: repo, timeoutMs: GIT_TIMEOUT });
  for (const entry of list.stdout.split(/\r?\n\r?\n/)) {
    const at = /^worktree (.+)$/m.exec(entry)?.[1];
    if (!at || existsSync(at)) continue;
    const had = branch !== null && entry.split(/\r?\n/).includes(`branch refs/heads/${branch}`) && /[\\/]worktrees[\\/]\d+[\\/]task-\d+(-\d+)?$/.test(at);
    // Twice: once for changed files, once for the lock git leaves when it was stopped.
    if (had || samePath(at, dir)) await git(["worktree", "remove", "--force", "--force", at], { cwd: repo, timeoutMs: GIT_TIMEOUT });
  }
}

/**
 * Deletes a worktree of Roundtable's. Not with `git worktree remove`: git for Windows goes
 * into junctions, which npm and pnpm make for linked packages, and would delete what is
 * behind them. The folder is renamed first: Windows refuses that while a program uses something
 * in it, and then it stays whole for the next try. Returns why it couldn't, or null.
 */
export async function deleteWorktree(repo: string, dir: string): Promise<string | null> {
  const own = await git(["rev-parse", "--absolute-git-dir"], { cwd: dir });
  if (own.code === 0 && existsSync(path.join(own.stdout.trim(), "locked"))) return "it is locked (git worktree lock)";
  const gone = `${dir}-gone-${Date.now()}`;
  try {
    if (existsSync(dir)) renameSync(dir, gone);
  } catch (err) {
    return `a program still uses it (${err instanceof Error ? err.message : String(err)})`;
  }
  await forgetWorktree(repo, dir);
  await rm(gone, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  return null;
}

/** Deletes what deleteWorktree couldn't finish: a virus scanner may have held a file. */
export async function clearGoneFolders(dataDir: string, tableId: number): Promise<void> {
  const root = path.join(dataDir, "worktrees", String(tableId));
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    if (/^(task-\d+(-\d+)?|base)-gone-\d+$/.test(name)) await rm(path.join(root, name), { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }).catch(() => undefined);
  }
}

/** Removes locks that a stopped git left in the task's own copy. Only for when nothing of the task is running. Returns their names. */
export async function clearLocks(worktree: string): Promise<string[]> {
  const r = await git(["rev-parse", "--absolute-git-dir"], { cwd: worktree });
  if (r.code !== 0) return [];
  const age = (file: string) => Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity);
  const out: string[] = [];
  for (const name of ["index.lock", "HEAD.lock"]) {
    const file = path.join(r.stdout.trim(), name);
    // A lock that is in use goes away within moments.
    for (let waited = 0; waited < LOCK_AGE && existsSync(file) && age(file) < LOCK_AGE; waited += 200) await new Promise((done) => setTimeout(done, 200));
    if (!existsSync(file)) continue;
    await rm(file, { force: true });
    out.push(name);
  }
  return out;
}

/** The branch a worktree is on, or null (a detached HEAD). */
async function branchOf(dir: string): Promise<string | null> {
  const r = await git(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: dir });
  return r.code === 0 ? r.stdout.trim() : null;
}

/**
 * Adds `.roundtable/` to the repo's local ignore list. In a worktree `.git` is
 * a file, so the path comes from git itself (it's shared by all worktrees).
 */
export async function excludeRoundtableDir(worktree: string): Promise<void> {
  const rel = await gitOk(["rev-parse", "--git-path", "info/exclude"], worktree);
  const file = path.resolve(worktree, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = current.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(`${RT_DIR}/`) || lines.includes(`/${RT_DIR}/`)) return;
  const sep = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
  appendFileSync(file, `${sep}# Roundtable's task files (never committed)\n${RT_DIR}/\n`);
}

export type PreparedWorktree = {
  path: string;
  branch: string;
  /** What the branch started from (the full name of origin/main or main), for counting commits. */
  startPoint: string;
  reused: boolean;
  /** Plain-words notes for the log ("Fetched origin", "Couldn't fetch ..."). */
  notes: string[];
};

export type PrepareOptions = {
  repoPath: string;
  baseBranch: string;
  dataDir: string;
  tableId: number;
  taskId: number;
  title: string;
  /** From an earlier run of the same task. */
  existing?: { path: string | null; branch: string | null };
};

/** The base branch was on origin and isn't there anymore (renamed or deleted on GitHub). `now` is origin's default. */
export class BaseBranchGone extends GitError {
  constructor(
    base: string,
    readonly now: string | null,
  ) {
    super(`GitHub has no branch called "${base}" anymore${now ? ` (its default is "${now}")` : ""}. Pick the base branch in Table settings, then start again.`);
  }
}

/** Fetches, then creates (or reuses) the task's worktree and rt/ branch. */
export async function prepareWorktree(o: PrepareOptions): Promise<PreparedWorktree> {
  const notes: string[] = [];
  const repo = o.repoPath;
  if (!existsSync(repo)) throw new GitError(`The project's folder isn't at ${repo} anymore. If you moved it, say where it is now at the top of the page`);

  // Fetch first so the branch starts from the latest base (A12).
  const remote = await remoteAddress(repo);
  if (remote.url === null && remote.problem) throw new GitError(`Git couldn't say which remote this project has, so nothing was started. It said: ${remote.problem}`);
  const hasRemote = remote.url !== null;
  if (hasRemote) {
    const f = await fetchBranch(repo, o.baseBranch, FETCH_TIMEOUT);
    if (f.code !== 0 && (await branchGone(repo, o.baseBranch))) throw new BaseBranchGone(o.baseBranch, await remoteDefaultBranch(repo));
    notes.push(f.code === 0 ? `Fetched ${o.baseBranch} from origin.` : `Couldn't fetch from origin (${gitSaid(f)}). Using what's here.`);
  }
  const startPoint = hasRemote ? await baseRef(repo, o.baseBranch) : `refs/heads/${o.baseBranch}`;
  const start = await git(["rev-parse", "--verify", "--quiet", `${startPoint}^{commit}`], { cwd: repo });
  if (start.code !== 0 && start.code !== 1) throw new GitError(`Git couldn't read the base branch "${o.baseBranch}", so nothing was started. It said: ${gitSaid(start)}`);
  if (start.code === 1) {
    const any = await git(["rev-list", "--all", "--max-count=1"], { cwd: repo });
    throw new GitError(
      any.stdout.trim()
        ? `This project has no branch called "${o.baseBranch}". Pick the base branch in Table settings, then start again.`
        : `The base branch "${o.baseBranch}" has no commits yet. Make a first commit in the project, then start again.`,
    );
  }

  const taken = await rtTaken(repo);
  if (taken) throw new GitError(`${taken}. Then start again.`);
  const top = await git(["ls-tree", "--name-only", "-z", startPoint], { cwd: repo });
  const same = top.stdout.split("\0").find((name) => name.toLowerCase() === RT_DIR);
  if (same) throw new GitError(`This project keeps ${same} in git, and Roundtable needs that folder for its own task files. Take it out of git (git rm -r --cached ${same}), commit and push that, then start again.`);

  let branch = o.existing?.branch ?? branchName(o.taskId, o.title);
  if (o.existing?.branch) await bringBackBranch(repo, branch);
  let dir = o.existing?.path ?? worktreeDir(o.dataDir, o.tableId, o.taskId);

  // Only a folder and branch this task had before are its own. Others with the same name
  // (an older task's, or another database's) stay as they are, and this task gets new ones.
  if (!o.existing?.branch) {
    const taken = async (name: string) => (await refExists(repo, `refs/heads/${name}`)) || (await refExists(repo, `refs/remotes/origin/${name}`)) || (await isMergedBranch(repo, name));
    const first = branch;
    for (let n = 2; await taken(branch); n++) branch = `${first}-${n}`;
  }
  if (!o.existing?.path) {
    const first = dir;
    for (let n = 2; existsSync(dir) && !((await isWorktree(dir)) && (await branchOf(dir)) === branch) && readdirSync(dir).length > 0; n++) dir = `${first}-${n}`;
  }

  const state = await folderState(dir);
  if (typeof state === "object") throw new GitError(`Git can't read this task's folder ${dir}, so nothing was started. It said: ${state.problem}. Your work in that folder is safe. Fix what git says, then start again.`);
  if (state === "worktree") {
    // Nothing of this task runs now, so a lock that is there belongs to a git that was stopped.
    const locks = await clearLocks(dir);
    if (locks.length > 0) notes.push(`Removed ${locks.join(" and ")}, which a git that was stopped left in this task's folder.`);
    // Its own folder, but the branch was never made (it was taken over from another task): make it here, with the work.
    if ((await branchOf(dir)) !== branch && !(await refExists(repo, `refs/heads/${branch}`))) {
      const made = await git(["checkout", "--quiet", "-b", branch], { cwd: dir });
      if (made.code === 0) notes.push(`This task's folder was on another branch. Its work goes on in ${branch}.`);
    }
    else {
      const { note } = await backOnBranch(dir, branch);
      if (note) notes.push(note);
    }
    await excludeRoundtableDir(dir);
    notes.push("Reusing this task's worktree from its last run.");
    // Pushed before: the next round starts from what is on GitHub now. Not while a merge waits for the seat.
    if ((await wasPushed(dir, branch)) && !(await refExists(dir, "MERGE_HEAD"))) {
      const own = await mergeOwnBranch(dir, branch, startPoint);
      if (own.outcome === "conflicts") await abortMerge(dir);
      if (own.outcome !== "same") notes.push(own.outcome === "merged" ? own.message : `Couldn't bring in the commits that were added to ${branch} on GitHub: ${own.message}`);
    }
    notes.push(...(await fetchSubmodules(dir)));
    return { path: dir, branch, startPoint, reused: true, notes };
  }

  if (state === "incomplete") {
    // An AI may have worked in it already, so it is kept.
    let aside = `${dir}-incomplete`;
    for (let n = 2; existsSync(aside); n++) aside = `${dir}-incomplete-${n}`;
    renameSync(dir, aside);
    notes.push(`This task's folder wasn't copied completely, so it is made again. The old one is in ${aside}. Delete it when you don't need it.`);
  } else if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new GitError(`The folder ${dir} isn't connected to the project's git anymore. Its files are as they were. Move or rename it to keep what is in it, then start again: the task goes on from its last commit.`);
  }
  mkdirSync(path.dirname(dir), { recursive: true });
  await forgetWorktree(repo, dir, branch);

  const there = await refExists(repo, `refs/heads/${branch}`);
  const add = await git(["worktree", "add", ...(there ? [dir, branch] : ["--no-track", "-b", branch, dir, startPoint])], { cwd: repo, timeoutMs: COPY_TIMEOUT });
  // Git ends with the code of the project's post-checkout hook, which runs when the copy is done.
  const complete = add.code !== 0 && (await isWorktree(dir)) && (await branchOf(dir)) === branch && (await gitOk(["ls-files", "--deleted"], dir)) === "";
  if (complete) notes.push(`The project's post-checkout hook ended with an error, and the copy is complete, so the task goes on. The hook said: ${gitSaid({ ...add, stderr: add.stderr.replace(/^Preparing worktree .*$/m, "") }) || "nothing"}`);
  else if (add.code !== 0) {
    // Half a copy must never be taken for a whole one.
    await git(["worktree", "remove", "--force", "--force", dir], { cwd: repo, timeoutMs: GIT_TIMEOUT });
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    await forgetWorktree(repo, dir);
    if (!there) await git(["branch", "-D", branch], { cwd: repo });
    throw new GitError(`git worktree failed: ${gitSaid(add)}`);
  }
  notes.push(there ? `Checked out the existing branch ${branch}.` : `Made branch ${branch} from ${refName(startPoint)}.`);
  if (!there) notes.push(...(await onlyWithYou(repo, o.baseBranch, startPoint)));
  await excludeRoundtableDir(dir);
  notes.push(...(await fetchSubmodules(dir)));
  return { path: dir, branch, startPoint, reused: false, notes };
}

/** What is in your own folder and not in a new task's copy: commits you haven't pushed, and changes you haven't committed. */
async function onlyWithYou(repo: string, baseBranch: string, startPoint: string): Promise<string[]> {
  const here = `refs/heads/${baseBranch}`;
  const ahead = startPoint === here ? 0 : Number((await git(["rev-list", "--count", `${startPoint}..${here}`], { cwd: repo })).stdout.trim());
  const changed = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=no"], { cwd: repo, timeoutMs: GIT_TIMEOUT });
  const files = changed.code === 0 ? parsePorcelainZ(changed.stdout).length : 0;
  return [
    ...(ahead > 0 ? [`Your last ${ahead === 1 ? "commit" : `${ahead} commits`} on ${baseBranch} ${ahead === 1 ? "isn't" : "aren't"} pushed, so the AI doesn't have ${ahead === 1 ? "it" : "them"}. If this task needs ${ahead === 1 ? "it" : "them"}, push first and start a new task.`] : []),
    ...(files > 0 ? [`You changed ${files === 1 ? "1 file" : `${files} files`} in your folder and haven't committed that, so the AI doesn't have it.`] : []),
  ];
}

/** Writes a file into the worktree's .roundtable/ folder (`name` may include a subfolder, like results/run-4.md). */
export function writeRoundtableFile(worktree: string, name: string, content: string): string {
  // A link would lead somewhere else. Only the link goes, not what it points to.
  const own = path.join(worktree, RT_DIR);
  if (lstatSync(own, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(own);
  const file = path.join(own, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  return file;
}

export type CommitResult = (
  | { committed: true; sha: string }
  | { committed: false; reason: "clean" }
  /** `conflicts`: files of an open merge that aren't settled, `unsettled` says it in words. `setup`: git on this computer has to be set up first; no seat can fix that. */
  | { committed: false; reason: "failed"; error: string; conflicts?: string[]; unsettled?: string; setup?: boolean }
) & {
  /** New .env files that stay in the worktree, uncommitted. */
  leftOut?: string[];
  /** The seat had left the task's branch, and what it did is back on it. */
  moved?: string;
  /** New files whose names Windows reserves. Git can't save those. */
  reserved?: string[];
  /** New node_modules folders, which stay out although .gitignore doesn't skip them. */
  packages?: string[];
};

/** New files that git for Windows refuses, and with them the whole save: `some command > nul` in Git Bash makes one. */
export function reservedOnWindows(files: string[], platform: NodeJS.Platform = process.platform): string[] {
  if (platform !== "win32") return [];
  return files.filter((f) => f.split("/").some((part) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|\s*$)/i.test(part)));
}

/** Paths from `git status --porcelain -z`. A rename lists the new path (the old one follows it and is skipped). */
export function parsePorcelainZ(output: string): string[] {
  const parts = output.split("\0");
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? "";
    if (entry.length < 4) continue;
    const x = entry.charAt(0);
    files.push(entry.slice(3));
    if (x === "R" || x === "C") i += 1;
  }
  return files;
}

/** Files in the worktree that aren't committed (ignored files, installed packages and Roundtable's own left out), or null when git can't say. */
export async function uncommittedFiles(worktree: string): Promise<string[] | null> {
  // Said out loud, because the user's git settings can hide untracked files.
  const r = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=normal"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (r.code !== 0) return null;
  const files = parsePorcelainZ(r.stdout).filter((f) => f !== `${RT_DIR}/` && !f.startsWith(`${RT_DIR}/`));
  if (!files.some((f) => f.endsWith("/") || packageFolder(f))) return files;
  // A new folder that only holds installed packages is nobody's work.
  const untracked = await untrackedFiles(worktree);
  const packages = new Set(await newPackages(worktree, untracked));
  const work = untracked.filter((f) => !packages.has(packageFolder(f) ?? ""));
  return files.filter((f) => (f.endsWith("/") ? work.some((u) => u.startsWith(f)) : !packages.has(f)));
}

/** The end of what a failed commit printed: a hook says what it didn't like over several lines. */
function commitProblem(r: { stdout: string; stderr: string; error?: string; timedOut: boolean }): string {
  if (r.timedOut) return `it took longer than ${COMMIT_TIMEOUT / 60_000} minutes`;
  if (r.error) return r.error;
  const lines = `${r.stdout}\n${r.stderr}`
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const text = redactSecrets(lines.slice(-15).join("\n"));
  return text.length > 1500 ? `...${text.slice(-1500)}` : text || `git commit ended with code ${"code" in r ? String(r.code) : "none"}`;
}

/**
 * Commits whatever the seat left uncommitted (A12), on the task's own branch wherever the
 * seat worked. The message goes through a file, never the command line (A15).
 */
export async function commitLeftovers(worktree: string, message: string, branch: string | null = null): Promise<CommitResult> {
  const taken = await stashProblem(worktree, writeRoundtableFile);
  if (taken) return { committed: false, reason: "failed", error: taken };
  await clearLocks(worktree);
  const left = branch ? await leaveOtherBranch(worktree, branch) : {};
  if (left.problem) return { committed: false, reason: "failed", error: left.problem };
  const done = await commitHere(worktree, message);
  const failed = !done.committed && done.reason === "failed";
  const back = branch && left.away && !failed ? await bringBack(worktree, branch, left.away) : left;
  if (back.problem) return { ...done, committed: false, reason: "failed", error: back.problem };
  return back.note ? { ...done, moved: back.note } : done;
}

async function commitHere(worktree: string, message: string): Promise<CommitResult> {
  await dropEmptyLinks(worktree);
  // Said out loud, because the user's git settings can hide untracked files.
  const status = await git(["status", "--porcelain", "--untracked-files=normal"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (status.code !== 0) return { committed: false, reason: "failed", error: gitSaid(status) };
  // An open merge has to be committed also when nothing differs: every conflict may have gone this branch's way.
  const merging = await mergeHead(worktree);
  if (!merging && !status.stdout.trim()) return { committed: false, reason: "clean" };

  // A merge of the base branch (a conflict fix) is finished only when every conflict is settled.
  if (merging) {
    const left = await unsettled(worktree, merging);
    const what = unsettledText(left);
    if (what) return { committed: false, reason: "failed", error: `${what}, so the merge wasn't finished. Send feedback to have it finished.`, conflicts: [...left.markers, ...left.undecided], unsettled: what };
  }
  // A folder with its own .git would go in as a bare link (or stop the whole add); the check deals with it.
  const nested = await untrackedRepos(worktree);
  const untracked = await untrackedFiles(worktree);
  const reserved = reservedOnWindows(untracked);
  const packages = await newPackages(worktree, untracked);
  const out = [...nested, ...reserved, ...packages];
  const skip = out.length > 0 ? ["--", ".", ...out.map((p) => `:(exclude,literal)${p}`)] : [];
  const add = await git(["add", "-A", ...skip], { cwd: worktree, timeoutMs: COMMIT_TIMEOUT });
  if (add.code !== 0) return { committed: false, reason: "failed", error: gitSaid(add) };
  const envFiles = await unstageNewEnvFiles(worktree, merging !== null);
  const leftOut = { ...(envFiles.length > 0 ? { leftOut: envFiles } : {}), ...(reserved.length > 0 ? { reserved } : {}), ...(packages.length > 0 ? { packages } : {}) };
  // All that is left may be out of the commit: those files, or something inside a submodule (the look before the push names it).
  if (!merging) {
    const staged = await git(["diff", "--cached", "--quiet"], { cwd: worktree });
    if (staged.code === 0) return { committed: false, reason: "clean", ...leftOut };
  }
  const msgFile = writeRoundtableFile(worktree, "COMMIT_MSG", `${commitText(message)}\n`);
  const commit = await git(["commit", "-F", msgFile], { cwd: worktree, timeoutMs: COMMIT_TIMEOUT });
  if (commit.code !== 0) {
    const text = `${commit.stderr}\n${commit.stdout}`;
    if (/Please tell me who you are|user\.email|user\.useConfigOnly/i.test(text)) {
      return {
        committed: false,
        reason: "failed",
        error: 'git doesn\'t know your name and email yet. Run: git config --global user.name "Your Name" and git config --global user.email "you@example.com"',
        setup: true,
        ...leftOut,
      };
    }
    const signing = /failed to sign|gpg failed|signing failed|user\.signingkey/i.test(text);
    return { committed: false, reason: "failed", error: commitProblem(commit), ...(signing ? { setup: true } : {}), ...leftOut };
  }
  const sha = await git(["rev-parse", "--short", "HEAD"], { cwd: worktree });
  return { committed: true, sha: sha.stdout.trim(), ...leftOut };
}

/** Takes new .env files out of the next commit (the files themselves stay). Ones the base branch brings in are left as they are. */
async function unstageNewEnvFiles(worktree: string, merging: boolean): Promise<string[]> {
  const added = await git(["diff", "--cached", "--name-only", "-z", "--no-renames", "--diff-filter=A"], { cwd: worktree, maxOutput: 64_000_000 });
  const files = added.stdout.split("\0").filter((f) => f && isLocalEnvFile(f));
  const out: string[] = [];
  for (const f of files) {
    if (merging && (await git(["cat-file", "-e", `MERGE_HEAD:${f}`], { cwd: worktree })).code === 0) continue;
    if ((await git(["--literal-pathspecs", "rm", "--cached", "--force", "--quiet", "--", f], { cwd: worktree })).code === 0) out.push(f);
  }
  return out;
}

/** How many commits the branch has on top of where it started. */
export async function commitsAhead(worktree: string, startPoint: string): Promise<number | null> {
  const r = await git(["rev-list", "--count", `${startPoint}..HEAD`], { cwd: worktree });
  const n = Number(r.stdout.trim());
  return r.code === 0 && Number.isInteger(n) ? n : null;
}

/** The worktree's current commit, or null. */
export async function headSha(worktree: string): Promise<string | null> {
  const r = await git(["rev-parse", "HEAD"], { cwd: worktree });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** Parses `git diff --name-status -z` output. Renames and copies keep the new path. */
export function parseNameStatus(output: string): { status: string; path: string }[] {
  const parts = output.split("\0").filter((p) => p.length > 0);
  const files: { status: string; path: string }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i] ?? "";
    const letter = code.charAt(0);
    if (letter === "R" || letter === "C") {
      i += 2; // old path, then new path
      files.push({ status: letter, path: parts[i] ?? "" });
    } else {
      i += 1;
      files.push({ status: letter, path: parts[i] ?? "" });
    }
  }
  return files.filter((f) => f.path);
}

/**
 * The files a run changed itself, when a merge between `from` and `to` brought in other
 * people's work too: the run's own commits, and what a merge changed beyond both of its
 * sides (a resolved conflict). Null when nothing came in from elsewhere, so all of it counts.
 */
async function ownFiles(worktree: string, from: string, to: string | null, baseRef: string): Promise<Set<string> | null> {
  const head = to ?? "HEAD";
  const count = async (...args: string[]) => Number((await git(["rev-list", "--count", ...args], { cwd: worktree })).stdout.trim() || NaN);
  const [all, own] = await Promise.all([count(`${from}..${head}`), count("--first-parent", `${from}..${head}`, `^${baseRef}`)]);
  const merging = to === null && (await git(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree })).code === 0;
  if ((all === own || Number.isNaN(all) || Number.isNaN(own)) && !merging) return null;

  const log = await git(["log", "--first-parent", "-c", "--name-only", "--no-renames", "--format=", "-z", `${from}..${head}`, `^${baseRef}`], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (log.code !== 0) return null;
  const files = new Set(log.stdout.split("\0").map((f) => f.replace(/^\n+/, "")).filter(Boolean));
  if (to === null) {
    // Staged, not committed. With a merge still open, only what differs from both sides is the run's.
    const staged = async (against: string) => (await git(["diff", "--cached", "--name-only", "-z", "--no-renames", against], { cwd: worktree })).stdout.split("\0").filter(Boolean);
    const theirs = merging ? new Set(await staged("MERGE_HEAD")) : null;
    for (const f of await staged("HEAD")) if (!theirs || theirs.has(f)) files.add(f);
  }
  return files;
}

/**
 * Files changed between two commits (what one run did), or from a commit to what is
 * staged (`to` null: work git refused to commit). What a merge of `baseRef` brought in is
 * left out. Capped so a huge change can't bloat the database; `more` counts the rest.
 */
export async function changedFiles(worktree: string, from: string, to: string | null, baseRef: string, max = 200): Promise<{ files: { status: string; path: string }[]; more: number }> {
  if (from === to) return { files: [], more: 0 };
  const r = await git(["diff", "--name-status", "-z", "--no-renames", ...(to === null ? ["--cached", from] : [from, to])], { cwd: worktree, timeoutMs: GIT_TIMEOUT, maxOutput: 16_000_000 });
  if (r.code !== 0) return { files: [], more: 0 };
  const own = await ownFiles(worktree, from, to, baseRef);
  const all = parseNameStatus(r.stdout).filter((f) => !own || own.has(f.path));
  return { files: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** Sums up `git diff --numstat` (binary files count as 0), for the files in `only` when given (that needs -z). */
export function parseNumstat(output: string, only: Set<string> | null = null): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of output.split(/\0|\r?\n/)) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)/.exec(line);
    if (!m || (only && !only.has(m[3] ?? ""))) continue;
    if (m[1] !== "-") added += Number(m[1]);
    if (m[2] !== "-") removed += Number(m[2]);
  }
  return { added, removed };
}

/** Lines a run added and removed, counted like changedFiles. Null = git couldn't say. */
export async function lineCounts(worktree: string, from: string, to: string, baseRef: string): Promise<{ added: number; removed: number } | null> {
  if (from === to) return { added: 0, removed: 0 };
  const r = await git(["diff", "--numstat", "-z", "--no-renames", from, to], { cwd: worktree });
  return r.code === 0 ? parseNumstat(r.stdout, await ownFiles(worktree, from, to, baseRef)) : null;
}
