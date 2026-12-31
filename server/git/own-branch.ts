// A task's work belongs on the task's own branch. AIs are told not to switch, and
// some do: they make a branch of their own, open main, or leave HEAD detached. This
// brings what they did there back, and only that: your branches never move, and
// commits of yours that aren't on GitHub yet don't come along.
import { existsSync } from "node:fs";
import path from "node:path";
import { abortMerge } from "./base.js";
import { MERGE_SETTINGS, mergeHead, unmergedFiles } from "./conflict-files.js";
import { commitText } from "./github-text.js";
import { git, gitSaid } from "./repo.js";
import { takeSubmodulesAlong } from "./submodules.js";

/** Where the seat worked instead, and the commit it started from there. */
export type Away = { on: string; from: string };
export type Return = { note?: string; problem?: string };

const out = async (worktree: string, ...args: string[]) => {
  const r = await git(args, { cwd: worktree, timeoutMs: 60_000 });
  return r.code === 0 ? r.stdout.trim() : "";
};
const holds = async (worktree: string, commit: string, older: string) => (await git(["merge-base", "--is-ancestor", older, commit], { cwd: worktree })).code === 0;
const count = async (worktree: string, ...range: string[]) => Number((await out(worktree, "rev-list", "--count", ...range)) || NaN);

/** The commit HEAD was moved to when it last left `branch`, from git's own log of its moves. */
async function leftAt(worktree: string, branch: string): Promise<string | null> {
  for (const line of (await out(worktree, "reflog", "show", "--format=%H %gs", "HEAD")).split("\n")) {
    if (line.slice(41).startsWith(`checkout: moving from ${branch} to `)) return line.slice(0, 40);
  }
  return null;
}

/**
 * Puts HEAD back on the task's branch when the branch can simply go on to where the seat
 * is: nothing in the folder changes. Otherwise HEAD is taken off the other branch, so
 * nothing more is committed there, and `away` says what has to be brought back (bringBack).
 */
