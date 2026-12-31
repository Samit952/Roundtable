// Pushing an rt/ branch and opening its pull request (A12), with the user's own
// git and `gh` logins. Roundtable never pushes the base branch, and merges a PR
// only when the table's auto-merge opt-in is on (A14 rule 3). PR text goes to `gh api --input <file>`, never on a command line (A15).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isGenerated } from "../../shared/generated.js";
import type { PushHold } from "../../shared/types.js";
import { isSecretFile, redactSecrets } from "../secrets.js";
import { freshEnv, runProgram, which, type RunResult } from "../system/which.js";
import { abortMerge, baseAfterMergedPr, baseRef, containsCommit, fetchBase, refName } from "./base.js";
import { beforePush, unquotePath } from "./before-push.js";
import { MERGE_SETTINGS, hasNoted, mergeHead, noteConflicts, unmergedFiles, unsettled, type Conflict, type Unsettled } from "./conflict-files.js";
import { backOnBranch } from "./own-branch.js";
import { markOwnText, newOwnText } from "./pr-text.js";
import { mergeOwnBranch, mergesOwnBranch, notePushed, pushRefused } from "./remote-branch.js";
import { fetchBranch, git, gitSaid, mainRemote, remoteAddress, gitReason } from "./repo.js";
import { takeSubmodulesAlong } from "./submodules.js";
import { RT_DIR, commitLeftovers, deleteWorktree, forgetWorktree, uncommittedFiles } from "./worktrees.js";

/** Runs `gh` with these arguments. Tests swap in a fake. Null = gh isn't installed. */
export type GhRunner = ((args: string[], cwd: string) => Promise<RunResult>) | null;

export function realGh(): GhRunner {
  return followRenamed((args, cwd) => {
    const gh = which("gh");
    if (!gh) return Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: false, error: "gh isn't installed" });
    return runProgram(gh, args, { cwd, timeoutMs: 60_000, maxOutput: 64_000_000, env: { ...freshEnv(), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } });
  });
}

/**
 * A project that got a new name on GitHub answers reads at its old address, but points a
 * write at the new one, and `gh` can't send a request's file there. So it is asked for
 * that name and the write is made once more: your folder can keep the old address.
 */
export function followRenamed(gh: NonNullable<GhRunner>): NonNullable<GhRunner> {
  return async (args, cwd) => {
    const r = await gh(args, cwd);
    if (r.code === 0 || !/\bHTTP 30[78]\b/.test(r.stderr)) return r;
    const at = args.findIndex((a) => a.startsWith("repos/"));
    const [, old = "", rest = ""] = /^repos\/([^/]+\/[^/?]+)(.*)$/.exec(args[at] ?? "") ?? [];
    const name = old ? repoName(await gh(["api", `repos/${old}`], cwd)) : null;
    return name && name !== old ? gh(args.with(at, `repos/${name}${rest}`), cwd) : r;
  };
}

/** "owner/name" as GitHub has it now, from its answer about a project. */
export function repoName(r: RunResult): string | null {
  const name = r.code === 0 ? (parseJson(r.stdout) as Json | null)?.full_name : null;
  return typeof name === "string" ? name : null;
}

/** Only Roundtable's own branches may be pushed: rt/<n>-<slug>. */
export function isRtBranch(branch: string, baseBranch: string): boolean {
  return /^rt\/\d+-[a-z0-9-]+$/.test(branch) && branch !== baseBranch;
}

/** Why `gh` failed. GitHub's own reason is in the answer: "Validation Failed" alone says nothing. */
export function ghSaid(r: RunResult): string {
  if (r.timedOut) return "timed out";
  if (r.error) return r.error;
  const answer = parseJson(r.stdout) as Json | null;
  const errors = Array.isArray(answer?.errors) ? (answer.errors as unknown[]) : [];
  const more = errors.flatMap((e) => (typeof e === "string" ? [e] : e && typeof (e as Json).message === "string" ? [(e as Json).message as string] : []));
  const words = r.stderr.trim().split(/\r?\n/).slice(-2).join(" ") || (typeof answer?.message === "string" ? answer.message : r.stdout.trim().slice(0, 300));
  return redactSecrets([words, ...more].filter(Boolean).join(": ")) || `gh ended with code ${r.code ?? "none"}`;
}

/** Did GitHub ask for a break? That is over by itself. */
export const rateLimited = (r: RunResult) => r.code !== 0 && /rate limit|HTTP 429/i.test(`${r.stderr} ${r.stdout}`);

/** The usual reasons why `gh` can't reach GitHub, and what to do about them. Null for any other one. */
export function usualTrouble(r: RunResult): string | null {
  if (r.code === null && r.error === "gh isn't installed") return "The GitHub CLI isn't installed.";
  if (/gh auth login|HTTP 401|bad credentials/i.test(`${r.stderr} ${ghSaid(r)}`)) return "The GitHub CLI is signed out. Run gh auth login in a terminal.";
  return rateLimited(r) ? "GitHub's limit of requests per hour is used up. It goes on by itself." : null;
}

