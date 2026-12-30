// The one look at what is about to leave this computer, right before every push of
// a task's branch. It reads every commit that isn't on the remote yet, not only the
// files as they are now: a file added in one commit and deleted in the next still goes out.
//
// To add a check: write a `Look` and put it in LOOKS. Whatever it finds stops the
// push, puts the task in Needs you and is listed there.
import { createHash } from "node:crypto";
import { holdKind, type PushHold, type PushHoldItem } from "../../shared/types.js";
import { isSecretFile, redactSecrets } from "../secrets.js";
import { awakeTimeout } from "../system/awake.js";
import { spawnProgram, killTree } from "../system/which.js";
import { isKeyBody, knownKeys, startsPrivateKey } from "./known-keys.js";
import { nestedFeedback, nestedRepos } from "./nested.js";
import { git, gitBinary, gitEnv } from "./repo.js";
import { writeRoundtableFile } from "./worktrees.js";

/** Something that must not be pushed without your word. `id` stays the same as long as the thing itself does. */
export type Finding = PushHoldItem & { id: string };

/** What every check gets: the worktree, the commits to look at (`git log` arguments) and what the branch is compared with. */
export type Outgoing = { worktree: string; tip: string; range: string[]; base: string };

/** Returns what it found, or null when it couldn't look. */
export type Look = (out: Outgoing) => Promise<Finding[] | null>;

const MAX_FINDINGS = 200;
const LOOK_TIMEOUT = 5 * 60_000;
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Files whose name says they hold secrets (.env, *.pem, id_rsa ...). .env.example and its kind are meant to be shared. */
const secretFiles: Look = async ({ worktree, tip, range }) => {
  const r = await git(["log", "--format=", "-z", "--name-only", "--no-renames", "--cc", "--diff-filter=d", ...range], { cwd: worktree, timeoutMs: LOOK_TIMEOUT, maxOutput: 64_000_000 });
  if (r.code !== 0) return null;
  const files = [...new Set(r.stdout.split("\0").filter((f) => f && isSecretFile(f)))].slice(0, MAX_FINDINGS);
  return Promise.all(
    files.map(async (file) => {
      const blob = await git(["rev-parse", "--verify", "--quiet", `${tip}:${file}`], { cwd: worktree });
      return { kind: "secret", file, line: null, what: "a file that usually holds secrets", id: `file:${file}:${blob.stdout.trim()}` };
    }),
  );
};

/** A path as git prints it: plain, or in quotes with escapes ("caf\303\251.md"). */
export function unquotePath(name: string): string {
  if (!name.startsWith('"')) return name;
  const simple: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, "\\": 92 };
  const bytes: Buffer[] = [];
  for (const m of name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g)) {
    bytes.push(m[1] ? Buffer.from([parseInt(m[1], 8)]) : m[2] ? Buffer.from([simple[m[2]] ?? m[2].charCodeAt(0)]) : Buffer.from(m[3] ?? "", "utf8"));
  }
  return Buffer.concat(bytes).toString("utf8");
}

