// The table's own check command (A8 step 1): run in the task's worktree after a
// run, costing no AI usage. It is a whole command line the user typed in the
// table's settings (like `npm.cmd run check`), so it goes through the shell:
// `cmd.exe /d /s /c "<line>"` on Windows. Never task text, never from a seat.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { configParameters, copySettings } from "../git/repo.js";
import { redactSecrets } from "../secrets.js";
import { awakeTimeout } from "../system/awake.js";
import { OutputEnd } from "../system/output-end.js";
import { OWN_GROUP, trackGroup, watchEnd } from "../system/ending.js";
import { RUN_MARK, endLeftRunning } from "../system/processes.js";
import { LOOK_EVERY, watchFamily } from "../system/tree-watch.js";
import { freshEnv } from "../system/which.js";
import type { NoteGoing } from "./going.js";

const isWin = process.platform === "win32";

/** The most output kept per command: the end, where the failures are. */
export const MAX_CHECK_OUTPUT = 8000;

export type CommandResult = { passed: boolean; code: number | null; output: string; timedOut: boolean; /** The computer slept while it ran. */ slept?: boolean };

/** Keeps the end of long output, with a line saying what was cut. `dropped`: what is missing before `text` already. */
export function tailOf(text: string, dropped = 0, max = MAX_CHECK_OUTPUT): string {
  const clean = text.replace(/\r\n/g, "\n").trim();
  const cut = Math.max(0, clean.length - max);
  if (cut + dropped === 0) return clean;
  return `[... ${cut + dropped} characters cut ...]\n${clean.slice(cut)}`;
}

/** Runs one command line through the shell in `cwd`. The whole process tree is killed on timeout or abort. */
export function runShell(line: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal; going?: NoteGoing }): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    const from = Date.now();
    const mark = `check ${randomUUID()}`;
    const env = { ...freshEnv(configParameters(copySettings(cwd))), [RUN_MARK]: mark };
    try {
      child = isWin
        ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", "pipe", "pipe"] })
        : spawn("/bin/sh", ["-c", line], { cwd, env, stdio: ["ignore", "pipe", "pipe"], ...OWN_GROUP });
      trackGroup(child);
    } catch (err) {
      resolve({ passed: false, code: null, output: `Couldn't start it: ${(err as Error).message}`, timedOut: false });
      return;
    }
    const gone = child.pid === undefined ? undefined : opts.going?.({ pid: child.pid, from, folder: cwd, mark });
    const family = watchFamily(child.pid, from, LOOK_EVERY.check);
    const out = new OutputEnd(MAX_CHECK_OUTPUT * 2);
    const take = (d: string) => out.add(d);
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
      gone?.();
      opts.signal?.removeEventListener("abort", kill);
      const note = timedOut ? `\n[Stopped after ${Math.round(opts.timeoutMs / 60_000)} minutes.]` : "";
      resolve({ passed: code === 0 && !timedOut, code, output: tailOf(redactSecrets(out.text + extra + note), out.dropped), timedOut, ...(timer.slept() ? { slept: true } : {}) });
    };
    child.on("error", (err) => finish(null, `\n${err.message}`));
    const ending = watchEnd(child, (code, leftBehind) => {
      timer.clear();
      const done = () => finish(code, leftBehind && !timedOut && !opts.signal?.aborted ? "\n[A program it started was still running. Roundtable ended that program and went on.]" : "");
      const ended = endLeftRunning({ pid: child.pid ?? 0, from, to: Date.now(), folder: cwd, mark, known: family() });
      // What is left can still write in the folder, which is put back next. A stop doesn't wait for it.
      if (opts.signal?.aborted) return done();
      opts.signal?.addEventListener("abort", done, { once: true });
      void ended.then(done);
    });
    if (opts.signal?.aborted) kill();
    else opts.signal?.addEventListener("abort", kill);
  });
}

/** The check command. After a sleep a failure may come from cut connections and late timers, so then it runs once more. */
export async function runCheckCommand(line: string, cwd: string, opts: { timeoutMs: number; signal?: AbortSignal; going?: NoteGoing; onAgain?: () => void }): Promise<CommandResult> {
  const r = await runShell(line, cwd, opts);
  if (r.passed || !r.slept || opts.signal?.aborted) return r;
  opts.onAgain?.();
  return runShell(line, cwd, opts);
}