/** Why GitHub couldn't be read, and what to do about it, for the page. */
export function githubTrouble(r: RunResult): string {
  return usualTrouble(r) ?? `It said: ${ghSaid(r).replace(/\.$/, "").slice(0, 300)}. If it stays like this, run gh auth login in a terminal.`;
}

/** How many commits the branch has beyond `ref`, or why git can't say. */
export async function commitsAheadOf(worktree: string, ref: string): Promise<number | { problem: string }> {
  const r = await git(["rev-list", "--count", `${ref}..HEAD`], { cwd: worktree, timeoutMs: 60_000 });
  const n = Number(r.stdout.trim());
  return r.code === 0 && r.stdout.trim() !== "" && Number.isInteger(n) ? n : { problem: gitSaid(r) };
}

/**
 * Merges the latest origin/<base> into the task's branch in its worktree, to fix a
 * PR that conflicts. "merged": done and committed, nothing to resolve. "conflicts":
 * the merge is left in progress with markers in `files`, for the seat to finish.
 * "failed": nothing changed (uncommitted work). `offline`: GitHub couldn't be reached.
 * A project with no remote has its base branch right here.
 * A merge that is open already is finished first when nothing differs, and else goes back to the seat (`resumed`).
 * Commits added to the task's own branch on GitHub come first; `from` names the branch when it is those that conflict.
 * `mergedHead`: the commit the branch's earlier pull request was merged at, when there was one.
 */
export async function mergeBaseIntoBranch(worktree: string, baseBranch: string, mergedHead: string | null = null): Promise<BaseMerge> {
  const open = await openMerge(worktree, baseBranch);
  if (open) return open;
  const status = await git(["status", "--porcelain", "--untracked-files=no"], { cwd: worktree });
  if (status.code !== 0) return { outcome: "failed", files: [], message: gitSaid(status) };
  if (status.stdout.trim()) return { outcome: "failed", files: [], message: "the worktree has uncommitted changes" };
  const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: worktree })).stdout.trim();
  const remote = await remoteAddress(worktree);
  if (remote.url === null && remote.problem) return { outcome: "failed", files: [], message: `git couldn't say which remote the project has: ${remote.problem}`, offline: true };
  const online = remote.url !== null;
  if (online && isRtBranch(branch, baseBranch)) {
    const own = await mergeOwnBranch(worktree, branch, await baseRef(worktree, baseBranch));
    if (own.outcome === "conflicts") return { ...stopped(own.conflicts, own.message), from: branch };
    if (own.outcome === "failed") return { outcome: "failed", files: [], message: own.message, offline: /^couldn't (read|fetch)/.test(own.message) };
  }
  const from = online ? `refs/remotes/origin/${baseBranch}` : `refs/heads/${baseBranch}`;
  const fetched = online ? await fetchBranch(worktree, baseBranch) : null;
  if (fetched && fetched.code !== 0) return { outcome: "failed", files: [], message: `couldn't fetch ${baseBranch}: ${gitSaid(fetched)}`, offline: true };
  const joined = online && mergedHead && !(await containsCommit(worktree, "HEAD", from)) ? await baseAfterMergedPr(worktree, baseBranch, mergedHead) : null;
  const mergeIt = (...settings: string[]) => takeSubmodulesAlong(worktree, () => git([...MERGE_SETTINGS, ...settings, ...(joined ? ["merge", "-m", `Merge origin/${baseBranch}`, "--no-ff", joined] : ["merge", "--no-edit", "--no-ff", ...(online ? [] : ["-m", `Merge ${baseBranch}`]), from])], { cwd: worktree, timeoutMs: 2 * 60_000 }));
  let merge = await mergeIt();
  if (merge.code !== 0 && /CONFLICT/.test(merge.stdout) && (await unmergedFiles(worktree)).length === 0) {
    // One side split a folder in two and git can't tell which half a new file belongs in: it stays where it was made.
    await abortMerge(worktree);
    merge = await mergeIt("-c", "merge.directoryRenames=false");
  }
  if (merge.code === 0) return { outcome: "merged", files: [], message: `Merged origin/${baseBranch}.` };
  if ((await unmergedFiles(worktree)).length === 0) {
    await abortMerge(worktree);
    return { outcome: "failed", files: [], message: gitReason(merge) };
  }
  const files = await noteConflicts(worktree, baseBranch);
  return stopped(files, `${files.length} file(s) conflict.`);
}

/** How a merge into the task's branch went. `choose`: the conflicted files without marker lines. `left`: what an earlier try didn't settle. */
export type BaseMerge = { outcome: "merged" | "conflicts" | "failed"; files: string[]; message: string; choose?: Conflict[]; resumed?: boolean; left?: Unsettled; from?: string; offline?: boolean };

function stopped(files: Conflict[], message: string): BaseMerge {
  const choose = files.filter((f) => f.how !== null);
  return { outcome: "conflicts", files: files.map((f) => f.path), message, ...(choose.length > 0 ? { choose } : {}) };
}