/** The file named in a diff header ("b/caf\303\251.md"). */
const headerPath = (raw: string) => unquotePath(raw.replace(/\t$/, "")).replace(/^b\//, "");

/** Reads `git log -p` line by line and keeps the known keys in added lines and commit messages. Tested directly. */
export class KeyReader {
  readonly found: Finding[] = [];
  private readonly ids = new Set<string>();
  private part: "message" | "header" | "hunk" = "header";
  private file = "";
  private line = 0;
  private marks = 1;
  /** Added lines left in which a private key's own text may follow its first line. */
  private pem: { left: number; line: number } | null = null;

  push(text: string): void {
    if (text.startsWith("\x01")) {
      // \x01<message>\x01 around each commit's message.
      this.part = this.part === "message" ? "header" : "message";
      if (this.part === "message") this.add("a commit message", null, text.slice(1));
      return;
    }
    if (this.part === "message") return this.add("a commit message", null, text);
    const hunk = /^(@@+) .*?\+(\d+)(?:,\d+)? \1/.exec(text);
    if (hunk?.[1]) {
      this.part = "hunk";
      this.marks = hunk[1].length - 1;
      this.line = Number(hunk[2]);
      this.pem = null;
      return;
    }
    // Inside a hunk every line starts with a mark, so "diff" can only be the next file.
    if (/^diff --/.test(text)) {
      this.part = "header";
      return;
    }
    if (this.part === "header") {
      if (text.startsWith("+++ ")) this.file = headerPath(text.slice(4));
      return;
    }
    const mark = text.slice(0, this.marks);
    if (mark.startsWith("\\") || mark.includes("-")) return;
    if (/^\++$/.test(mark)) this.add(this.file, this.line, text.slice(this.marks));
    this.line++;
  }

  private add(file: string, line: number | null, text: string): void {
    // PowerShell writes some files as UTF-16; without its zero bytes the text reads the same.
    const plain = text.replace(/\0/g, "");
    for (const k of knownKeys(plain)) this.keep(file, line, k.what, k.match);
    if (startsPrivateKey(plain)) {
      this.pem = { left: 5, line: line ?? 0 };
      return;
    }
    if (!this.pem) return;
    if (isKeyBody(plain)) this.keep(file, line === null ? null : this.pem.line, "a private key", plain.trim());
    this.pem = isKeyBody(plain) || this.pem.left <= 1 ? null : { ...this.pem, left: this.pem.left - 1 };
  }

  private keep(file: string, line: number | null, what: string, match: string): void {
    const id = `key:${file}:${hash(match)}`;
    if (this.ids.has(id) || this.found.length >= MAX_FINDINGS) return;
    this.ids.add(id);
    this.found.push({ kind: "secret", file, line, what: `what looks like ${what}`, id });
  }
}

/** Said out loud, because the user's git settings can write the names in other ways. */
const PLAIN_PATCH = ["-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "-c", "core.quotePath=true"];
const LOG_PATCH = [
  ...["-c", "log.showRoot=true", ...PLAIN_PATCH],
  ...["log", "--format=%x01%B%n%x01", "-p", "--cc", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-show-signature", "--submodule=short"],
];

/** Runs git and hands over its output line by line: a branch can be bigger than memory should hold. False when git failed. */
function eachLine(worktree: string, args: string[], line: (text: string) => void): Promise<boolean> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnProgram(gitBinary(), args, { cwd: worktree, env: gitEnv(worktree), stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return resolve(false);
    }
    const { pid } = child;
    const timer = awakeTimeout(LOOK_TIMEOUT, () => pid !== undefined && killTree(pid));
    let rest = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop() ?? "";
      for (const l of lines) line(l);
    });
    child.on("error", () => (timer.clear(), resolve(false)));
    child.on("close", (code) => {
      timer.clear();
      if (rest) line(rest);
      resolve(code === 0);
    });
  });
}

/** Known keys in the lines the commits add. */
const keysInCode: Look = async ({ worktree, range }) => {
  const reader = new KeyReader();
  return (await eachLine(worktree, [...LOG_PATCH, ...range], (l) => reader.push(l))) ? reader.found : null;
};

/** Files with conflict marker lines that the base branch doesn't have. Only the files as they are now count: a later commit can have resolved them. */
const conflictMarkers: Look = async ({ worktree, tip, base }) => {
  const at = new Map<string, number>();
  let file = "";
  let line = 0;
  const read = (text: string) => {
    const hunk = /^@@ .*?\+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) line = Number(hunk[1]) - 1;
    else if (text.startsWith("diff --git ")) line = 0;
    else if (line === 0 && text.startsWith("+++ ")) file = headerPath(text.slice(4));
    else if (text.startsWith("+")) {
      line++;
      // Eight signs in a file that both sides renamed.
      if (/^\+(<{7,8}|>{7,8})([ \r]|$)/.test(text) && !at.has(file)) at.set(file, line);
    }
  };
  const args = [...PLAIN_PATCH, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", `${base}...${tip}`, "--"];
  if (!(await eachLine(worktree, args, read))) return null;
  return Promise.all(
    [...at].slice(0, MAX_FINDINGS).map(async ([f, n]) => {
      const blob = await git(["rev-parse", "--verify", "--quiet", `${tip}:${f}`], { cwd: worktree });
      return { kind: "conflict", file: f, line: n, what: "a merge conflict that isn't resolved", id: `conflict:${f}:${blob.stdout.trim()}` };
    }),
  );
};

