// "Make this a git repo": git init, and the folder's files as the first commit, because
// a task's branch has to start from one. Only after the user clicks. Files with secrets
// and what tools make are left out, through git's own list in .git, so no file changes.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { isSecretFile } from "../secrets.js";
import { untrackedRepos } from "./nested.js";
import { GitError, NO_IDENTITY, git, gitSaid, initRepo } from "./repo.js";

const MAX_FILES = 50_000;
const MAX_BYTES = 500_000_000;
const TOOL_FOLDERS = ["node_modules/", "bower_components/", "__pycache__/", ".venv/", "venv/", ".next/", ".nuxt/", ".gradle/", ".tox/", ".pytest_cache/", ".mypy_cache/"];

/** No commit anywhere, and no remote to get one from. */
export async function needsFirstCommit(root: string): Promise<boolean> {
  const [commits, remotes] = await Promise.all([git(["rev-list", "--all", "--max-count=1"], { cwd: root }), git(["remote"], { cwd: root })]);
  return commits.code === 0 && !commits.stdout.trim() && remotes.code === 0 && !remotes.stdout.trim();
}

function holdsSecret(root: string, file: string): boolean {
  if (!isSecretFile(file)) return false;
  if (path.posix.basename(file).toLowerCase() !== ".npmrc") return true;
  // Most projects' .npmrc only sets an option or two, and the install needs it.
  try {
    return /_auth|_password|token/i.test(readFileSync(path.join(root, file), "utf8"));
  } catch {
    return true;
  }
}

/** A path as a line of an ignore file: from the top, with nothing read as a pattern. */
function asPattern(file: string): string {
  return `/${file.replace(/[\\*?[\]!#]/g, "\\$&").replace(/ $/, "\\ ")}`;
}

/** The first folder on a path that a tool made. */
const TOOL_FOLDER = new RegExp(`^((?:.*?/)?(?:${TOOL_FOLDERS.map((f) => f.slice(0, -1).replace(/\./g, "\\.")).join("|")}))/`);

/** Takes files off the list of what goes into the next commit. They stay in the folder. */
async function forget(root: string, files: string[]): Promise<void> {
  for (let i = 0; i < files.length; i += 100) {
    const r = await git(["--literal-pathspecs", "rm", "--cached", "-r", "--force", "--quiet", "--", ...files.slice(i, i + 100)], { cwd: root, timeoutMs: 120_000 });
    if (r.code !== 0) throw new GitError(`git couldn't leave out ${files[i]}: ${gitSaid(r)}`);
  }
}

async function list(root: string, which: string[]): Promise<string[]> {
  const r = await git(["ls-files", ...which, "-z"], { cwd: root, timeoutMs: 120_000, maxOutput: 64_000_000 });
  if (r.code !== 0) throw new GitError(`git couldn't list the files: ${r.stderr.trim() || r.error || "timed out"}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** Commits everything in the folder. Returns what was left out: files with secrets, and folders that are repos of their own. */
async function firstCommit(root: string): Promise<string[]> {
  if ((await git(["var", "GIT_COMMITTER_IDENT"], { cwd: root })).code !== 0) throw new GitError(`Git ${NO_IDENTITY}`);
  const rel = await git(["rev-parse", "--git-path", "info/exclude"], { cwd: root });
  const exclude = path.resolve(root, rel.stdout.trim());
  mkdirSync(path.dirname(exclude), { recursive: true });
  const leaveOut = (lines: string[]) => appendFileSync(exclude, `\n# Left out of the first commit by Roundtable\n${lines.join("\n")}\n`);
  leaveOut(TOOL_FOLDERS);
  const nested = await untrackedRepos(root);
  // Files you added before (git add) count too: a secret or a tool's folder among them comes off that list again.
  const added = await list(root, ["--cached"]);
  const tools = added.flatMap((f) => TOOL_FOLDER.exec(f)?.[1] ?? []);
  await forget(root, [...new Set(tools), ...added.filter((f) => !TOOL_FOLDER.test(f) && holdsSecret(root, f))]);
  const files = [...new Set([...(await list(root, ["--others", "--exclude-standard"])), ...added.filter((f) => !TOOL_FOLDER.test(f))])];
  const secret = files.filter((f) => holdsSecret(root, f));
  const out = [...secret, ...nested];
  if (out.length > 0) leaveOut([...secret.map(asPattern), ...nested.map((f) => `${asPattern(f)}/`)]);

  const size = files.length > MAX_FILES ? MAX_BYTES + 1 : files.reduce((sum, f) => sum + (statSync(path.join(root, f), { throwIfNoEntry: false })?.size ?? 0), 0);
  if (size > MAX_BYTES) throw new GitError("That folder holds more than 50,000 files or 500 MB, so it may not be the project itself. Pick the project's own folder, or make the first commit yourself");

  const add = await git(["add", "-A"], { cwd: root, timeoutMs: 10 * 60_000 });
  if (add.code !== 0) throw new GitError(`git couldn't add the files: ${gitSaid(add)}`);
  const commit = await git(["commit", "--quiet", "--allow-empty", "-m", "First commit"], { cwd: root, timeoutMs: 10 * 60_000 });
  if (commit.code !== 0) throw new GitError(`git couldn't make the first commit: ${commit.timedOut ? "it took too long" : (commit.stderr || commit.stdout).trim().split(/\r?\n/).slice(-3).join(" ")}`);
  return out;
}

/** Makes the folder a repo with its first commit. When that fails, a .git made just now goes again, so the click can be repeated. */
export async function makeRepo(folder: string): Promise<string[]> {
  const root = path.resolve(folder);
  const dotGit = path.join(root, ".git");
  const had = existsSync(dotGit);
  await initRepo(root);
  try {
    return (await needsFirstCommit(root)) ? await firstCommit(root) : [];
  } catch (err) {
    if (!had) rmSync(dotGit, { recursive: true, force: true });
    throw err;
  }
}
