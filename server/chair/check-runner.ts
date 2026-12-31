// The check command in a task's folder (A8 step 1), with everything around it: one
// check at a time per project, the packages installed first, the folder put back
// after. No AI usage. When a first round fails, the command also runs once on the
// commit the task started from: if that fails too, the work isn't what is wrong.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import type { TableInfo } from "../../shared/types.js";
import { checkCommandProblem } from "../../shared/check-command.js";
import { baseRef, changedBetween } from "../git/base.js";
import { inCleanFolder, newFiles, withoutNotes, type PutBack } from "../git/check-folder.js";
import { fileList } from "../git/left-out.js";
import { git } from "../git/repo.js";
import { watchSettings } from "../git/shared-settings.js";
import { keepStash } from "../git/stash.js";
import { fetchSubmodules } from "../git/submodules.js";
import { deleteWorktree, forgetWorktree, headSha } from "../git/worktrees.js";
import { runCheckCommand } from "./check-command.js";
import { Going } from "./going.js";
import { forgetInstalls, installPackages, type InstallProblem } from "./install.js";

export type CommandOutcome =
  | { kind: "stopped" }
  /** The command ran, and says something about the work. */
  | { kind: "ran"; line: string; passed: boolean; output: string }
  /** Nothing an AI could fix: `why` is for you. */
  | { kind: "blocked"; line: string; output: string; why: string };

export type CheckRun = {
  table: TableInfo;
  worktree: string;
  signal: AbortSignal;
  say: (text: string) => void;
  /** A first round: a failure is also tried on the commit the task started from. */
  tryBase?: boolean;
};

type Ran = { line: string; passed: boolean; output: string; timedOut: boolean; code: number | null; problem: InstallProblem | null };

const isWin = process.platform === "win32";

/** Ignored files and folders of your own folder that the AIs' copies don't have. Names only: nobody opens them. */
const NOT_NEEDED = /(^|\/)(node_modules|\.git|\.roundtable|\.idea|\.vs|\.vscode|\.claude|\.codex|\.cache|\.turbo|\.parcel-cache|\.eslintcache|\.stylelintcache|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.nyc_output|coverage|logs?|tmp|temp|\.DS_Store|Thumbs\.db)\/?$|\.(log|tmp|pyc|swp|bak|tsbuildinfo)$/i;

export async function missingFiles(folder: string, worktree: string): Promise<string[]> {
  const r = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=normal"], { cwd: folder, timeoutMs: 60_000, maxOutput: 16_000_000 });
  if (r.code !== 0) return [];
  const files = r.stdout.split("\0").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3));
  // Settings files before folders: they are the usual reason.
  return files.filter((f) => !NOT_NEEDED.test(f) && !existsSync(path.join(worktree, f))).sort((a, b) => Number(a.endsWith("/")) - Number(b.endsWith("/")) || a.localeCompare(b));
}

export class CheckRunner {
  /** The last check in line, per project folder. */
  private readonly lines = new Map<string, Promise<void>>();
  /** Does the check command pass on this commit without any task's work? By project, commit and command. */
  private readonly bases = new Map<string, boolean>();

  private readonly going: Going;

  constructor(private readonly opts: { dataDir: string; timeoutMs?: number }) {
    this.going = new Going(opts.dataDir);
  }

  /** On startup, before any check: ends what the checks of a Roundtable that was killed left going. */
  endOld(): void {
    this.going.endOld();
  }

  private get timeoutMs(): number {
    return this.opts.timeoutMs ?? 15 * 60_000;
  }

  /** You changed something about the project and want to know again. */
  forget(table: TableInfo): void {
    for (const key of [...this.bases.keys()]) if (key.startsWith(`${table.id}\n`)) this.bases.delete(key);
  }

  async run(o: CheckRun): Promise<CommandOutcome> {
    const line = o.table.checkCommand ?? "";
    const words = checkCommandProblem(line, isWin);
    if (words) return { kind: "blocked", line, output: "", why: `The check command can't run like this. ${words} Change it in Table settings, then check again.` };
    return (await this.inTurn(o, () => this.inFolder(o, line))) ?? { kind: "stopped" };
  }

