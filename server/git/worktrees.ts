// Worktrees (A12): every automatic task works in its own copy of the repo, on
// its own rt/ branch, under %LOCALAPPDATA%\Roundtable\worktrees. The user's own
// folder is never touched: `git worktree add` only adds refs and a folder elsewhere.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLocalEnvFile, redactSecrets } from "../secrets.js";
import { commitText } from "./github-text.js";
import { dropEmptyLinks, untrackedRepos } from "./nested.js";
import { mergeOwnBranch, wasPushed } from "./remote-branch.js";
import { GitError, fetchBranch, git, remoteAddress, remoteDefaultBranch } from "./repo.js";
import { stashProblem } from "./stash.js";

const FETCH_TIMEOUT = 2 * 60_000;
const GIT_TIMEOUT = 60_000;
/** A commit runs the project's own hooks (a linter, sometimes its tests), so it gets longer. */
const COMMIT_TIMEOUT = 10 * 60_000;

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

function lastLine(r: { stdout: string; stderr: string; error?: string; timedOut: boolean }): string {
  if (r.timedOut) return "timed out";
  if (r.error) return r.error;
  return (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-2).join(" ");
}

async function gitOk(args: string[], cwd: string, timeoutMs = GIT_TIMEOUT): Promise<string> {
  const r = await git(args, { cwd, timeoutMs });
  if (r.code !== 0) throw new GitError(`git ${args[0]} failed: ${lastLine(r)}`);
  return r.stdout.trim();
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd });
  return r.code === 0;
}

/** Is `dir` the top of a git worktree of some repo? */
async function isWorktree(dir: string): Promise<boolean> {
  if (!existsSync(dir)) return false;
  const r = await git(["rev-parse", "--show-toplevel"], { cwd: dir });
  return r.code === 0 && path.resolve(r.stdout.trim()).toLowerCase() === path.resolve(dir).toLowerCase();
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
  /** What the branch started from (origin/main or main), for counting commits. */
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
  const hasRemote = (await remoteAddress(repo)).url !== null;
  if (hasRemote) {
    const f = await fetchBranch(repo, o.baseBranch, FETCH_TIMEOUT);
    if (f.code !== 0 && (await refExists(repo, `refs/remotes/origin/${o.baseBranch}`))) {
      const there = await git(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${o.baseBranch}`], { cwd: repo });
      if (there.code === 2) throw new BaseBranchGone(o.baseBranch, await remoteDefaultBranch(repo));
    }
    notes.push(f.code === 0 ? `Fetched ${o.baseBranch} from origin.` : `Couldn't fetch from origin (${lastLine(f)}). Using what's here.`);
  }
  let startPoint: string;
  if (hasRemote && (await refExists(repo, `refs/remotes/origin/${o.baseBranch}`))) startPoint = `origin/${o.baseBranch}`;
  else if (await refExists(repo, `refs/heads/${o.baseBranch}`)) startPoint = o.baseBranch;
  else {
    const any = await git(["rev-list", "--all", "--max-count=1"], { cwd: repo });
    throw new GitError(
      any.stdout.trim()
        ? `This project has no branch called "${o.baseBranch}". Pick the base branch in Table settings, then start again.`
        : `The base branch "${o.baseBranch}" has no commits yet. Make a first commit in the project, then start again.`,
    );
  }

  let branch = o.existing?.branch ?? branchName(o.taskId, o.title);
  let dir = o.existing?.path ?? worktreeDir(o.dataDir, o.tableId, o.taskId);

  // Only a folder and branch this task had before are its own. Others with the same name
  // (an older task's, or another database's) stay as they are, and this task gets new ones.
  if (!o.existing?.branch) {
    const taken = async (name: string) => (await refExists(repo, `refs/heads/${name}`)) || (await refExists(repo, `refs/remotes/origin/${name}`));
    const first = branch;
    for (let n = 2; await taken(branch); n++) branch = `${first}-${n}`;
  }
  if (!o.existing?.path) {
    const first = dir;
    for (let n = 2; existsSync(dir) && !((await isWorktree(dir)) && (await branchOf(dir)) === branch) && readdirSync(dir).length > 0; n++) dir = `${first}-${n}`;
  }

  if (await isWorktree(dir)) {
    // Its own folder, but the branch was never made (it was taken over from another task): make it here, with the work.
    if ((await branchOf(dir)) !== branch && !(await refExists(repo, `refs/heads/${branch}`))) {
      const made = await git(["checkout", "--quiet", "-b", branch], { cwd: dir });
      if (made.code === 0) notes.push(`This task's folder was on another branch. Its work goes on in ${branch}.`);
    }
    await excludeRoundtableDir(dir);
    notes.push("Reusing this task's worktree from its last run.");
    // Pushed before: the next round starts from what is on GitHub now. Not while a merge waits for the seat.
    if ((await wasPushed(dir, branch)) && !(await refExists(dir, "MERGE_HEAD"))) {
      const own = await mergeOwnBranch(dir, branch, startPoint);
      if (own.outcome === "conflicts") await git(["merge", "--abort"], { cwd: dir });
      if (own.outcome !== "same") notes.push(own.outcome === "merged" ? own.message : `Couldn't bring in the commits that were added to ${branch} on GitHub: ${own.message}`);
    }
    return { path: dir, branch, startPoint, reused: true, notes };
  }

  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new GitError(`${dir} already exists and isn't a worktree. Delete that folder, then start again.`);
  }
  mkdirSync(path.dirname(dir), { recursive: true });
  // Forget worktrees whose folders were deleted by hand, so their branches can be checked out again.
  await git(["worktree", "prune"], { cwd: repo });

  if (await refExists(repo, `refs/heads/${branch}`)) {
    await gitOk(["worktree", "add", dir, branch], repo);
    notes.push(`Checked out the existing branch ${branch}.`);
  } else {
    await gitOk(["worktree", "add", "--no-track", "-b", branch, dir, startPoint], repo);
    notes.push(`Made branch ${branch} from ${startPoint}.`);
  }
  await excludeRoundtableDir(dir);
  return { path: dir, branch, startPoint, reused: false, notes };
}