/** Folders whose files no commit of this project holds. */
const ownGit: Look = async ({ worktree }) =>
  (await nestedRepos(worktree))?.map((n) => ({
    kind: "missing",
    file: n.path,
    line: null,
    what: n.kind === "repo" ? "a folder with its own .git, so its files aren't in the pull request" : "a submodule with changes that this pull request can't hold",
    id: `git:${n.path}`,
  })) ?? null;

const LOOKS: Look[] = [secretFiles, keysInCode, conflictMarkers, ownGit];

/** Every commit of `tip` that isn't on the remote yet. */
function outgoing(worktree: string, tip: string, base: string): Outgoing {
  return { worktree, tip, base, range: [tip, "--not", "--remotes=origin", "--"] };
}

async function lookThrough(out: Outgoing): Promise<Finding[] | null> {
  const all = await Promise.all(LOOKS.map((look) => look(out)));
  return all.some((f) => f === null) ? null : all.flatMap((f) => f ?? []);
}

/**
 * The secrets a merge of `tip` would bring into `base`: only the files as they are now,
 * since a squash leaves the earlier commits behind. Null when it couldn't look.
 */
export async function secretsInMerge(worktree: string, tip: string, base: string): Promise<Finding[] | null> {
  const range = `${base}...${tip}`;
  const names = await git(["diff", "--name-only", "-z", "--no-renames", "--diff-filter=d", range, "--"], { cwd: worktree, timeoutMs: LOOK_TIMEOUT, maxOutput: 64_000_000 });
  if (names.code !== 0) return null;
  const files = names.stdout.split("\0").filter((f) => f && isSecretFile(f));
  const reader = new KeyReader();
  const read = await eachLine(worktree, [...PLAIN_PATCH, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", range, "--"], (l) => reader.push(l));
  return read ? [...files.slice(0, MAX_FINDINGS).map((file) => ({ kind: "secret" as const, file, line: null, what: "a file that usually holds secrets", id: `file:${file}` })), ...reader.found] : null;
}

/** How the log says that you chose to push what was found. */
export const PUSHED_ANYWAY = "You chose to push these anyway:";

/** The same findings give the same key, so your "push it anyway" covers exactly what you were shown. */
function holdKey(found: Finding[]): string {
  return hash(found.map((f) => f.id).sort().join("\n"));
}

/**
 * The branch's unpushed work as one commit: the files as they are now, on top of what
 * the remote already has. Returns its sha; no branch moves. Null when there is nothing to build it on.
 */
async function asOneCommit(worktree: string, tip: string, base: string): Promise<string | null> {
  const run = async (args: string[]) => {
    const r = await git(args, { cwd: worktree });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  if ((await run(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])) !== null) return null;
  const list = await run(["rev-list", "--boundary", tip, "--not", "--remotes=origin", base, "--"]);
  const edges = (list ?? "").split(/\s+/).flatMap((l) => (l.startsWith("-") ? [l.slice(1)] : []));
  if (edges.length === 0) return null;
  const parents = (await run(["merge-base", "--independent", ...edges]))?.split(/\s+/).filter(Boolean) ?? [];
  if (parents.length === 0) return null;
  // The task's own pushed commit goes first, a merged-in base after it.
  const inBase = new Map<string, boolean>();
  for (const p of parents) inBase.set(p, (await run(["merge-base", "--is-ancestor", p, base])) !== null);
  parents.sort((a, b) => Number(inBase.get(a)) - Number(inBase.get(b)));
  const subjects = (await run(["log", "--reverse", "--no-merges", "--format=%s", tip, "--not", "--remotes=origin", base, "--"]))?.split(/\r?\n/).filter(Boolean) ?? [];
  const message = subjects.length > 1 ? [subjects.at(-1), "", ...subjects.map((s) => `- ${s}`)].join("\n") : (subjects[0] ?? "Task changes");
  const file = writeRoundtableFile(worktree, "COMMIT_MSG", `${redactSecrets(message)}\n`);
  return run(["commit-tree", `${tip}^{tree}`, ...parents.flatMap((p) => ["-p", p]), "-F", file]);
}

/** `tip`: the commit that was looked through, the only one to push. */
export type BeforePush = { ok: true; messages: string[]; tip: string } | { ok: false; hold: PushHold | null; reason: string };

const HOLD_REASON: Record<PushHoldItem["kind"], string> = {
  secret: "The branch holds what looks like a secret",
  conflict: "Some files still hold conflict markers",
  missing: "Some of the work isn't in the branch",
};

/** "src/client.ts, line 4: what looks like a GitHub token" */
export function holdLine(item: PushHoldItem): string {
  return `${item.file}${item.line === null ? "" : `, line ${item.line}`}: ${item.what}`;
}

/** The start of the part about conflict markers in holdFeedback. */
export const MARKERS_FEEDBACK = "These files still hold conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`), so nothing was pushed:";

/** The start of the part about secrets in holdFeedback. */
export const HOLD_FEEDBACK = "Roundtable didn't push this branch, because of these:";

/** What the seat is told when you send feedback about a stopped push. */
export function holdFeedback(hold: PushHold): string {
  const secrets = hold.items.filter((i) => i.kind === "secret");
  const conflicts = hold.items.filter((i) => i.kind === "conflict");
  const missing = hold.items.filter((i) => i.kind === "missing");
  const parts: string[] = [];
  if (secrets.length > 0) {
    parts.push(
      [
        HOLD_FEEDBACK,
        ...secrets.slice(0, 50).map((i) => `- ${holdLine(i)}`),
        "Take each one out of the files as they are now: remove the file, or read the value from the environment. Don't copy the value anywhere else. You don't have to change earlier commits; Roundtable leaves them out.",
      ].join("\n"),
    );
  }
  if (conflicts.length > 0) {
    parts.push(
      [
        MARKERS_FEEDBACK,
        ...conflicts.slice(0, 50).map((i) => `- ${i.file}${i.line === null ? "" : `, line ${i.line}`}`),
        "In each one, keep what both sides are for and take the marker lines out.",
      ].join("\n"),
    );
  }
  if (missing.length > 0) parts.push(nestedFeedback(missing.map((i) => i.file)));
  return parts.join("\n\n");
}

/**
 * Looks through what a push of the worktree's branch would send. When only older
 * commits hold something and the files no longer do, the unpushed commits become one
 * commit without it, so taking it out of the files is always enough. `anyway` is the
 * key of a hold you were shown and chose to push. `base` is what the branch is compared with.
 */
export async function beforePush(o: { worktree: string; branch: string; base: string; anyway?: string | null }): Promise<BeforePush> {
  const { worktree } = o;
  const couldnt: BeforePush = { ok: false, hold: null, reason: "Roundtable couldn't look through the new commits for secrets, so it didn't push them." };
  const head = await git(["rev-parse", "HEAD"], { cwd: worktree });
  const tip = head.stdout.trim();
  if (head.code !== 0 || !tip) return couldnt;
  const all = await lookThrough(outgoing(worktree, tip, o.base));
  if (all === null) return couldnt;
  if (all.length === 0) return { ok: true, messages: [], tip };

  const on = await git(["symbolic-ref", "--quiet", "HEAD"], { cwd: worktree });
  const one = on.stdout.trim() === `refs/heads/${o.branch}` ? await asOneCommit(worktree, tip, o.base) : null;
  const now = one ? await lookThrough(outgoing(worktree, one, o.base)) : all;
  if (now === null) return couldnt;

  const key = holdKey(now);
  if (now.length > 0 && o.anyway !== key) {
    const items = now.map(({ kind, file, line, what }) => ({ kind, file, line, what }));
    const more = items.length > 10 ? ` And ${items.length - 10} more.` : "";
    return {
      ok: false,
      hold: { key, items },
      reason: `Nothing was pushed. ${HOLD_REASON[holdKind(items)]}: ${items.slice(0, 10).map((i) => `${holdLine(i)}.`).join(" ")}${more}`,
    };
  }
  const messages = now.length > 0 ? [`${PUSHED_ANYWAY} ${now.slice(0, 10).map(holdLine).join("; ")}.`] : [];
  const left = new Set(now.map((f) => f.id));
  let push = tip;
  if (one && all.some((f) => !left.has(f.id))) {
    // Same files, so the worktree and its index stay as they are.
    const moved = await git(["update-ref", "-m", "roundtable: one commit", "HEAD", one, tip], { cwd: worktree });
    if (moved.code !== 0) return couldnt;
    const gone = [...new Set(all.filter((f) => !left.has(f.id)).map((f) => f.file))];
    messages.push(`An earlier commit held something that isn't in the files anymore (${gone.slice(0, 5).join(", ")}). Roundtable made the unpushed commits into one, without it.`);
    push = one;
  }
  return { ok: true, messages, tip: push };
}