/** A merge that is still open in the worktree: what the seat has to finish. Null when there is none, or when nothing differed and it is committed now. */
export async function openMerge(worktree: string, baseBranch: string): Promise<BaseMerge | null> {
  const head = await mergeHead(worktree);
  if (!head) return null;
  const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: worktree })).stdout.trim();
  const from = branch && (await mergesOwnBranch(worktree, branch)) ? branch : baseBranch;
  if (!hasNoted(worktree, head)) await noteConflicts(worktree, from);
  const { open, markers, undecided } = await unsettled(worktree, head);
  const files = open.length > 0 ? open : await settledByHand(worktree);
  const all = [...files, ...markers.filter((m) => !files.some((f) => f.path === m)).map((m) => ({ path: m, how: null }))];
  if (all.length > 0) return { ...stopped(all, `${all.length} file(s) still conflict.`), resumed: true, left: { markers, undecided }, ...(from === baseBranch ? {} : { from }) };
  const done = await commitLeftovers(worktree, `Merge origin/${from}`);
  return done.committed ? null : { outcome: "failed", files: [], message: `a merge is open in the worktree, and git can't finish it${done.reason === "failed" ? `: ${done.error}` : ""}` };
}

/** In an open merge with nothing unmerged: files that are neither side's version. No check has seen those. */
async function settledByHand(worktree: string): Promise<Conflict[]> {
  const differs = async (from: string) => (await git(["diff", "--name-only", "-z", "--no-renames", from], { cwd: worktree, maxOutput: 64_000_000 })).stdout.split("\0").filter(Boolean);
  const theirs = new Set(await differs("MERGE_HEAD"));
  return (await differs("HEAD")).filter((f) => theirs.has(f)).map((f) => ({ path: f, how: null }));
}

// ---- The diff the Chair checks ----

export const DIFF_PER_FILE = 8_000;
export const DIFF_TOTAL = 40_000;

/** The names in a file's block of a diff: one, or two for a rename. Null when they can't be read. */
function blockNames(block: string): string[] | null {
  const renamed = [...block.matchAll(/(?<=\n)(?:rename|copy) (?:from|to) ([^\n]+)/g)].map((m) => unquotePath(m[1] ?? ""));
  if (renamed.length === 2) return renamed;
  // "a/<name> b/<name>": the same name twice, each in quotes when it has odd characters.
  const both = /^diff --git ([^\n]+)/.exec(block)?.[1] ?? "";
  const middle = (both.length - 1) / 2;
  const [a, b] = [unquotePath(both.slice(0, middle)), unquotePath(both.slice(middle + 1))];
  return both[middle] === " " && a.startsWith("a/") && b.startsWith("b/") && a.slice(2) === b.slice(2) ? [a.slice(2)] : null;
}

/**
 * Splits a unified diff into one block per file, drops secret files (A14 rule 6:
 * a seat could have committed a .env), hides secrets in the rest, and makes it fit.
 * Generated files go last. When there isn't room for all of it, every file gets up to
 * `perFile` and the first ones get what is left over. `cut` names every file that isn't
 * there in full. Pure, tested directly.
 */
export function trimDiff(patch: string, perFile = DIFF_PER_FILE, total = DIFF_TOTAL): { patch: string; truncated: boolean; hidden: string[]; cut: string[]; files: string[] } {
  const hidden: string[] = [];
  const files: string[] = [];
  const blocks: { file: string; body: string }[] = [];
  for (const block of patch.split(/(?<![^\n])(?=diff --git )/).filter((b) => b.trim())) {
    const names = blockNames(block);
    const file = names?.at(-1) ?? "A name that can't be read";
    files.push(file);
    if (!names || names.some(isSecretFile)) hidden.push(file);
    else blocks.push({ file, body: redactSecrets(block) });
  }
  blocks.sort((a, b) => Number(isGenerated(a.file)) - Number(isGenerated(b.file)));

  let left = total;
  const room = blocks.map(({ body }) => {
    const size = Math.min(body.length, perFile, left);
    left -= size;
    return size;
  });
  const cut: string[] = [];
  const gone: string[] = [];
  const out = blocks.flatMap(({ file, body }, i) => {
    const size = Math.min(body.length, (room[i] ?? 0) + left);
    left -= size - (room[i] ?? 0);
    if (size === body.length) return [body];
    cut.push(file);
    if (size > 0) return [`${body.slice(0, size)}\n[... the rest of ${file} cut ...]\n`];
    gone.push(file);
    return [];
  });
  if (gone.length > 0) out.push(`[... ${gone.length} more file(s) cut: ${gone.slice(0, 50).join(", ")} ...]\n`);
  for (const f of hidden) out.push(`[${f}: a secret file, left out]\n`);
  return { patch: out.join(""), truncated: cut.length > 0, hidden, cut, files };
}

