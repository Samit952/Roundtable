// Pushing an rt/ branch and opening its pull request (A12), with the user's own
// git and `gh` logins. Roundtable never merges and never pushes the base branch
// (A14 rule 3). PR text goes to `gh api --input <file>`, never on a command line (A15).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isSecretFile, redactSecrets } from "../secrets.js";
import { runProgram, which, type RunResult } from "../system/which.js";
import { git } from "./repo.js";
import { RT_DIR } from "./worktrees.js";

/** Runs `gh` with these arguments. Tests swap in a fake. Null = gh isn't installed. */
export type GhRunner = ((args: string[], cwd: string) => Promise<RunResult>) | null;

export function realGh(): GhRunner {
  return (args, cwd) => {
    const gh = which("gh");
    if (!gh) return Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: false, error: "gh isn't installed" });
    return runProgram(gh, args, { cwd, timeoutMs: 60_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } });
  };
}

/** Only Roundtable's own branches may be pushed: rt/<n>-<slug>. */
export function isRtBranch(branch: string, baseBranch: string): boolean {
  return /^rt\/\d+-[a-z0-9-]+$/.test(branch) && branch !== baseBranch;
}

function lastLine(r: RunResult): string {
  if (r.timedOut) return "timed out";
  if (r.error) return r.error;
  return redactSecrets((r.stderr || r.stdout).trim().split(/\r?\n/).slice(-2).join(" "));
}

/** What the branch is compared with: origin/<base> when the remote has it, else the local base. */
export async function baseRef(worktree: string, baseBranch: string): Promise<string> {
  const remote = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${baseBranch}^{commit}`], { cwd: worktree });
  return remote.code === 0 ? `origin/${baseBranch}` : baseBranch;
}

export async function commitsAheadOf(worktree: string, ref: string): Promise<number> {
  const r = await git(["rev-list", "--count", `${ref}..HEAD`], { cwd: worktree });
  const n = Number(r.stdout.trim());
  return r.code === 0 && Number.isInteger(n) ? n : 0;
}

// ---- The diff the Chair checks ----

export const DIFF_PER_FILE = 8_000;
export const DIFF_TOTAL = 40_000;

/**
 * Splits a unified diff into one block per file, drops secret files (A14 rule 6:
 * a seat could have committed a .env), hides secrets in the rest, and trims each
 * file and the whole. Pure, tested directly.
 */
export function trimDiff(patch: string, perFile = DIFF_PER_FILE, total = DIFF_TOTAL): { patch: string; truncated: boolean; hidden: string[] } {
  const blocks = patch.split(/^(?=diff --git )/m).filter((b) => b.trim());
  const out: string[] = [];
  const hidden: string[] = [];
  let used = 0;
  let truncated = false;
  for (const block of blocks) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(block);
    const file = m?.[2] ?? m?.[1] ?? "";
    if (isSecretFile(file) || (m?.[1] && isSecretFile(m[1]))) {
      hidden.push(file);
      continue;
    }
    let body = redactSecrets(block);
    if (body.length > perFile) {
      body = `${body.slice(0, perFile)}\n[... the rest of ${file} cut ...]\n`;
      truncated = true;
    }
    if (used + body.length > total) {
      truncated = true;
      out.push(`[... ${blocks.length - out.length - hidden.length} more file(s) cut ...]\n`);
      break;
    }
    used += body.length;
    out.push(body);
  }
  for (const f of hidden) out.push(`[${f}: a secret file, left out]\n`);
  return { patch: out.join(""), truncated, hidden };
}

/** What the whole branch changes against its base: what the pull request will hold. */
export async function branchDiff(worktree: string, baseBranch: string): Promise<{ stat: string; patch: string; truncated: boolean }> {
  const ref = await baseRef(worktree, baseBranch);
  const [stat, patch] = await Promise.all([
    git(["diff", "--stat", "--no-color", `${ref}...HEAD`], { cwd: worktree }),
    git(["diff", "--no-color", "--no-ext-diff", `${ref}...HEAD`], { cwd: worktree, timeoutMs: 30_000 }),
  ]);
  const trimmed = trimDiff(patch.code === 0 ? patch.stdout : "");
  return { stat: stat.code === 0 ? stat.stdout : "", patch: trimmed.patch, truncated: trimmed.truncated };
}

// ---- Push and pull request ----

export type PublishResult = {
  /** "pr": a PR is open. "pushed": pushed, but no PR (no gh, or gh failed). "nothing": no commits to merge. "local": no remote. "failed": the push failed. */
  outcome: "pr" | "pushed" | "nothing" | "local" | "failed";
  prUrl: string | null;
  /** Plain words for the log. */
  messages: string[];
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
};

type Json = Record<string, unknown>;
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Writes a JSON request body into the worktree's .roundtable folder for `gh api --input`. */
function bodyFile(worktree: string, name: string, data: unknown): string {
  const dir = path.join(worktree, RT_DIR);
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

  const remote = await git(["remote", "get-url", "origin"], { cwd: o.worktree });
  const ref = await baseRef(o.worktree, o.baseBranch);
  const ahead = await commitsAheadOf(o.worktree, ref);
  if (ahead === 0) return { outcome: "nothing", prUrl: null, messages: [`${o.branch} has no commits beyond ${ref}, so there is nothing to merge and no pull request.`] };
  if (remote.code !== 0) {
    return { outcome: "local", prUrl: null, messages: [`This project has no remote, so nothing was pushed. Merge ${o.branch} into ${o.baseBranch} yourself when you're happy.`] };
  }

  // An explicit refspec: only ever refs/heads/rt/..., never the base branch.
  const push = await git(["push", "origin", `HEAD:refs/heads/${o.branch}`], { cwd: o.worktree, timeoutMs: 2 * 60_000 });
  if (push.code !== 0) return { outcome: "failed", prUrl: null, messages: [`Couldn't push ${o.branch}: ${lastLine(push)}`] };
  messages.push(`Pushed ${o.branch}.`);

  const compare = o.githubRepo ? `https://github.com/${o.githubRepo}/compare/${o.baseBranch}...${o.branch}?expand=1` : null;
  const noPr = (why: string): PublishResult => ({ outcome: "pushed", prUrl: null, messages: [...messages, `${why}${compare ? ` Open the pull request here: ${compare}` : ""}`] });
  if (!o.githubRepo) return noPr("The remote isn't on GitHub, so Roundtable didn't open a pull request.");
  if (!o.gh) return noPr("The GitHub CLI isn't installed, so Roundtable didn't open a pull request.");

  const [owner] = o.githubRepo.split("/");
  const open = await o.gh(["api", `repos/${o.githubRepo}/pulls?state=open&head=${owner}:${o.branch}`], o.worktree);
  if (open.code === null && open.error === "gh isn't installed") return noPr("The GitHub CLI isn't installed, so Roundtable didn't open a pull request.");
  const existing = open.code === 0 ? parseJson(open.stdout) : null;
  if (Array.isArray(existing) && existing.length > 0) {
    const url = (existing[0] as Json).html_url;
    if (typeof url === "string") return { outcome: "pr", prUrl: url, messages: [...messages, `The pull request was open already, and now has the new commits: ${url}`] };
  }

  const file = bodyFile(o.worktree, "PR.json", { title: o.title, head: o.branch, base: o.baseBranch, body: o.body });
  const made = await o.gh(["api", "-X", "POST", `repos/${o.githubRepo}/pulls`, "--input", file], o.worktree);
  const pr = made.code === 0 ? (parseJson(made.stdout) as Json | null) : null;
  const url = typeof pr?.html_url === "string" ? pr.html_url : null;
  if (!url) return noPr(`Couldn't open the pull request: ${lastLine(made)}.`);
  messages.push(`Opened the pull request: ${url}`);

  // A11: request the user's review. GitHub refuses a review request from the PR's own author,
  // and the PR is opened with the user's own login, so this usually can't work; it never fails the task.
  const me = await o.gh(["api", "user", "--jq", ".login"], o.worktree);
  const login = me.code === 0 ? me.stdout.trim() : "";
  if (login && typeof pr?.number === "number") {
    const reviewFile = bodyFile(o.worktree, "REVIEWERS.json", { reviewers: [login] });
    const asked = await o.gh(["api", "-X", "POST", `repos/${o.githubRepo}/pulls/${pr.number}/requested_reviewers`, "--input", reviewFile], o.worktree);
    if (asked.code === 0) messages.push(`Asked ${login} to review it.`);
    else if (/author/i.test(`${asked.stdout} ${asked.stderr}`)) messages.push("GitHub doesn't let you request your own review on a pull request you opened, so no review request was sent. It's in your pull requests on GitHub.");
    else messages.push(`Couldn't request a review: ${lastLine(asked)}.`);
  }
  return { outcome: "pr", prUrl: url, messages };
}

