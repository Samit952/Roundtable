// Submodules in a task's copy. A new worktree has their folders, but empty, and git
// leaves their files where they were when a merge moves a submodule on. Nothing here
// writes to your project's own git settings.
import { existsSync } from "node:fs";
import path from "node:path";
import { links, submodulePaths } from "./nested.js";
import { git, gitSaid } from "./repo.js";

const TIMEOUT = 15 * 60_000;

/** The project's submodules that have a commit here, and which one. */
async function known(worktree: string): Promise<Map<string, string>> {
  const names = await submodulePaths(worktree);
  return new Map(names.size > 0 ? (await links(worktree)).filter((l) => names.has(l.path)).map((l) => [l.path, l.sha]) : []);
}

const isThere = (worktree: string, file: string) => existsSync(path.join(worktree, file, ".git"));

/** Puts these submodules at the commit the project has for them. Returns why not, or null. */
async function update(worktree: string, paths: string[]): Promise<string | null> {
  // "active" for this one command: `--init` would write them into the settings your own folder uses too.
  const r = await git(["-c", "submodule.active=.", "submodule", "--quiet", "update", "--", ...paths], { cwd: worktree, timeoutMs: TIMEOUT });
  if (r.code !== 0) return gitSaid(r);
  for (const p of paths) {
    const dir = path.join(worktree, p);
    if (!existsSync(path.join(dir, ".gitmodules"))) continue;
    const inner = await git(["submodule", "--quiet", "update", "--init", "--recursive"], { cwd: dir, timeoutMs: TIMEOUT });
    if (inner.code !== 0) return gitSaid(inner);
  }
  return null;
}

/** Fetches the submodules this copy doesn't have yet. Returns lines for the log. */
export async function fetchSubmodules(worktree: string): Promise<string[]> {
  const missing = [...(await known(worktree)).keys()].filter((p) => !isThere(worktree, p));
  const notes: string[] = [];
  for (const p of missing) {
    const why = await update(worktree, [p]);
    notes.push(why === null ? `Fetched the submodule ${p}.` : `Couldn't fetch the submodule ${p} (${why}), so its folder is empty in this task's copy. The check command may need it.`);
  }
  return notes;
}

/**
 * Runs a step that can change which commit the project has for a submodule (a merge, a
 * reset), and moves the submodules along that were at the project's commit before it.
 */
export async function takeSubmodulesAlong<T>(worktree: string, step: () => Promise<T>): Promise<T> {
  const before = await known(worktree);
  const along = new Set<string>();
  for (const [p, sha] of before) if (isThere(worktree, p) && (await git(["rev-parse", "HEAD"], { cwd: path.join(worktree, p) })).stdout.trim() === sha) along.add(p);
  const result = await step();
  const moved = [...(await known(worktree))].filter(([p, sha]) => along.has(p) && before.get(p) !== sha).map(([p]) => p);
  if (moved.length > 0) await update(worktree, moved);
  return result;
}