export async function leaveOtherBranch(worktree: string, branch: string): Promise<Return & { away?: Away }> {
  const on = await out(worktree, "symbolic-ref", "--quiet", "--short", "HEAD");
  if (on === branch) return {};
  const head = await out(worktree, "rev-parse", "--verify", "HEAD");
  if (!head) return { problem: "git can't read the commit the task's folder is on" };
  const own = await out(worktree, "rev-parse", "--absolute-git-dir");
  if (["rebase-merge", "rebase-apply"].some((f) => existsSync(path.join(own, f)))) {
    return { problem: `a rebase isn't finished in the task's folder. Finish it with git rebase --continue, or undo it with git rebase --abort, so the folder is on ${branch} again` };
  }
  const tip = await out(worktree, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
  if (tip) {
    const open = (await out(worktree, "worktree", "list", "--porcelain")).split(/\r?\n\r?\n/).find((e) => e.split(/\r?\n/).includes(`branch refs/heads/${branch}`));
    if (open) return { problem: `${branch} is open in another folder (${/^worktree (.+)$/m.exec(open)?.[1] ?? "?"}). Open another branch there` };
  }

  const name = on || "a commit without a branch";
  const from = (tip && (await leftAt(worktree, branch))) || (tip && (await out(worktree, "merge-base", tip, head))) || head;
  // Without the branch (the seat renamed it), or when everything there builds on it, the branch goes on from here.
  if (!tip || ((await holds(worktree, tip, from)) && (await holds(worktree, head, tip)))) {
    return goOnFrom(worktree, branch, tip, head, name);
  }
  if (on) await git(["update-ref", "--no-deref", "-m", `roundtable: off ${on}`, "HEAD", head], { cwd: worktree });
  return { away: { on: name, from } };
}

/** Moves the task's branch on to `commit`, where the folder is already, and opens it. */
async function goOnFrom(worktree: string, branch: string, tip: string, commit: string, on: string): Promise<Return> {
  const set = await git(["update-ref", "-m", "roundtable: the task's work", `refs/heads/${branch}`, commit, ...(tip ? [tip] : [])], { cwd: worktree });
  const to = set.code === 0 ? await git(["symbolic-ref", "-m", `roundtable: back on ${branch}`, "HEAD", `refs/heads/${branch}`], { cwd: worktree }) : set;
  if (to.code !== 0) return { problem: `git can't put the work on ${branch}: ${gitSaid(to)}` };
  return commit === tip ? {} : { note: `The seat worked on ${on}. That work is on ${branch} now.` };
}

/** Brings the commits the seat made elsewhere onto the task's branch, and opens it. When that can't be done, the folder stays where it was. */
export async function bringBack(worktree: string, branch: string, away: Away): Promise<Return> {
  const [head, tip] = [await out(worktree, "rev-parse", "HEAD"), await out(worktree, "rev-parse", "--verify", `refs/heads/${branch}`)];
  const made = await count(worktree, head, `^${away.from}`, `^${tip}`);
  const others = await count(worktree, away.from, `^${tip}`);
  // By its commit, not its name: git's log of HEAD must go on saying where the seat left the branch.
  const open = (commit: string) => takeSubmodulesAlong(worktree, () => git(["checkout", "--quiet", "--detach", commit], { cwd: worktree, timeoutMs: 60_000 }));
  const there = await open(tip);
  // Git ends with the code of the project's post-checkout hook, which runs when the commit is open already.
  if (there.code !== 0 && (await out(worktree, "rev-parse", "HEAD")) !== tip) return { problem: `git can't open ${branch} again: ${gitSaid(there)}` };
  if (made === 0) return goOnFrom(worktree, branch, tip, tip, away.on);
  // Commits below the seat's own aren't the task's (yours on main, say), so then only the seat's are copied.
  const step = others === 0 ? ["merge", "--no-edit", "--ff", "-m", `Bring in the work from ${away.on}`, head] : ["cherry-pick", "--keep-redundant-commits", `${away.from}..${head}`];
  const r = await takeSubmodulesAlong(worktree, () => git([...MERGE_SETTINGS, ...step], { cwd: worktree, timeoutMs: 2 * 60_000 }));
  if (r.code === 0) return goOnFrom(worktree, branch, tip, await out(worktree, "rev-parse", "HEAD"), away.on);
  const files = await unmergedFiles(worktree);
  if (others === 0) await abortMerge(worktree);
  else await git(["cherry-pick", "--abort"], { cwd: worktree });
  await open(head);
  const why = files.length > 0 ? `it changes the same lines as ${branch} (${files.slice(0, 10).join(", ")})` : `git can't bring it onto ${branch} (${gitSaid(r)})`;
  return { problem: `the work was done on ${away.on}, and ${why}. It is in commit ${head.slice(0, 7)}. Open ${branch} in the task's folder and bring that commit in` };
}

/**
 * An amend or a reset can reach the project's very first commit. The branch then shares nothing
 * with the base any more, and git can neither compare nor merge the two. The files, as the
 * seat left them, go on top of the newest of the commits in `starts` that does share something.
 */
export async function keepHistory(worktree: string, base: string, starts: string[], message: string): Promise<string | null> {
  const shares = async (commit: string) => (await git(["merge-base", commit, base], { cwd: worktree })).code !== 1;
  if (await shares("HEAD")) return null;
  for (const start of starts) {
    if (!(await shares(start))) continue;
    const made = await out(worktree, "commit-tree", "HEAD^{tree}", "-p", start, "-m", commitText(message));
    if (!made || (await git(["update-ref", "-m", "roundtable: one commit", "HEAD", made], { cwd: worktree })).code !== 0) return null;
    return `The seat rewrote the project's first commit, so its work is one new commit on top of ${start.slice(0, 7)} now.`;
  }
  return null;
}

/** Both steps, for a folder with nothing uncommitted. A merge that is still open stays as it is. */
export async function backOnBranch(worktree: string, branch: string): Promise<Return> {
  if (await mergeHead(worktree)) return {};
  const left = await leaveOtherBranch(worktree, branch);
  return left.away ? bringBack(worktree, branch, left.away) : left;
}
