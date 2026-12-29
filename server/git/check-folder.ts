// A task's folder while Roundtable's own programs (the install, the check command) run
// in it. The pull request holds only what the seat committed, so what these programs
// make or change must not reach the next commit, block the next merge, or be read as
// the seat's work: after them, the folder is as the seat left it. Ignored files stay
// (node_modules, build output), so later rounds are quick. `.roundtable/` is set beside
// the folder meanwhile, since tools that read every file (prettier) would check it too.
import { cpSync, existsSync, readdirSync, renameSync, rmSync, rmdirSync } from "node:fs";
import path from "node:path";
import { isPublicEnvFile, isSecretFile } from "../secrets.js";
import { resetTracked } from "./base.js";
import { git } from "./repo.js";
import { RT_DIR, headSha, parsePorcelainZ } from "./worktrees.js";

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
  if (existsSync(worktree) && (existsSync(notes) || !(await move(aside, notes)))) cpSync(aside, notes, { recursive: true, force: false });
  rmSync(aside, { recursive: true, force: true, maxRetries: 3 });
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
};

/** `web/node_modules/a/b.js` -> `web/node_modules`: one entry instead of thousands. */
const packageFolder = (f: string) => /^(?:.*?\/)?node_modules(?=\/)/.exec(f)?.[0] ?? null;

async function putBack(worktree: string, before: Before): Promise<PutBack> {
  if (before.branch && (await branchOf(worktree)) !== before.branch) await git(["checkout", "--force", "--quiet", before.branch], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  const changed = [...((await changedFiles(worktree)) ?? [])].filter((f) => !before.changed.has(f)).sort();
  if (before.changed.size === 0) {
    if (changed.length > 0 || (await headSha(worktree)) !== before.head) await resetTracked(worktree, before.head);
  } else {
    // Changes from before the check are somebody's work: only what is new goes back.
    for (let i = 0; i < changed.length; i += 100) await git(["--literal-pathspecs", "checkout", "--quiet", before.head, "--", ...changed.slice(i, i + 100)], { cwd: worktree, timeoutMs: GIT_TIMEOUT });
  }

  const gone = new Set<string>();
  const kept = new Set([...before.untracked].map(packageFolder));
  for (const f of (await untrackedFiles(worktree)) ?? []) {
    if (before.untracked.has(f)) continue;
    const folder = packageFolder(f);
    gone.add(folder && !kept.has(folder) ? folder : f.replace(/\/$/, ""));
  }
  const secrets = [...(await secretFiles(worktree))].filter((f) => !before.secrets.has(f));
  for (const f of [...gone, ...secrets]) {
    const file = path.join(worktree, f);
    try {
      rmSync(file, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      continue; // still open in a program: the next check, or the look before a push, meets it again
    }
    removeEmpty(path.dirname(file), worktree);
  }
  return { restored: changed, removed: [...gone].sort() };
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
 * Runs `work` in a task's folder and puts the folder back after it, however it ends.
 * When git can't say how the folder was, nothing is touched.
 */
export async function inCleanFolder<T>(worktree: string, work: () => Promise<T>): Promise<{ value: T } & PutBack> {
  const before = await look(worktree);
  let back: PutBack = { restored: [], removed: [] };
  let value: T;
  try {
    value = await work();
  } finally {
    if (before) back = await putBack(worktree, before);
  }
  return { value, ...back };
}