  /**
   * One check at a time per project: tests often share a port or a database. The time
   * limit starts when it is this one's turn. Null = stopped while it waited.
   */
  private async inTurn<T>(o: CheckRun, work: () => Promise<T>): Promise<T | null> {
    const key = isWin ? path.resolve(o.table.path).toLowerCase() : path.resolve(o.table.path);
    const before = this.lines.get(key);
    let next = () => {};
    const mine = new Promise<void>((r) => (next = r));
    const last = (before ?? Promise.resolve()).then(() => mine);
    this.lines.set(key, last);
    void last.then(() => this.lines.get(key) === last && this.lines.delete(key));
    try {
      if (before) {
        o.say("Another task's check is running. This one starts after it, because tests of one project can get in each other's way.");
        let stop = () => {};
        const stopped = new Promise<void>((r) => (stop = r));
        o.signal.addEventListener("abort", stop);
        if (!o.signal.aborted) await Promise.race([before, stopped]);
        o.signal.removeEventListener("abort", stop);
      }
      return o.signal.aborted ? null : await work();
    } finally {
      next();
    }
  }

  private async inFolder(o: CheckRun, line: string): Promise<CommandOutcome> {
    const r = await this.command(o, o.worktree, o.say);
    if (!r) return { kind: "stopped" };
    if (r.problem) {
      // A package the task itself added or changed is the AI's to fix.
      const from = r.problem.outside ? null : await this.startOf(o);
      const theirs = from !== null && (await changedBetween(o.worktree, from, "HEAD", r.problem.files));
      if (theirs) return { kind: "ran", line: r.problem.command, passed: false, output: r.problem.output };
      return { kind: "blocked", line: r.problem.command, output: r.problem.output, why: `Installing the project's packages failed (${r.problem.command}), so the check command didn't run. The work itself hasn't been tested. Fix what it says, then check again. You can also turn off "Install packages first" in Table settings.` };
    }
    if (!r.passed && o.tryBase) {
      const why = await this.baseProblem(o);
      if (o.signal.aborted) return { kind: "stopped" };
      if (why) return { kind: "blocked", line, output: r.output, why };
    }
    return { kind: "ran", line, passed: r.passed, output: r.output };
  }

  /** Install, then the command, in one folder. Null = stopped. */
  private async command(o: CheckRun, folder: string, say: (text: string) => void): Promise<Ran | null> {
    const { table, signal } = o;
    const line = table.checkCommand ?? "";
    let made: string[] = [];
    const { value, ...back } = await inCleanFolder(folder, async (): Promise<Ran | null> => {
      if (table.installFirst) {
        const i = await watchSettings(folder, "Installing the packages", say, () => installPackages(folder, { timeoutMs: this.timeoutMs, signal, going: this.going.note }));
        if (signal.aborted) return null;
        if (i.ran.length > 0) made = await newFiles(folder);
        if (i.ran.length > 0) say(`Installed the packages first: ${i.ran.join(", ")}.`);
        for (const s of i.skipped) say(`${s.command} failed, so packages may be missing there. The check goes on.`);
        if (i.failed) {
          say(`${i.failed.command} failed, so the check command can't run.`);
          return { line, passed: false, output: i.failed.output, timedOut: false, code: null, problem: i.failed };
        }
      }
      say(`Running the check command: ${line}`);
      const run = () => runCheckCommand(line, folder, { timeoutMs: this.timeoutMs, signal, going: this.going.note, onAgain: () => say("The computer slept while the check command ran, so it runs once more.") });
      const r = await withoutNotes(folder, () => keepStash(folder, say, () => watchSettings(folder, "The check command", say, run)));
      if (signal.aborted) return null;
      say(r.passed ? "The check command passed." : `The check command failed${r.timedOut ? " (it ran out of time)" : ` (exit code ${r.code ?? "none"})`}.`);
      return { line, passed: r.passed, output: r.output, timedOut: r.timedOut, code: r.code, problem: null };
    });
    if (made.length > 0) forgetInstalls(folder, made, [...back.removed, ...back.secrets]);
    if (value) this.sayPutBack(back, say);
    return value;
  }

  private sayPutBack(back: PutBack, say: (text: string) => void): void {
    if (back.restored.length > 0) say(`The check command changed files that git tracks: ${fileList(back.restored)}. They are back as the task committed them, because that is what the pull request holds.`);
    if (back.removed.length > 0) say(`Took out what the check made and .gitignore doesn't skip: ${fileList(back.removed)}.`);
  }

  /** The commit the task's branch started from (or last had the base merged in from). */
  private async startOf(o: CheckRun): Promise<string | null> {
    const r = await git(["merge-base", "HEAD", await baseRef(o.worktree, o.table.baseBranch)], { cwd: o.worktree });
    return r.code === 0 ? r.stdout.trim() || null : null;
  }

