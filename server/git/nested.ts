// Folders with their own .git inside a worktree. Git saves such a folder as a bare
// link, so its files are in no commit of this project: a cloned starter, a scaffolder
// that ran `git init`, or a submodule with changes of its own.
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { git } from "./repo.js";

const MAX = 64_000_000;
const UNTRACKED = ["--others", "--exclude-standard"];
export type Nested = { path: string; kind: "repo" | "submodule" };

/** Links to other repos in the index. */
export async function links(worktree: string): Promise<{ path: string; sha: string }[]> {
  return linksIn((await listed(worktree, "--stage")).lines);
}

const linksIn = (lines: string[]) => lines.flatMap((l) => (l.startsWith("160000 ") ? [{ path: l.slice(l.indexOf("\t") + 1), sha: l.split(" ")[1] ?? "" }] : []));

/** `ok` is false when git couldn't say: then the list is empty for the wrong reason. */
async function listed(worktree: string, ...args: string[]): Promise<{ ok: boolean; lines: string[] }> {
  const r = await git(["ls-files", ...args, "-z"], { cwd: worktree, timeoutMs: 60_000, maxOutput: MAX });
  return { ok: r.code === 0, lines: r.stdout.split("\0").filter(Boolean) };
}

/** The paths .gitmodules names. */
export async function submodulePaths(worktree: string): Promise<Set<string>> {
  if (!existsSync(path.join(worktree, ".gitmodules"))) return new Set();
  const r = await git(["config", "--file", ".gitmodules", "-z", "--get-regexp", "^submodule\\..*\\.path$"], { cwd: worktree });
  return new Set(r.stdout.split("\0").filter(Boolean).map((l) => l.slice(l.indexOf("\n") + 1)));
}

/** New files that nothing tracks yet. Git lists every one by name, and only another repo as "folder/". */
export async function untrackedFiles(worktree: string): Promise<string[]> {
  return (await listed(worktree, ...UNTRACKED)).lines;
}

/** `web/node_modules/a/b.js` -> `web/node_modules`. The name alone is a link to packages somewhere else. */
export const packageFolder = (f: string) => /^(?:.*?\/)?node_modules(?=\/|$)/.exec(f)?.[0] ?? null;

/** The node_modules these new files are in, when the project keeps no packages of its own there: no commit wants those, .gitignore or not. */
export async function newPackages(worktree: string, files: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const folder of new Set(files.map(packageFolder))) {
    if (folder && !(await git(["--literal-pathspecs", "ls-tree", "-z", "--name-only", "HEAD", "--", folder], { cwd: worktree })).stdout) out.push(folder);
  }
  return out;
}

/** New folders with their own .git that nothing tracks yet. */
export async function untrackedRepos(worktree: string): Promise<string[]> {
  return reposIn(await untrackedFiles(worktree));
}

const reposIn = (files: string[]) => files.filter((f) => f.endsWith("/")).map((f) => f.slice(0, -1));

/** Does this submodule hold work that its own remote doesn't have? */
async function unsavedSubmodule(dir: string): Promise<boolean> {
  if (!existsSync(path.join(dir, ".git"))) return false; // never fetched here: nothing of its own
  const status = await git(["status", "--porcelain", "--untracked-files=normal"], { cwd: dir, timeoutMs: 60_000 });
  if (status.timedOut || (status.code === 0 && status.stdout.trim())) return true;
  const saved = await git(["rev-list", "--max-count=1", "HEAD", "--not", "--remotes", "--tags"], { cwd: dir });
  return saved.timedOut || (saved.code === 0 && saved.stdout.trim() !== "");
}

/** Everything in the worktree that this project's commits can't hold. Null when git can't say. */
export async function nestedRepos(worktree: string): Promise<Nested[] | null> {
  const [files, index] = [await listed(worktree, ...UNTRACKED), await listed(worktree, "--stage")];
  if (!files.ok || !index.ok) return null;
  const known = await submodulePaths(worktree);
  const out: Nested[] = reposIn(files.lines).map((p) => ({ path: p, kind: "repo" }));
  for (const { path: p } of linksIn(index.lines)) {
    if (!known.has(p)) {
      if (existsSync(path.join(worktree, p, ".git"))) out.push({ path: p, kind: "repo" });
    } else if (await unsavedSubmodule(path.join(worktree, p))) out.push({ path: p, kind: "submodule" });
  }
  return out;
}

/** A link whose folder lost its .git since holds plain files now: forget the link, so `git add` takes the files. */
export async function dropEmptyLinks(worktree: string): Promise<void> {
  const all = await links(worktree);
  if (all.length === 0) return;
  const known = await submodulePaths(worktree);
  for (const { path: p } of all) {
    const dir = path.join(worktree, p);
    if (known.has(p) || !existsSync(dir) || existsSync(path.join(dir, ".git")) || readdirSync(dir).length === 0) continue;
    await git(["--literal-pathspecs", "rm", "--cached", "--force", "--quiet", "--", p], { cwd: worktree });
  }
}

/** The start of nestedFeedback, so that note can be told apart from the Chair's. */
export const NESTED_FEEDBACK = "These folders have their own .git inside, so none of their files are in this project's commits or its pull request:";

/** What the seat is told about folders with their own .git. */
export function nestedFeedback(paths: string[]): string {
  return [
    NESTED_FEEDBACK,
    ...paths.map((p) => `- ${p}`),
    "If the project needs the files, delete only the .git inside the folder, and Roundtable commits the files when you finish. This works in any shell:",
    ...paths.slice(0, 5).map((p) => `node -e "require('fs').rmSync('${p.replace(/'/g, "\\'")}/.git', { recursive: true, force: true })"`),
    "If the project doesn't need a folder (you only looked something up in it), delete the whole folder.",
  ].join("\n");
}
