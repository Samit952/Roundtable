// Plain git operations for connecting a table (A12): is it a repo, init, clone.
import { existsSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { redactSecrets } from "../secrets.js";
import { outsideEnv, runProgram, which, type RunResult } from "../system/which.js";

export class GitError extends Error {}

/** After "Git": what to do on a computer where git was never told who you are. Every commit needs it. */
export const NO_IDENTITY = 'doesn\'t know your name and email yet, and every commit needs them. Run these with your own: git config --global user.name "Your Name" and git config --global user.email "you@example.com"';

/**
 * Where git is. One task needs a hundred git commands, and looking on the PATH stops everything
 * for a moment on Windows, so the answer is kept as long as the program and the PATH are the same.
 */
let known: { file: string; path: string | undefined } | null = null;

export function gitBinary(): string {
  const { PATH } = process.env;
  if (known && known.path === PATH && existsSync(known.file)) return known.file;
  const file = which("git");
  if (!file) throw new GitError("Git isn't installed. Install it with: winget install --id Git.Git -e");
  known = { file, path: PATH };
  return file;
}

/**
 * Git checks who owns a folder, and on some drives (exFAT, a share) nobody does. You trust
 * your project once, by its path; git asks again for every task's copy, which Roundtable
 * made itself. The setting for commands in such a copy, and nowhere else.
 */
export function trustOwnCopy(dir: string): string[] {
  const top = /^.*[\\/]worktrees[\\/]\d+[\\/](?:task-\d+(?:-\d+)?|base)(?=[\\/]|$)/.exec(path.resolve(dir))?.[0];
  if (!top || !statSync(path.join(top, ".git"), { throwIfNoEntry: false })?.isFile()) return [];
  const names = [top, path.resolve(dir), realPath(top)].map((p) => p.replace(/\\/g, "/"));
  return [...new Set(names)].map((p) => `safe.directory=${p}`);
}

/** Git for Windows stops at 260 characters unless it is told otherwise, and a task's folder is deeper than yours. */
const longPaths = (platform: NodeJS.Platform) => (platform === "win32" ? ["core.longpaths=true"] : []);

/** The settings for every git in a task's folder: the AI's, the check command's and Roundtable's own. */
export function copySettings(dir: string, platform: NodeJS.Platform = process.platform): string[] {
  return [...longPaths(platform), ...trustOwnCopy(dir)];
}

/** One path for every way to write it: a link, a drive letter for a folder, a short Windows name. */
export function realPath(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    const up = path.dirname(path.resolve(p));
    return up === path.resolve(p) ? up : path.join(realPath(up), path.basename(p));
  }
}

/** Settings the way git hands them to its child programs. */
export function configParameters(settings: string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (settings.length === 0) return {};
  const own = settings.map((s) => `'${s.replace(/'/g, "'\\''")}'`).join(" ");
  return { GIT_CONFIG_PARAMETERS: env.GIT_CONFIG_PARAMETERS ? `${env.GIT_CONFIG_PARAMETERS} ${own}` : own };
}

/** What Roundtable's own git commands run with in this folder. */
export function gitEnv(dir?: string): NodeJS.ProcessEnv {
  // Never hang waiting for a username on a terminal nobody sees. Git Credential Manager still shows its window.
  return { ...outsideEnv(), GIT_TERMINAL_PROMPT: "0", ...configParameters(dir ? copySettings(dir) : longPaths(process.platform)) };
}

/** Why a git command failed, in its own words: the first fatal line, with what git said right before it. */
export function gitSaid(r: { stdout: string; stderr: string; error?: string; timedOut: boolean }): string {
  if (r.timedOut) return "timed out";
  if (r.error) return r.error;
  const lines = (r.stderr.trim() || r.stdout.trim()).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(?:hint|warning):|^From /.test(l));
  const at = lines.findIndex((l) => l.startsWith("fatal: "));
  const said = at < 0 ? lines.slice(-2) : lines.slice(Math.max(0, at - 1), at + 1);
  return redactSecrets(said.map((l) => l.replace(/^(?:fatal|error): /, "")).join(" "));
}