  /** Why a failed check isn't about the work, or null when it is (or when nobody can tell). */
  private async baseProblem(o: CheckRun): Promise<string | null> {
    const { table } = o;
    const sha = await this.startOf(o);
    if (!sha) return null;
    if (await this.bringsCommand(o, sha)) return null;
    const key = [table.id, sha, table.checkCommand, table.installFirst].join("\n");
    let passes = this.bases.get(key);
    if (passes === undefined) {
      if (sha === (await headSha(o.worktree))) passes = false;
      else {
        o.say(`Trying the check command once on ${table.baseBranch} without this task's work, to see whether it fails there too.`);
        const r = await this.onBase(o, sha);
        if (r === null || o.signal.aborted) return null;
        passes = r;
      }
      this.bases.set(key, passes);
    }
    if (passes) return null;
    const missing = await missingFiles(table.path, o.worktree);
    const lines = [`The check command also fails on ${table.baseBranch} without this task's work, so it can't tell whether the work is right. Nothing was sent back to the AI.`];
    if (missing.length > 0) {
      const example = missing.find((f) => !f.endsWith("/")) ?? null;
      lines.push(`Your folder has files that git ignores, so the AIs' copies don't have them: ${fileList(missing)}. The check may need one of them.`);
      if (example) lines.push(`If so, let the check command copy it in first:\n\n${copyLine(path.join(table.path, example), example)} && ${table.checkCommand}\n\n`);
      lines.push("Otherwise, fix");
    } else lines.push("Fix");
    return `${lines.join(" ").replace(/\n\n /g, "\n\n")} the check on ${table.baseBranch}, then check again. If fixing it is what this task is for, send feedback and the rounds go on. You can also approve the work as it is.`;
  }

  /** Did the task itself add what the command runs (a new project's package.json or test script)? Then the base fails without it, and that says nothing. */
  private async bringsCommand(o: CheckRun, sha: string): Promise<boolean> {
    const words = (o.table.checkCommand ?? "").split(/[\s;&|()"']+/).filter(Boolean);
    const at = async (commit: string, file: string) => {
      const r = await git(["show", `${commit}:./${file}`], { cwd: o.worktree, maxOutput: 4_000_000 });
      return r.code === 0 ? r.stdout : null;
    };
    const scripts = async (commit: string) => {
      try {
        return Object.keys((JSON.parse((await at(commit, "package.json")) ?? "{}") as { scripts?: object }).scripts ?? {});
      } catch {
        return [];
      }
    };
    const npm = words.some((w) => /^(npm|pnpm|yarn|bun)(\.cmd)?$/i.test(w));
    const [before, now] = npm ? [await scripts(sha), await scripts("HEAD")] : [[], []];
    for (const w of words.filter((x) => !now.includes(x))) {
      const file = w.replace(/\\/g, "/").replace(/^\.\//, "");
      // A file (test.mjs), or a folder the command works in (cd web && npm test).
      if (/^[\w@-][\w@./-]*$/.test(file) && (await at(sha, file)) === null && (await at("HEAD", file)) !== null) return true;
    }
    return words.some((w) => now.includes(w) && !before.includes(w));
  }

  /** Runs the command on `sha` in a folder made for it. Null = it couldn't be tried. */
  private async onBase(o: CheckRun, sha: string): Promise<boolean | null> {
    const { table } = o;
    const top = path.join(this.opts.dataDir, "worktrees", String(table.id));
    const folder = path.join(top, "base");
    const clear = async () => {
      if (existsSync(folder)) await deleteWorktree(table.path, folder);
      else await forgetWorktree(table.path, folder);
    };
    try {
      await clear();
      mkdirSync(top, { recursive: true });
      const made = await git(["worktree", "add", "--detach", "--quiet", folder, sha], { cwd: table.path, timeoutMs: 5 * 60_000 });
      if (made.code !== 0 || !existsSync(folder) || readdirSync(folder).length === 0) return null;
      await fetchSubmodules(folder);
      const r = await this.command(o, folder, () => undefined);
      return !r || r.problem ? null : r.passed;
    } catch {
      return null;
    } finally {
      await clear().catch(() => undefined);
    }
  }
}

/** A cmd or sh command that copies one of your files into the folder the check runs in. */
export function copyLine(from: string, to: string, windows = isWin): string {
  return windows ? `copy "${from}" "${to.replace(/\//g, "\\")}"` : `cp "${from}" "${to}"`;
}
