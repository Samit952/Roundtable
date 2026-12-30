// A task's folder while Roundtable's own programs (the install, the check command) run
// in it. The pull request holds only what the seat committed, so what these programs
// make or change must not reach the next commit, block the next merge, or be read as
// the seat's work: after them, the folder is as the seat left it. Ignored files stay
// (node_modules, build output), so later rounds are quick. `.roundtable/` is set beside
// the folder meanwhile, since tools that read every file (prettier) would check it too.
import { existsSync, lstatSync, readdirSync, renameSync, rmdirSync } from "node:fs";
// Not cpSync and rmSync: on Windows some versions of Node trip over an accent in a path there.
import { cp, rm } from "node:fs/promises";
import path from "node:path";
import { isPublicEnvFile, isSecretFile } from "../secrets.js";
import { resetTracked } from "./base.js";
import { newPackages, packageFolder, submodulePaths } from "./nested.js";
import { git } from "./repo.js";
import { RT_DIR, clearLocks, headSha, parsePorcelainZ } from "./worktrees.js";

const GIT_TIMEOUT = 2 * 60_000;
const MAX_LIST = 64_000_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- .roundtable, out of the way and back ----

/** Where a folder's `.roundtable` waits while its check runs. */
export function notesAside(worktree: string): string {
  return `${path.resolve(worktree)}${RT_DIR}`;
}

/** Windows refuses to move a folder that a virus scanner or an ending program still has open. */
async function move(from: string, to: string): Promise<boolean> {
  for (let n = 0; n < 5; n++) {
    try {
      renameSync(from, to);
      return true;
    } catch {
      await wait(100 * (n + 1));
    }
  }
  return false;
}

/** Runs `work` while `.roundtable` stands beside the folder instead of in it. */
export async function withoutNotes<T>(worktree: string, work: () => Promise<T>): Promise<T> {
  await setNotesAside(worktree);
  try {
    return await work();
  } finally {
    await bringNotesBack(worktree);
  }
}

async function setNotesAside(worktree: string): Promise<void> {
  await bringNotesBack(worktree);
  const notes = path.join(worktree, RT_DIR);
  if (existsSync(notes) && !existsSync(notesAside(worktree))) await move(notes, notesAside(worktree));
}

/** Puts `.roundtable` back. Also called at startup, for a check that was cut off. */
export async function bringNotesBack(worktree: string): Promise<void> {
  const aside = notesAside(worktree);
  if (!existsSync(aside)) return;
  const notes = path.join(worktree, RT_DIR);
  if (existsSync(worktree) && (existsSync(notes) || !(await move(aside, notes)))) await cp(aside, notes, { recursive: true, force: false });
  await rm(aside, { recursive: true, force: true, maxRetries: 3 });
}

// ---- What was there before ----

type Before = { head: string; branch: string; changed: Set<string>; untracked: Set<string>; secrets: Set<string> };

const branchOf = async (worktree: string) => (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: worktree })).stdout.trim();

async function list(worktree: string, args: string[]): Promise<string[] | null> {
  const r = await git(args, { cwd: worktree, timeoutMs: GIT_TIMEOUT, maxOutput: MAX_LIST });
  return r.code === 0 && r.stdout.length < MAX_LIST ? r.stdout.split("\0").filter(Boolean) : null;
}

const own = (f: string) => f === `${RT_DIR}/` || f.startsWith(`${RT_DIR}/`);

async function changedFiles(worktree: string): Promise<Set<string> | null> {
  const lines = await list(worktree, ["status", "--porcelain", "-z", "--untracked-files=no", "--no-renames"]);
  return lines && new Set(parsePorcelainZ(lines.join("\0")));
}