export type BranchDiff = { stat: string; patch: string; truncated: boolean; cut: string[] };

/** What the whole branch changes against its base: what the pull request will hold. Null when git can't say. */
export async function branchDiff(worktree: string, baseBranch: string): Promise<BranchDiff | null> {
  const range = `${await baseRef(worktree, baseBranch)}...HEAD`;
  const big = { cwd: worktree, timeoutMs: 2 * 60_000, maxOutput: 64_000_000 };
  const [stat, names, patch] = await Promise.all([
    git(["diff", "--stat", "--stat-count=300", "--no-color", range], big),
    git(["diff", "--name-only", "-z", range], big),
    // Said out loud, because the user's git settings can write the names in other ways.
    git(["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", range], big),
  ]);
  if (stat.code !== 0 || names.code !== 0 || patch.code !== 0) return null;
  const trimmed = trimDiff(patch.stdout);
  // Too big even to read: what never got here counts as cut too.
  const read = new Set(trimmed.files);
  const cut = [...trimmed.cut, ...(patch.stdout.length < big.maxOutput ? [] : names.stdout.split("\0").filter((f) => f && !read.has(f)))];
  return { stat: stat.stdout, patch: trimmed.patch, truncated: cut.length > 0, cut };
}

// ---- Push and pull request ----

/** A push runs the project's pre-push hook, sometimes its tests, and may ask you to sign in. */
const PUSH_TIMEOUT = 10 * 60_000;

export type PublishResult = {
  /** "pr": a PR is open. "pushed": pushed, but no PR (no gh, or gh failed). "nothing": no commits to merge. "local": no remote. "failed": the push failed. "held": the look before the push found something you have to decide on. "stopped": you pressed Stop in time. */
  outcome: "pr" | "pushed" | "nothing" | "local" | "failed" | "held" | "stopped";
  prUrl: string | null;
  /** Plain words for the log. */
  messages: string[];
  /** With "failed": only another round can put it right, so pressing Approve again won't help. */
  feedbackFirst?: true;
  /** With "held": what was found. */
  hold?: PushHold;
  /** With "pushed": GitHub understood the request for a pull request and said no. */
  refused?: boolean;
};

export type PublishOptions = {
  worktree: string;
  branch: string;
  baseBranch: string;
  /** "owner/name", when the remote is on GitHub. */
  githubRepo: string | null;
  title: string;
  body: string;
  gh: GhRunner;
  /** The key of an earlier hold that you chose to push anyway. */
  pushAnyway?: string | null;
  /** Stop: looked at before the push and before the pull request is opened. */
  signal?: AbortSignal;
  /** The task's own pull request from an earlier round. */
  pr?: string | null;
  /** Push, and leave the pull request alone: never look for one or open one. */
  pushOnly?: boolean;
  /** Called when Stop comes too late from here on. */
  tooLate?: () => void;
  /** Called with the link the moment GitHub has a new pull request, so it is saved even when Roundtable is closed right after. */
  opened?: (url: string) => void;
};

type Json = Record<string, unknown>;
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Writes a JSON request body into `dir` (a worktree's .roundtable folder) for `gh api --input`. */
function bodyFile(dir: string, name: string, data: unknown): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(data), "utf8");
  return file;
}

/**
 * Pushes the task's rt/ branch and opens its PR (or finds the one already open,
 * after a later round). Never fails the task: every problem comes back as words.
 */