/** Commands that talk to the remote. */
const NETWORK = ["fetch", "push", "ls-remote", "clone"];

/**
 * ssh asks for a key's passphrase, or about a host it doesn't know, in a window nobody sees.
 * With this it says at once why it can't go on. Your own ssh settings for git stay as they are,
 * and so does a program of yours that shows the question (SSH_ASKPASS).
 */
async function quietSsh(dir: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  if (env.GIT_SSH_COMMAND || env.GIT_SSH || env.SSH_ASKPASS) return {};
  const own = await runProgram(gitBinary(), ["config", "--get", "core.sshCommand"], { ...(dir ? { cwd: dir } : {}) });
  return own.code === 0 && own.stdout.trim() ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" };
}

/** The reason first, where git's own last lines only say to check the access rights, and what to do about it. */
export function sayWhy(r: RunResult): RunResult {
  if (r.timedOut) return { ...r, timedOut: false, error: "it took too long. Git may be waiting for a sign-in: run git fetch in the project's folder in a terminal, then try again" };
  const line = /^.*(?:Permission denied \(|Host key verification failed|Could not resolve hostname|UNPROTECTED PRIVATE KEY).*$/m.exec(r.stderr)?.[0].trim();
  if (r.code === 0 || !line) return r;
  const how = /resolve/.test(line) ? "Is the internet connection on?" : "Run git fetch in the project's folder in a terminal: ssh may ask for a passphrase or about the host there. A key with a passphrase has to be in ssh-agent (ssh-add) for Roundtable";
  return { ...r, stderr: `${line.replace(/\.$/, "")}. ${how}` };
}

export async function git(args: string[], opts: { cwd?: string; timeoutMs?: number; maxOutput?: number } = {}): Promise<RunResult> {
  const dir = opts.cwd ?? (args[0] === "-C" ? args[1] : undefined);
  const extra = dir && args.includes("origin") ? await asOrigin(dir) : [];
  const network = args.some((a) => NETWORK.includes(a));
  const r = await runProgram(gitBinary(), [...extra, ...args], {
    timeoutMs: opts.timeoutMs ?? 15_000,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    ...(opts.maxOutput ? { maxOutput: opts.maxOutput } : {}),
    env: { ...gitEnv(dir), ...(network ? await quietSsh(dir) : {}) },
  });
  // A clone has words of its own for a long wait.
  return network && !(r.timedOut && args.includes("clone")) ? sayWhy(r) : r;
}

/**
 * Fetches one branch into its copy under origin/. The place is said out loud, because a
 * clone of a single branch (`git clone --depth 1`) only keeps a copy of that one.
 */
export async function fetchBranch(cwd: string, branch: string, timeoutMs = 2 * 60_000): Promise<RunResult> {
  for (let n = 1; ; n++) {
    const r = await git(["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { cwd, timeoutMs });
    // Another task, or your editor, is fetching the same branch at this moment.
    if (r.code === 0 || n >= 4 || !/cannot lock ref/.test(r.stderr)) return r;
    await new Promise((done) => setTimeout(done, 150 * n));
  }
}

/** Account and project names on GitHub. A company's managed accounts have a `_`. */
const OWNER_REPO = "([A-Za-z0-9][A-Za-z0-9_-]{0,38})/([A-Za-z0-9._-]{1,100}?)";

/** Git's own closing words and advice: true for every failure, so they don't say why. */
const NOT_A_REASON = /^(?:hint:|To |Done$|error: failed to push\b|Everything up-to-date|-+$)/;

/**
 * Everything git said about a failure, without secrets, where one line isn't enough (see gitSaid). GitHub's answer and a hook's output stand
 * above git's last lines, so up to 15 lines are kept: the first ones and the last ones.
 */
export function gitReason(r: RunResult): string {
  if (r.timedOut) return "timed out";
  if (r.error) return r.error;
  const lines = redactSecrets(`${r.stdout}\n${r.stderr}`)
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n|\r/)
    // "remote: ..." is GitHub speaking; "!<tab>ref<tab>why" is git's line for a refused push.
    .map((l) => l.replace(/^remote: ?/, "").replace(/^!\t[^\t]*\t/, "").replace(/^fatal: /, "").trimEnd())
    .filter((l) => l.trim() && !NOT_A_REASON.test(l.trim()));
  const some = lines.length > 15 ? [...lines.slice(0, 4), "...", ...lines.slice(-10)] : lines;
  const text = some.map((l) => (l.length > 300 ? `${l.slice(0, 300)}...` : l)).join("\n");
  return text || `git ended with code ${r.code ?? "none"}`;
}

/** "owner/name" from a GitHub URL or shorthand, or null if it isn't one. */
export function parseGithubRepo(input: string): { owner: string; repo: string } | null {
  const s = input.trim();
  if (s.startsWith("-")) return null;
  const patterns = [
    new RegExp(`^https://(?:www\\.)?github\\.com/${OWNER_REPO}(?:\\.git)?/?$`, "i"),
    new RegExp(`^git@github\\.com:${OWNER_REPO}(?:\\.git)?$`, "i"),
    new RegExp(`^${OWNER_REPO}$`),
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m?.[1] && m[2] && m[2] !== "." && m[2] !== "..") return { owner: m[1], repo: m[2] };
  }
  return null;
}

/**
 * The GitHub repo ("owner/name") a remote's address points at, if it's on github.com. Git takes
 * many forms: a user name, a port, ssh://, capitals, and "github.com-work" for a second account in ssh's settings.
 */
export function githubRepoFromRemote(remote: string): string | null {
  const s = remote.trim();
  const m = /^(?:https?|git|ssh|git\+ssh|ssh\+git):\/\/(?:[^@/\s]*@)?([^:/\s]+)(?::\d+)?\/+(.+)$/i.exec(s) ?? /^(?:[^@:/\s]+@)?([^:/\\\s]{2,}):\/?([^/].*)$/.exec(s);
  if (!m?.[1] || !m[2] || !/^(?:(?:www|ssh)\.)?github\.com$|^github\.com-[\w.-]+$/i.test(m[1])) return null;
  const r = parseGithubRepo(m[2].replace(/\/+$/, "").replace(/\.git$/i, ""));
  return r ? `${r.owner}/${r.repo}` : null;
}

/** The remote Roundtable works with: origin, or the only one there is. `problem`: git couldn't say. */
export async function mainRemote(dir: string): Promise<{ name: string } | { name: null; several: boolean; problem?: string }> {
  const r = await git(["remote"], { cwd: dir });
  if (r.code !== 0) return { name: null, several: false, problem: gitSaid(r) };
  const names = r.stdout.split(/\r?\n/).filter(Boolean);
  if (names.includes("origin")) return { name: "origin" };
  return names.length === 1 && names[0] ? { name: names[0] } : { name: null, several: names.length > 1 };
}

/**
 * Settings that let git itself know a project's only remote as "origin", whatever its name,
 * for one command. Nothing is written to the project's own settings.
 */
async function asOrigin(dir: string): Promise<string[]> {
  const { name } = await mainRemote(dir);
  if (name === null || name === "origin") return [];
  const r = await git(["config", "-z", "--get-regexp", "^remote\\."], { cwd: dir });
  const out: string[] = [];
  for (const entry of r.stdout.split("\0")) {
    const at = entry.indexOf("\n");
    // git writes the last part of a name in small letters, and keeps the middle as it is.
    if (at < 0 || !entry.startsWith(`remote.${name}.`)) continue;
    out.push("-c", `remote.origin.${entry.slice(name.length + 8, at)}=${entry.slice(at + 1).replaceAll(`refs/remotes/${name}/`, "refs/remotes/origin/")}`);
  }
  return out;
}

/** The address of the project's remote, or null. `several`: it has remotes, but none that is clearly the one. `problem`: git couldn't say, so there may be one. */
export async function remoteAddress(dir: string): Promise<{ url: string } | { url: null; several: boolean; problem?: string }> {
  const remote = await mainRemote(dir);
  if (remote.name === null) return { url: null, several: remote.several, ...(remote.problem ? { problem: remote.problem } : {}) };
  const r = await git(["remote", "get-url", remote.name], { cwd: dir });
  if (r.code === 0 && r.stdout.trim()) return { url: r.stdout.trim() };
  // 2: there is no such remote. Anything else is no answer.
  return { url: null, several: false, ...(r.code === 0 || r.code === 2 ? {} : { problem: gitSaid(r) }) };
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

/** The GitHub repo the folder's remote points at now, or null (none, or not on GitHub). */
export async function currentGithubRepo(root: string): Promise<string | null> {
  if (!existsSync(root)) return null;
  const { url } = await remoteAddress(root);
  return url ? githubRepoFromRemote(url) : null;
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

/**
 * Git can't keep a branch "rt" beside Roundtable's rt/1-work. Says so in plain words when the
 * project has one, else null. On GitHub it looks only when there is a sign of one, or with `ask`.
 */
export async function rtTaken(root: string, ask = false): Promise<string | null> {
  const has = async (ref: string) => (await git(["rev-parse", "--verify", "--quiet", ref], { cwd: root })).code === 0;
  const why = "and git can't keep Roundtable's own branches, like rt/1-work, beside it";
  if (await has("refs/heads/rt")) return `This project has a branch called "rt", ${why}. Rename it in the project folder: git branch -m rt another-name`;
  const copy = await has("refs/remotes/origin/rt");
  if (!copy && !ask) return null;
  const there = await git(["-c", "credential.interactive=never", "ls-remote", "--exit-code", "--heads", "origin", "refs/heads/rt"], { cwd: root, timeoutMs: 20_000 });
  if (there.code === 0) return `This project has a branch called "rt" on GitHub, ${why}. Rename it there`;
  // Renamed on GitHub since: git's old copy of it would still be in the way.
  if (there.code === 2 && copy) await git(["update-ref", "-d", "refs/remotes/origin/rt"], { cwd: root });
  return null;
}

/** Was this branch here from origin, and is it gone there now (renamed or deleted)? */
export async function branchGone(root: string, name: string): Promise<boolean> {
  if ((await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`], { cwd: root })).code !== 0) return false;
  return (await git(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${name}`], { cwd: root, timeoutMs: 20_000 })).code === 2;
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
    remoteAddress(root),
    remoteDefaultBranch(root),
    git(["-C", root, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
    // Works on an unborn branch too (right after git init).
    git(["-C", root, "symbolic-ref", "--short", "HEAD"]),
  ]);
  const githubRepo = remote.url ? githubRepoFromRemote(remote.url) : null;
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
  // Into a folder of its own first: a clone that is cut off must not block the next try.
  const partial = `${target}.rt-partial`;
  if (cloning.has(partial)) throw new GitError(`${gh.owner}/${gh.repo} is being cloned already.`);
  // Normalised https URL, and "--" so nothing can be read as an option.
  const cloneUrl = `https://github.com/${gh.owner}/${gh.repo.replace(/\.git$/, "")}.git`;
  cloning.add(partial);
  try {
    await discard(partial);
    const r = await git(["clone", "--", cloneUrl, partial], { timeoutMs: 15 * 60_000 });
    if (r.timedOut) throw new GitError("The clone took too long and was stopped.");
    if (r.code !== 0) throw new GitError(`git clone failed: ${gitReason(r)}`);
    if (existing) rmdirSync(target);
    await renameSoon(partial, target);
    return target;
  } finally {
    await discard(partial);
    cloning.delete(partial);
  }
}

/** Clones that are going on right now. */
const cloning = new Set<string>();

async function discard(folder: string): Promise<void> {
  // Still open in a program: the next try removes it. Not rmSync, which doesn't wait between its tries on Windows.
  await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

/** Windows refuses to rename a folder while a virus scanner looks through it. */
async function renameSoon(from: string, to: string): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      return renameSync(from, to);
    } catch (err) {
      if (n >= 8) throw new GitError(`The clone is done, but its folder couldn't be renamed to ${to}: ${err instanceof Error ? err.message : String(err)}`);
      await new Promise((done) => setTimeout(done, 250 * n));
    }
  }
}