/** "owner/name" and the number from a PR link. */
export function parsePrUrl(url: string): { repo: string; number: number } | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/.exec(url.trim());
  return m?.[1] && m[2] ? { repo: m[1], number: Number(m[2]) } : null;
}

/** The PR's state on GitHub: "merged", "closed", "open", or null when gh couldn't tell. */
export async function prState(gh: GhRunner, url: string, cwd: string): Promise<"merged" | "closed" | "open" | null> {
  const pr = parsePrUrl(url);
  if (!pr || !gh) return null;
  const r = await gh(["api", `repos/${pr.repo}/pulls/${pr.number}`], cwd);
  const data = r.code === 0 ? (parseJson(r.stdout) as Json | null) : null;
  if (!data) return null;
  if (data.merged === true || typeof data.merged_at === "string") return "merged";
  return data.state === "closed" ? "closed" : data.state === "open" ? "open" : null;
}

/** Removes a finished task's worktree, only when it is under Roundtable's own worktrees folder. */
export async function removeWorktree(repoPath: string, worktree: string, dataDir: string): Promise<{ removed: boolean; message: string }> {
  const root = path.resolve(dataDir, "worktrees") + path.sep;
  const target = path.resolve(worktree);
  const inside = process.platform === "win32" ? target.toLowerCase().startsWith(root.toLowerCase()) : target.startsWith(root);
  if (!inside) return { removed: false, message: `Left ${target} alone: it isn't in Roundtable's worktrees folder.` };
  if (!existsSync(target)) {
    await git(["worktree", "prune"], { cwd: repoPath });
    return { removed: true, message: "The worktree folder was gone already." };
  }
  const r = await git(["worktree", "remove", "--force", target], { cwd: repoPath, timeoutMs: 60_000 });
  return r.code === 0 ? { removed: true, message: "Removed the task's worktree." } : { removed: false, message: `Couldn't remove the worktree: ${lastLine(r)}` };
}