export async function publishBranch(o: PublishOptions): Promise<PublishResult> {
  const messages: string[] = [];
  if (!isRtBranch(o.branch, o.baseBranch)) return { outcome: "failed", prUrl: null, messages: [`Roundtable only pushes its own rt/ branches, not "${o.branch}".`] };

  const remote = await remoteAddress(o.worktree);
  const back = await backOnBranch(o.worktree, o.branch);
  if (back.problem) return { outcome: "failed", prUrl: null, messages: [`Nothing was pushed: ${back.problem}.`] };
  if (back.note) messages.push(back.note);
  let ref = await baseRef(o.worktree, o.baseBranch);
  const ahead = await commitsAheadOf(o.worktree, ref);
  if (typeof ahead !== "number") return { outcome: "failed", prUrl: null, messages: [...messages, `Couldn't push ${o.branch}: git can't read the task's folder ${o.worktree} (${ahead.problem}).`] };
  if (ahead === 0) return { outcome: "nothing", prUrl: null, messages: [...messages, `${o.branch} has no commits beyond ${refName(ref)}, so there is nothing to merge and no pull request.`] };
  if (remote.url === null && remote.problem) return { outcome: "failed", prUrl: null, messages: [...messages, `Couldn't push ${o.branch}: git couldn't say which remote the project has (${remote.problem.replace(/\.$/, "")}).`] };
  if (remote.url === null) {
    return { outcome: "local", prUrl: null, messages: [`${remote.several ? "This project has several remotes and none of them is called origin" : "This project has no remote"}, so nothing was pushed. Merge ${o.branch} into ${o.baseBranch} yourself when you're happy.`] };
  }

  if (ref === `refs/heads/${o.baseBranch}`) {
    // This computer has never seen the base branch on GitHub. An empty project there takes the first branch it gets for its main page.
    const there = await fetchBase(o.worktree, o.baseBranch);
    if ("error" in there && (await git(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${o.baseBranch}`], { cwd: o.worktree, timeoutMs: 60_000 })).code === 2) {
      const { name } = await mainRemote(o.worktree);
      return { outcome: "failed", prUrl: null, messages: [`GitHub doesn't have ${o.baseBranch} yet, so ${o.branch} wasn't pushed. Push ${o.baseBranch} first. Run this in the project folder: git push -u ${name ?? "origin"} ${o.baseBranch}`] };
    }
    ref = await baseRef(o.worktree, o.baseBranch);
  }

  const own = await mergeOwnBranch(o.worktree, o.branch, ref);
  if (own.outcome === "conflicts") {
    await abortMerge(o.worktree);
    return { outcome: "failed", prUrl: null, messages: [`Couldn't push ${o.branch}: commits were added to it on GitHub that change the same lines (${own.files.slice(0, 10).join(", ")}). Send feedback: Roundtable merges them first, and the seat sorts out these files.`], feedbackFirst: true };
  }
  if (own.outcome === "failed") return { outcome: "failed", prUrl: null, messages: [`Couldn't push ${o.branch}: ${own.message}.`] };
  if (own.outcome === "merged") messages.push(own.message);

  // What would go out is looked through first, every time (see before-push.ts).
  const look = await beforePush({ worktree: o.worktree, branch: o.branch, base: ref, anyway: o.pushAnyway ?? null });
  if (!look.ok) return { outcome: look.hold ? "held" : "failed", prUrl: null, messages: [look.reason], ...(look.hold ? { hold: look.hold } : {}) };
  messages.push(...look.messages);

  if (o.signal?.aborted) return { outcome: "stopped", prUrl: null, messages };
  // With a pull request open, the push itself changes it.
  if (o.pr) o.tooLate?.();
  // Exactly the commit that was looked through, and only ever to refs/heads/rt/..., never the base branch. Your own git settings can't add tags or submodules.
  const push = await git(["push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no", "origin", `${look.tip}:refs/heads/${o.branch}`], { cwd: o.worktree, timeoutMs: PUSH_TIMEOUT });
  if (push.code !== 0) return { outcome: "failed", prUrl: null, messages: [...messages, `Couldn't push ${o.branch}: ${pushRefused(push)}`] };
  await notePushed(o.worktree, o.branch, look.tip);
  // --porcelain marks a ref that was already up to date with "=" (the same in every language): nothing was pushed.
  const pushedNothing = /^=\t/m.test(push.stdout);
  messages.push(pushedNothing ? `${o.branch} on GitHub already had these commits, so nothing new was pushed.` : `Pushed ${o.branch}.`);
  if (o.signal?.aborted && !o.pr) return { outcome: "stopped", prUrl: null, messages };
  if (o.pushOnly) return { outcome: "pushed", prUrl: null, messages };

  const opened = await openPullRequest({ ...o, requests: path.join(o.worktree, RT_DIR), pushedNothing });
  return { ...opened, messages: [...messages, ...opened.messages] };
}

export type OpenPrOptions = Pick<PublishOptions, "pr" | "worktree" | "branch" | "baseBranch" | "githubRepo" | "title" | "body" | "gh" | "signal" | "tooLate" | "opened"> & {
  /** The folder request bodies are written to. */
  requests: string;
  pushedNothing?: boolean;
};

/** Finds the open pull request of a pushed branch, or opens one. "pushed": there is none, and the message says why. */
export async function openPullRequest(o: OpenPrOptions): Promise<PublishResult> {
  const messages: string[] = [];
  const compare = o.githubRepo ? `https://github.com/${o.githubRepo}/compare/${o.baseBranch}...${o.branch}?expand=1` : null;
  const noPr = (why: string): PublishResult => ({ outcome: "pushed", prUrl: null, messages: [...messages, `${why}${compare ? ` Open the pull request here: ${compare}` : ""}`] });
  const later = "Roundtable tries again by itself.";
  if (!o.githubRepo) return noPr("The remote isn't on GitHub, so Roundtable didn't open a pull request.");
  if (!o.gh) return noPr("The GitHub CLI isn't installed, so Roundtable didn't open a pull request.");

  const [owner] = o.githubRepo.split("/");
  const open = await o.gh(["api", `repos/${o.githubRepo}/pulls?state=open&head=${owner}:${o.branch}`], o.worktree);
  if (open.code === null && open.error === "gh isn't installed") return noPr("The GitHub CLI isn't installed, so Roundtable didn't open a pull request.");
  const listed = open.code === 0 ? parseJson(open.stdout) : null;
  // The list can fail, or be a moment behind: the task knows its own pull request by its number.
  const own = Array.isArray(listed) && listed.length > 0 ? null : await ownOpenPr(o);
  const existing = own ? [own] : listed;
  // Without that answer a second one could be opened for the same branch.
  if (!Array.isArray(existing)) return noPr(`Couldn't ask GitHub whether there is a pull request already: ${ghSaid(open)}. ${later}`);
  if (existing.length > 0) {
    const url = (existing[0] as Json).html_url;
    if (typeof url === "string") {
      const line = o.pushedNothing ? `The pull request was open already, and is unchanged: ${url}` : `The pull request was open already, and now has the new commits: ${url}`;
      const more = await updateText(o, existing[0] as Json);
      return { outcome: "pr", prUrl: url, messages: [...messages, line, ...more] };
    }
  }

  if (o.signal?.aborted) return { outcome: "stopped", prUrl: null, messages };
  o.tooLate?.();
  const file = bodyFile(o.requests, "PR.json", { title: o.title, head: o.branch, base: o.baseBranch, body: markOwnText(o.title, o.body) });
  const made = await o.gh(["api", "-X", "POST", `repos/${o.githubRepo}/pulls`, "--input", file], o.worktree);
  const pr = made.code === 0 ? (parseJson(made.stdout) as Json | null) : null;
  const url = typeof pr?.html_url === "string" ? pr.html_url : null;
  // "Validation Failed": there is one already, or there is nothing to merge.
  const refused = /HTTP 422/.test(made.stderr);
  if (!url) return { ...noPr(`Couldn't open the pull request: ${ghSaid(made)}.${refused ? "" : ` ${later}`}`), ...(refused ? { refused } : {}) };
  o.opened?.(url);
  messages.push(`Opened the pull request: ${url}`);

  // A11: request the user's review. GitHub refuses a review request from the PR's own author,
  // and the PR is opened with the user's own login, so this usually can't work; it never fails the task.
  const me = await o.gh(["api", "user", "--jq", ".login"], o.worktree);
  const login = me.code === 0 ? me.stdout.trim() : "";
  if (login && typeof pr?.number === "number") {
    const reviewFile = bodyFile(o.requests, "REVIEWERS.json", { reviewers: [login] });
    const asked = await o.gh(["api", "-X", "POST", `repos/${o.githubRepo}/pulls/${pr.number}/requested_reviewers`, "--input", reviewFile], o.worktree);
    if (asked.code === 0) messages.push(`Asked ${login} to review it.`);
    else if (/author/i.test(`${asked.stdout} ${asked.stderr}`)) messages.push("GitHub doesn't let you request your own review on a pull request you opened, so no review request was sent. It's in your pull requests on GitHub.");
    else messages.push(`Couldn't request a review: ${ghSaid(asked)}.`);
  }
  return { outcome: "pr", prUrl: url, messages };
}

/** Brings the text of an open pull request up to date with the latest round. A problem with that is only said. */
async function updateText(o: OpenPrOptions, pr: Json): Promise<string[]> {
  if (!o.gh || typeof pr.number !== "number") return [];
  const change = newOwnText({ title: typeof pr.title === "string" ? pr.title : "", body: typeof pr.body === "string" ? pr.body : "" }, o);
  if (change === "yours") return ["Its text was changed on GitHub, so Roundtable left it as it is."];
  if (Object.keys(change).length === 0) return [];
  const file = bodyFile(o.requests, "PR.json", change);
  const r = await o.gh(["api", "-X", "PATCH", `repos/${o.githubRepo}/pulls/${pr.number}`, "--input", file], o.worktree);
  return r.code === 0 ? [] : [`Couldn't bring its text up to date: ${ghSaid(r)}.`];
}

/** The task's pull request from an earlier round, when it is still open. */
async function ownOpenPr(o: OpenPrOptions): Promise<Json | null> {
  const known = o.pr ? parsePrUrl(o.pr) : null;
  if (!known || !o.gh) return null;
  const r = await o.gh(["api", `repos/${known.repo}/pulls/${known.number}`], o.worktree);
  const pr = r.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
  return pr?.state === "open" && typeof pr.html_url === "string" ? pr : null;
}

/** The newest pull request of a branch, open or not. Undefined = there is none, null = gh couldn't tell. */
export async function findPullRequest(gh: GhRunner, repo: string, branch: string, cwd: string): Promise<{ url: string; open: boolean; headSha: string | null } | null | undefined> {
  if (!gh) return null;
  const r = await gh(["api", `repos/${repo}/pulls?state=all&sort=created&direction=desc&head=${repo.split("/")[0]}:${branch}`], cwd);
  const list = r.code === 0 ? parseJson(r.stdout) : null;
  if (!Array.isArray(list)) return null;
  const [pr] = list as Json[];
  if (typeof pr?.html_url !== "string") return undefined;
  const head = pr.head && typeof pr.head === "object" ? (pr.head as Json) : null;
  return { url: pr.html_url, open: pr.state === "open", headSha: typeof head?.sha === "string" ? head.sha : null };
}

/** "owner/name" and the number from a PR link. */
export function parsePrUrl(url: string): { repo: string; number: number } | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/.exec(url.trim());
  return m?.[1] && m[2] ? { repo: m[1], number: Number(m[2]) } : null;
}

/** What Roundtable reads about a pull request. */
export type PrDetails = {
  state: "merged" | "closed" | "open";
  /** The commit the PR's branch points at. */
  headSha: string | null;
  /** When it was merged (ISO). */
  mergedAt: string | null;
  /** The branch it merges into. */
  baseRef: string | null;
  /** The commit a merge left on that branch. */
  mergeSha: string | null;
  /** GitHub's word on merging: "clean", "unstable", "dirty" (conflicts), "blocked", "behind", "unknown", ... */
  mergeableState: string | null;
};

/** The PR as GitHub sees it, or null when gh couldn't tell; `trouble` hears why. */
export async function prDetails(gh: GhRunner, url: string, cwd: string, trouble?: (why: string) => void): Promise<PrDetails | null> {
  const pr = parsePrUrl(url);
  if (!pr || !gh) return null;
  const r = await gh(["api", `repos/${pr.repo}/pulls/${pr.number}`], cwd);
  const data = r.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
  if (!data) {
    trouble?.(githubTrouble(r));
    return null;
  }
  const state = data.merged === true || typeof data.merged_at === "string" ? "merged" : data.state === "closed" ? "closed" : data.state === "open" ? "open" : null;
  if (!state) return null;
  const head = data.head && typeof data.head === "object" ? (data.head as Json) : null;
  const base = data.base && typeof data.base === "object" ? (data.base as Json) : null;
  return {
    state,
    headSha: typeof head?.sha === "string" ? head.sha : null,
    mergedAt: typeof data.merged_at === "string" ? data.merged_at : null,
    baseRef: typeof base?.ref === "string" ? base.ref : null,
    mergeSha: state === "merged" && typeof data.merge_commit_sha === "string" ? data.merge_commit_sha : null,
    mergeableState: typeof data.mergeable_state === "string" ? data.mergeable_state : null,
  };
}

/** The PR's state on GitHub: "merged", "closed", "open", or null when gh couldn't tell. */
export async function prState(gh: GhRunner, url: string, cwd: string): Promise<"merged" | "closed" | "open" | null> {
  return (await prDetails(gh, url, cwd))?.state ?? null;
}

export type CiState = "passed" | "pending" | "failed" | "none";

/** Sums up check runs (GitHub Actions and apps) and old-style commit statuses. */
export function summarizeCi(checkRuns: unknown, status: unknown): { state: CiState; failing: string[] } {
  const runs = checkRuns && typeof checkRuns === "object" && Array.isArray((checkRuns as Json).check_runs) ? ((checkRuns as Json).check_runs as Json[]) : [];
  const statuses = status && typeof status === "object" && Array.isArray((status as Json).statuses) ? ((status as Json).statuses as Json[]) : [];
  const failing: string[] = [];
  let pending = false;
  for (const run of runs) {
    const name = typeof run.name === "string" ? run.name : "a check";
    if (run.status !== "completed") pending = true;
    else if (!["success", "neutral", "skipped"].includes(String(run.conclusion))) failing.push(name);
  }
  for (const st of statuses) {
    const name = typeof st.context === "string" ? st.context : "a status";
    if (st.state === "pending") pending = true;
    else if (st.state !== "success") failing.push(name);
  }
  if (failing.length > 0) return { state: "failed", failing };
  if (pending) return { state: "pending", failing };
  return { state: runs.length + statuses.length > 0 ? "passed" : "none", failing };
}

const CI_PAGES = 20;

/** Every item of a paged GitHub list, or null when a page is missing, can't be read, or the total says there are more. */
async function wholeList(gh: NonNullable<GhRunner>, url: string, key: string, cwd: string): Promise<Json[] | null> {
  const all: Json[] = [];
  for (let page = 1; page <= CI_PAGES; page++) {
    const r = await gh(["api", `${url}?per_page=100${page > 1 ? `&page=${page}` : ""}`], cwd);
    const data = r.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
    const items = data?.[key];
    if (!Array.isArray(items)) return null;
    all.push(...(items as Json[]));
    const total = typeof data?.total_count === "number" ? data.total_count : all.length;
    if (all.length >= total) return all;
    if (items.length === 0) return null;
  }
  return null;
}

/** GitHub's own checks on a commit (Actions, apps, statuses). Null when gh couldn't tell all of it: that never counts as "no checks". */
export async function ciState(gh: GhRunner, repo: string, sha: string, cwd: string): Promise<{ state: CiState; failing: string[] } | null> {
  if (!gh || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  const [runs, statuses] = await Promise.all([wholeList(gh, `repos/${repo}/commits/${sha}/check-runs`, "check_runs", cwd), wholeList(gh, `repos/${repo}/commits/${sha}/status`, "statuses", cwd)]);
  return runs && statuses ? summarizeCi({ check_runs: runs }, { statuses }) : null;
}

/** People with a say in the project. Anybody can review a public one. */
const HAS_A_SAY = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** Who asked for changes in a review and hasn't approved since. GitHub only holds a merge back for it with a branch rule. Null when gh couldn't tell. */
export async function changesAskedBy(gh: GhRunner, url: string, cwd: string): Promise<string[] | null> {
  const pr = parsePrUrl(url);
  if (!pr || !gh) return null;
  const last = new Map<string, string>();
  for (let page = 1; page <= CI_PAGES; page++) {
    const r = await gh(["api", `repos/${pr.repo}/pulls/${pr.number}/reviews?per_page=100${page > 1 ? `&page=${page}` : ""}`], cwd);
    const list = r.code === 0 ? parseJson(r.stdout) : null;
    if (!Array.isArray(list)) return null;
    // Oldest first. A comment changes nothing about what somebody said before.
    for (const review of list as Json[]) {
      const login = (review.user as Json | null)?.login;
      if (typeof login === "string" && HAS_A_SAY.has(String(review.author_association)) && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(String(review.state))) last.set(login, String(review.state));
    }
    if (list.length < 100) return [...last].filter(([, state]) => state === "CHANGES_REQUESTED").map(([login]) => login);
  }
  return null;
}

export type MergeMethod = "squash" | "merge" | "rebase";

/** How the repo lets pull requests be merged: squash when it may be, else what it allows. */
export async function mergeMethod(gh: GhRunner, url: string, cwd: string): Promise<MergeMethod> {
  const pr = parsePrUrl(url);
  const r = pr && gh ? await gh(["api", `repos/${pr.repo}`], cwd) : null;
  const repo = r?.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
  if (repo?.allow_squash_merge !== false) return "squash";
  return repo.allow_merge_commit === true ? "merge" : repo.allow_rebase_merge === true ? "rebase" : "squash";
}

/**
 * Merges a PR (only with the table's auto-merge opt-in, A12), and only if the branch
 * still points at `sha`: a commit pushed after the check makes GitHub refuse.
 * `final`: GitHub's answer won't change by asking again. `down`: GitHub gave no answer about this pull request at all.
 */
export async function mergePr(gh: GhRunner, url: string, sha: string, cwd: string, method: MergeMethod = "squash"): Promise<{ merged: boolean; message: string; final?: boolean; down?: boolean }> {
  const pr = parsePrUrl(url);
  if (!pr || !gh) return { merged: false, message: "The GitHub CLI isn't available, so Roundtable can't merge." };
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return { merged: false, message: "The pull request's commit couldn't be read." };
  const r = await gh(["api", "-X", "PUT", `repos/${pr.repo}/pulls/${pr.number}/merge`, "-f", `merge_method=${method}`, "-f", `sha=${sha}`], cwd);
  const data = r.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
  if (data?.merged === true) return { merged: true, message: `Merged the pull request (${method === "merge" ? "merge commit" : method}).` };
  // 403 and "not allowed" are settings; "modified" and "not mergeable" can be over in a moment.
  const final = /HTTP 40[35]/.test(r.stderr) && !/modified|not mergeable|try .*again|rate limit/i.test(`${r.stderr} ${r.stdout}`);
  return { merged: false, message: `GitHub didn't merge it: ${ghSaid(r)}`, final, down: r.code !== 0 && (!/HTTP 4\d\d/.test(r.stderr) || rateLimited(r)) };
}

/**
 * Removes a finished task's worktree, only when it is under Roundtable's own worktrees
 * folder and everything in it is committed: a file that isn't may be the only copy.
 */
export async function removeWorktree(repoPath: string, worktree: string, dataDir: string): Promise<{ removed: boolean; message: string }> {
  const root = path.resolve(dataDir, "worktrees") + path.sep;
  const target = path.resolve(worktree);
  const inside = process.platform === "win32" ? target.toLowerCase().startsWith(root.toLowerCase()) : target.startsWith(root);
  if (!inside) return { removed: false, message: `Left ${target} alone: it isn't in Roundtable's worktrees folder.` };
  if (!existsSync(target)) {
    await forgetWorktree(repoPath, target);
    return { removed: true, message: "The worktree folder was gone already." };
  }
  const left = await uncommittedFiles(target);
  if (left === null) return { removed: false, message: `Kept the task's folder, because git couldn't say whether everything in it is committed: ${target}` };
  if (left.length > 0) {
    const more = left.length > 5 ? ` and ${left.length - 5} more` : "";
    return { removed: false, message: `Kept the task's folder, because it has changes that were never committed (${left.slice(0, 5).join(", ")}${more}): ${target}` };
  }
  const why = await deleteWorktree(repoPath, target);
  return why === null ? { removed: true, message: "Removed the task's worktree." } : { removed: false, message: `Couldn't remove the worktree: ${why}` };
}