/** Writes a file into the worktree's .roundtable/ folder (`name` may include a subfolder, like results/run-4.md). */
export function writeRoundtableFile(worktree: string, name: string, content: string): string {
  const file = path.join(worktree, RT_DIR, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  return file;
}

export type CommitResult = (
  | { committed: true; sha: string }
  | { committed: false; reason: "clean" }
  /** `conflicts`: files that still hold markers. `setup`: git on this computer has to be set up first; no seat can fix that. */
  | { committed: false; reason: "failed"; error: string; conflicts?: string[]; setup?: boolean }
) & {
  /** New .env files that stay in the worktree, uncommitted. */
  leftOut?: string[];
};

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

/** Files in the worktree that aren't committed (ignored files and Roundtable's own left out), or null when git can't say. */
export async function uncommittedFiles(worktree: string): Promise<string[] | null> {
  // Said out loud, because the user's git settings can hide untracked files.
  const r = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=normal"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (r.code !== 0) return null;
  return parsePorcelainZ(r.stdout).filter((f) => f !== `${RT_DIR}/` && !f.startsWith(`${RT_DIR}/`));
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
 * Commits whatever the seat left uncommitted (A12). The message goes through a
 * file, never the command line (A15).
 */
export async function commitLeftovers(worktree: string, message: string): Promise<CommitResult> {
  const taken = await stashProblem(worktree, writeRoundtableFile);
  if (taken) return { committed: false, reason: "failed", error: taken };
  await dropEmptyLinks(worktree);
  const status = await git(["status", "--porcelain"], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (status.code !== 0) return { committed: false, reason: "failed", error: lastLine(status) };
  if (!status.stdout.trim()) return { committed: false, reason: "clean" };

  // A merge of the base branch (a conflict fix) is finished only when no conflict markers are left.
  const merging = await git(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree });
  if (merging.code === 0) {
    const left = await filesWithConflictMarkers(worktree);
    if (left.length > 0) return { committed: false, reason: "failed", error: `conflict markers are still in ${left.slice(0, 10).join(", ")}, so the merge wasn't finished. Resolve them (send feedback), or fix it on GitHub.`, conflicts: left };
  }
  // A folder with its own .git would go in as a bare link (or stop the whole add); the check deals with it.
  const nested = await untrackedRepos(worktree);
  const skip = nested.length > 0 ? ["--", ".", ...nested.map((p) => `:(exclude,literal)${p}`)] : [];
  const add = await git(["add", "-A", ...skip], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  if (add.code !== 0) return { committed: false, reason: "failed", error: lastLine(add) };
  const envFiles = await unstageNewEnvFiles(worktree, merging.code === 0);
  const leftOut = envFiles.length > 0 ? { leftOut: envFiles } : {};
  if ((envFiles.length > 0 || nested.length > 0) && merging.code !== 0) {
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

/** Files in a merge's conflicted paths that still hold a conflict marker line. */
export async function filesWithConflictMarkers(worktree: string): Promise<string[]> {
  const unmerged = await git(["diff", "--name-only", "--diff-filter=U"], { cwd: worktree });
  const files = unmerged.stdout.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
  if (files.length === 0) return [];
  const hits = await git(["grep", "-l", "-E", "^(<{7}|>{7})( |$)|^={7}$", "--", ...files], { cwd: worktree });
  return hits.stdout.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
}

/**
 * Which of these files still hold a conflict marker line in the worktree, merge or
 * no merge: a seat can commit a file with its markers still in it.
 */
export async function markersIn(worktree: string, files: string[]): Promise<string[]> {
  if (files.length === 0) return [];
  const hits = await git(["grep", "-l", "--untracked", "-E", "^(<{7}|>{7})( |$)|^={7}$", "--", ...files], { cwd: worktree });
  return hits.stdout.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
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
 * left out. Capped so a huge change can't bloat the database.
 */
export async function changedFiles(worktree: string, from: string, to: string | null, baseRef: string, max = 200): Promise<{ status: string; path: string }[]> {
  if (from === to) return [];
  const r = await git(["diff", "--name-status", "-z", "--no-renames", ...(to === null ? ["--cached", from] : [from, to])], { cwd: worktree });
  if (r.code !== 0) return [];
  const own = await ownFiles(worktree, from, to, baseRef);
  return parseNameStatus(r.stdout).filter((f) => !own || own.has(f.path)).slice(0, max);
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
