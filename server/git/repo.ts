// Plain git operations for connecting a table (A12): is it a repo, init, clone.
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { runProgram, which, type RunResult } from "../system/which.js";

export class GitError extends Error {}

export function gitBinary(): string {
  const git = which("git");
  if (!git) throw new GitError("Git isn't installed. Install it with: winget install --id Git.Git -e");
  return git;
}

export async function git(args: string[], opts: { cwd?: string; timeoutMs?: number; maxOutput?: number } = {}): Promise<RunResult> {
  return runProgram(gitBinary(), args, {
    timeoutMs: opts.timeoutMs ?? 15_000,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    ...(opts.maxOutput ? { maxOutput: opts.maxOutput } : {}),
    // Never hang waiting for a username on a terminal nobody sees. Git Credential Manager still shows its window.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

/** "owner/name" from a GitHub URL or shorthand, or null if it isn't one. */
export function parseGithubRepo(input: string): { owner: string; repo: string } | null {
  const s = input.trim();
  if (s.startsWith("-")) return null;
  const part = "([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/([A-Za-z0-9._-]{1,100}?)";
  const patterns = [
    new RegExp(`^https://(?:www\\.)?github\\.com/${part}(?:\\.git)?/?$`),
    new RegExp(`^git@github\\.com:${part}(?:\\.git)?$`),
    new RegExp(`^${part}$`),
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m?.[1] && m[2] && m[2] !== "." && m[2] !== "..") return { owner: m[1], repo: m[2] };
  }
  return null;
}

/** The GitHub repo ("owner/name") an origin remote points at, if it's on github.com. */
export function githubRepoFromRemote(remote: string): string | null {
  const r = parseGithubRepo(remote.trim());
  // Shorthand isn't a remote URL.
  if (!r || !/github\.com/.test(remote)) return null;
  return `${r.owner}/${r.repo}`;
}

export type RepoInfo = {
  root: string;
  githubRepo: string | null;
  baseBranch: string;
  /** The base branch is what origin itself says its default is, not a guess from this folder. */
  baseFromRemote?: boolean;
};

/** The default branch of `origin`, asked for right now. Null when it can't be reached, or has no commits yet. */
export async function remoteDefaultBranch(root: string): Promise<string | null> {
  // Never opens a sign-in window: connecting a folder works without an answer.
  const r = await git(["-C", root, "-c", "credential.interactive=never", "ls-remote", "--symref", "origin", "HEAD"], { timeoutMs: 10_000 });
  return r.code === 0 ? (/^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(r.stdout)?.[1] ?? null) : null;
}

/** The GitHub repo the folder's `origin` points at now, or null (none, or not on GitHub). */
export async function currentGithubRepo(root: string): Promise<string | null> {
  const r = await git(["-C", root, "remote", "get-url", "origin"]);
  return r.code === 0 ? githubRepoFromRemote(r.stdout) : null;
}

/** The first of these branches that has commits here, on origin or locally. */
async function firstBranch(root: string, names: string[]): Promise<string | null> {
  for (const where of ["refs/remotes/origin/", "refs/heads/"]) {
    for (const name of names) if ((await git(["-C", root, "rev-parse", "--verify", "--quiet", `${where}${name}^{commit}`])).code === 0) return name;
  }
  return null;
}

/** Why `name` can't be the base branch of this project, in plain words, or null when it can. */
export async function baseBranchProblem(root: string, name: string): Promise<string | null> {
  if (name.startsWith("-") || (await git(["check-ref-format", "--branch", name])).code !== 0) return "That isn't a branch name";
  if (name.startsWith("rt/")) return "Branches that start with rt/ are Roundtable's own. Pick the branch your work is merged into";
  if (await firstBranch(root, [name])) return null;
  const there = await git(["-C", root, "ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${name}`], { timeoutMs: 20_000 });
  return there.code === 0 ? null : `There's no branch called "${name}" in this project or on GitHub`;
}

/** Checks a folder: does it exist, and is it inside a git repo? */
export async function inspectFolder(folder: string): Promise<{ kind: "repo"; info: RepoInfo } | { kind: "not-repo"; path: string }> {
  const abs = path.resolve(folder);
  let isDir = false;
  try {
    isDir = statSync(abs).isDirectory();
  } catch {
    // missing
  }
  if (!isDir) throw new GitError(`No folder at ${abs}`);

  const top = await git(["-C", abs, "rev-parse", "--show-toplevel"]);
  if (top.code !== 0) {
    if (/dubious ownership/i.test(top.stderr)) {
      throw new GitError(`Git doesn't trust this folder yet. Run: git config --global --add safe.directory "${abs.replace(/\\/g, "/")}"`);
    }
    if (top.error || top.timedOut) throw new GitError(`Couldn't run git: ${top.error ?? "timed out"}`);
    return { kind: "not-repo", path: abs };
  }
  const root = path.resolve(top.stdout.trim());

  const [remote, asked, originHead, current] = await Promise.all([
    git(["-C", root, "remote", "get-url", "origin"]),
    remoteDefaultBranch(root),
    git(["-C", root, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
    // Works on an unborn branch too (right after git init).
    git(["-C", root, "symbolic-ref", "--short", "HEAD"]),
  ]);
  const githubRepo = remote.code === 0 ? githubRepoFromRemote(remote.stdout) : null;
  // What origin says, then git's saved copy of that, then the usual names. The open branch comes
  // last: it may be any piece of work, and every pull request would go into it.
  const saved = originHead.code === 0 && originHead.stdout.trim().startsWith("origin/") ? originHead.stdout.trim().slice("origin/".length) : null;
  const baseBranch = asked ?? saved ?? (await firstBranch(root, ["main", "master"])) ?? (current.stdout.trim() || "main");
  return { kind: "repo", info: { root, githubRepo, baseBranch, baseFromRemote: asked !== null } };
}

/** `git init -b main` in an existing folder. Only ever called after the user clicks. */
export async function initRepo(folder: string): Promise<void> {
  const abs = path.resolve(folder);
  if (!statSync(abs, { throwIfNoEntry: false })?.isDirectory()) throw new GitError(`No folder at ${abs}`);
  const r = await git(["init", "-b", "main", abs]);
  if (r.code !== 0) throw new GitError(`git init failed: ${(r.stderr || r.stdout).trim()}`);
}

/** Clones a GitHub repo into <parentDir>/<repo>. Returns the new folder. */
export async function cloneRepo(url: string, parentDir: string): Promise<string> {
  const gh = parseGithubRepo(url);
  if (!gh) throw new GitError("That doesn't look like a GitHub repo link. Use https://github.com/owner/repo");
  const parent = path.resolve(parentDir);
  if (!statSync(parent, { throwIfNoEntry: false })?.isDirectory()) throw new GitError(`No folder at ${parent}`);
  const target = path.join(parent, gh.repo.replace(/\.git$/, ""));
  const existing = statSync(target, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || readdirSync(target).length > 0)) {
    throw new GitError(`${target} already exists and isn't empty. Pick another folder, or connect that one instead.`);
  }
  // Normalised https URL, and "--" so nothing can be read as an option.
  const cloneUrl = `https://github.com/${gh.owner}/${gh.repo.replace(/\.git$/, "")}.git`;
  const r = await git(["clone", "--", cloneUrl, target], { timeoutMs: 15 * 60_000 });
  if (r.timedOut) throw new GitError("The clone took too long and was stopped.");
  if (r.code !== 0) throw new GitError(`git clone failed: ${lastLines(r.stderr || r.stdout)}`);
  return target;
}

function lastLines(text: string, n = 3): string {
  return text.trim().split(/\r?\n/).slice(-n).join(" ");
}
