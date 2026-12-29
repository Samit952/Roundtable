// The table's own check command (A8 step 1): run in the task's worktree after a
// run, costing no AI usage. It is a whole command line the user typed in the
// table's settings (like `npm.cmd run check`), so it goes through the shell:
// `cmd.exe /d /s /c "<line>"` on Windows. Never task text, never from a seat.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../secrets.js";
import { awakeTimeout } from "../system/awake.js";
import { OWN_GROUP, trackGroup, watchEnd } from "../system/ending.js";
import { freshEnv, runProgram, which } from "../system/which.js";

const isWin = process.platform === "win32";

/** The most output kept per command: the end, where the failures are. */
export const MAX_CHECK_OUTPUT = 8000;

export type CommandResult = { passed: boolean; code: number | null; output: string; timedOut: boolean; /** The computer slept while it ran. */ slept?: boolean };

/** Keeps the end of long output, with a line saying what was cut. */
export function tailOf(text: string, max = MAX_CHECK_OUTPUT): string {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (clean.length <= max) return clean;
  return `[... ${clean.length - max} characters cut ...]\n${clean.slice(clean.length - max)}`;
}

/** Runs one command line through the shell in `cwd`. The whole process tree is killed on timeout or abort. */
export function runShell(line: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = isWin
        ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { cwd, env: freshEnv(), windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] })
        : spawn("/bin/sh", ["-c", line], { cwd, env: freshEnv(), stdio: ["ignore", "pipe", "pipe"], ...OWN_GROUP });
      trackGroup(child);
    } catch (err) {
      resolve({ passed: false, code: null, output: `Couldn't start it: ${(err as Error).message}`, timedOut: false });
      return;
    }
    let out = "";
    const take = (d: string) => {
      out += d;
      // Keep memory bounded on chatty commands: only the end matters.
      if (out.length > MAX_CHECK_OUTPUT * 4) out = out.slice(out.length - MAX_CHECK_OUTPUT * 2);
    };
    child.stdout?.setEncoding("utf8").on("data", take);
    child.stderr?.setEncoding("utf8").on("data", take);
    let timedOut = false;
    let settled = false;
    const kill = () => ending.stop();
    const timer = awakeTimeout(opts.timeoutMs, () => {
      timedOut = true;
      kill();
    });
    const finish = (code: number | null, extra = "") => {
      if (settled) return;
      settled = true;
      timer.clear();
      opts.signal?.removeEventListener("abort", kill);
      const note = timedOut ? `\n[Stopped after ${Math.round(opts.timeoutMs / 60_000)} minutes.]` : "";
      resolve({ passed: code === 0 && !timedOut, code, output: tailOf(redactSecrets(out + extra + note)), timedOut, ...(timer.slept() ? { slept: true } : {}) });
    };
    child.on("error", (err) => finish(null, `\n${err.message}`));
    const ending = watchEnd(child, (code, leftBehind) => finish(code, leftBehind && !timedOut && !opts.signal?.aborted ? "\n[A program it started was still running. Roundtable ended that program and went on.]" : ""));
    if (opts.signal?.aborted) kill();
    else opts.signal?.addEventListener("abort", kill);
  });
}

/** The check command. After a sleep a failure may come from cut connections and late timers, so then it runs once more. */
export async function runCheckCommand(line: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal; onAgain?: () => void }): Promise<CommandResult> {
  const r = await runShell(line, cwd, opts);
  if (r.passed || !r.slept || opts.signal?.aborted) return r;
  opts.onAgain?.();
  return runShell(line, cwd, opts);
}

/**
 * A worktree has no node_modules (A12). When package.json is there and
 * node_modules isn't, install first: `npm ci` with a lockfile, else `npm install`.
 * Returns null when nothing needed installing. `again`: the packages the project asks for changed.
 */
export async function installIfNeeded(worktree: string, timeoutMs: number, again = false): Promise<(CommandResult & { command: string }) | null> {
  if (!existsSync(path.join(worktree, "package.json")) || (!again && existsSync(path.join(worktree, "node_modules")))) return null;
  const npm = which("npm");
  const verb = existsSync(path.join(worktree, "package-lock.json")) ? "ci" : "install";
  const command = `npm ${verb}`;
  if (!npm) return { command, passed: false, code: null, output: "npm isn't installed, or Roundtable can't find it.", timedOut: false };
  const r = await runProgram(npm, [verb, "--no-audit", "--no-fund"], { cwd: worktree, timeoutMs, maxOutput: MAX_CHECK_OUTPUT * 4, endLeftovers: true });
  const output = tailOf(redactSecrets(`${r.stdout}\n${r.stderr}${r.error ? `\n${r.error}` : ""}`));
  return { command, passed: r.code === 0 && !r.timedOut, code: r.code, output, timedOut: r.timedOut };
}