async function untrackedFiles(worktree: string): Promise<Set<string> | null> {
  const files = await list(worktree, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return files && new Set(files.filter((f) => !own(f)));
}

/** Ignored files whose name says they hold secrets: a check command may copy one in for its tests. */
async function secretFiles(worktree: string): Promise<Set<string>> {
  const files = await list(worktree, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);
  return new Set((files ?? []).filter((f) => !own(f) && !f.endsWith("/") && isSecretFile(f) && !isPublicEnvFile(f)));
}

async function look(worktree: string): Promise<Before | null> {
  const [head, branch, changed, untracked, secrets] = await Promise.all([headSha(worktree), branchOf(worktree), changedFiles(worktree), untrackedFiles(worktree), secretFiles(worktree)]);
  return head && changed && untracked ? { head, branch, changed, untracked, secrets } : null;
}

// ---- And after ----

export type PutBack = {
  /** Tracked files that were changed, and are as committed again. */
  restored: string[];
  /** New files and folders that are gone again. */
  removed: string[];
  /** Ignored files that look like secrets and are gone again. */
  secrets: string[];
};

/** What a step just made in the folder that is taken out after the check. */
export async function newFiles(worktree: string): Promise<string[]> {
  return [...((await untrackedFiles(worktree)) ?? []), ...(await secretFiles(worktree))];
}

const under = (f: string, folder: string) => f === folder || f.startsWith(`${folder}/`);

/** HEAD where it was, and no branch moved: a check that opened another branch leaves that one alone. Files stay as they are. */
async function backOnHead(worktree: string, before: Before): Promise<void> {
  const on = await branchOf(worktree);
  if (before.branch && on !== before.branch) await git(["symbolic-ref", "HEAD", `refs/heads/${before.branch}`], { cwd: worktree });
  if (!before.branch && on) await git(["update-ref", "--no-deref", "HEAD", before.head], { cwd: worktree });
}

/** Tracked files as they were before the check. Returns the ones it had changed. */
async function restoreTracked(worktree: string, before: Before): Promise<string[]> {
  const run = (...args: string[]) => git(["--literal-pathspecs", ...args], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  /** Takes what the check added or committed out of git again, and touches no file: some of it may have been there before. */
  const unstage = () => run("reset", "--quiet", before.head);
  // A check that was stopped halfway can leave git's lock behind, and then nothing here could be put back.
  await clearLocks(worktree);
  await backOnHead(worktree, before);
  const moved = (await headSha(worktree)) !== before.head;
  if (moved && before.changed.size > 0) await unstage();
  const changed = [...((await changedFiles(worktree)) ?? [])].filter((f) => !before.changed.has(f)).sort();
  if (before.changed.size === 0) {
    if (!moved && changed.length === 0) return [];
    if (before.untracked.size > 0) await unstage();
    await resetTracked(worktree, before.head);
    return changed;
  }
  // Changes from before the check are somebody's work: only what is new goes back.
  const back = async (files: string[]): Promise<void> => {
    await run("reset", "--quiet", before.head, "--", ...files);
    // One file that the commit doesn't have stops all of them.
    if ((await run("checkout", "--quiet", before.head, "--", ...files)).code !== 0 && files.length > 1) for (const f of files) await back([f]);
  };
  for (let i = 0; i < changed.length; i += 100) await back(changed.slice(i, i + 100));
  return changed;
}

/**
 * Deletes a new file or folder. Git for Windows looks through a junction, so it can name
 * files that aren't in this folder at all: then only the link goes, or nothing when the
 * link was there before (`known`).
 */
export async function removeNew(worktree: string, f: string, known: (f: string) => boolean): Promise<void> {
  const parts = f.split("/");
  let target = f;
  for (let i = 1; i < parts.length; i++) {
    const at = parts.slice(0, i).join("/");
    if (!lstatSync(path.join(worktree, at), { throwIfNoEntry: false })?.isSymbolicLink()) continue;
    if (known(at)) return;
    target = at;
    break;
  }
  const file = path.join(worktree, target);
  await rm(file, { recursive: true, force: true, maxRetries: 3 });
  removeEmpty(path.dirname(file), worktree);
}

async function putBack(worktree: string, before: Before): Promise<PutBack> {
  const changed = await restoreTracked(worktree, before);
  const made = [...((await untrackedFiles(worktree)) ?? [])].filter((f) => !before.untracked.has(f) && !before.changed.has(f));

  // A node_modules goes as a whole, one entry instead of thousands, but not one that holds files of the project or from before.
  const whole = new Set((await newPackages(worktree, made)).filter((folder) => ![...before.untracked].some((f) => under(f, folder))));
  const gone = new Set(made.map((f) => {
    const folder = packageFolder(f);
    return folder && whole.has(folder) ? folder : f.replace(/\/$/, "");
  }));
  const secrets = [...(await secretFiles(worktree))].filter((f) => !before.secrets.has(f));
  const known = (at: string) => [...before.untracked, ...before.changed].some((f) => under(f, at));
  // A folder that has a .git of its own now can hold files from before.
  for (const f of gone) if (known(f)) gone.delete(f);
  for (const f of [...gone, ...secrets]) {
    try {
      await removeNew(worktree, f, known);
    } catch {
      // still open in a program: the next check, or the look before a push, meets it again
    }
  }
  const files = new Set(made);
  return { restored: changed.filter((f) => !files.has(f)), removed: [...gone].sort(), secrets };
}

/** Folders that only held removed files go too. */
function removeEmpty(dir: string, top: string): void {
  let at = dir;
  while (at.length > top.length && at.startsWith(top)) {
    try {
      if (readdirSync(at).length > 0) return;
      rmdirSync(at);
    } catch {
      return;
    }
    at = path.dirname(at);
  }
}

/**
 * Runs `work` in a task's folder and puts the folder back after it, however it ends, with
 * the submodules in it. When git can't say how one was, nothing there is touched.
 */
export async function inCleanFolder<T>(worktree: string, work: () => Promise<T>): Promise<{ value: T } & PutBack> {
  const inside = [...(await submodulePaths(worktree))].filter((p) => existsSync(path.join(worktree, p, ".git")));
  const before = await Promise.all([...inside, ""].map(async (p) => ({ p, was: await look(path.join(worktree, p)) })));
  const back: PutBack = { restored: [], removed: [], secrets: [] };
  let value: T;
  try {
    value = await work();
  } finally {
    for (const { p, was } of before) {
      if (!was || !existsSync(path.join(worktree, p, ".git"))) continue;
      const r = await putBack(path.join(worktree, p), was);
      for (const k of ["restored", "removed", "secrets"] as const) back[k].push(...r[k].map((f) => (p ? `${p}/${f}` : f)));
    }
  }
  return { value, ...back };
}
