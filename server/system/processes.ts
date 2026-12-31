// The programs running on this computer: which one is an AI that an earlier Roundtable
// started, and what an AI left running. Numbers are used again (Windows does it soon),
// so a number alone never decides: nothing is ended without more to go by.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { POWERSHELL_ARGS, endOnly, powershell } from "./ending.js";
import { EARLY, isMember, startedByMember, type Known } from "./tree-watch.js";
import { runProgram } from "./which.js";
import { hasYourWindow, isShared, programName } from "./yours.js";

const isWin = process.platform === "win32";

export type Proc = {
  pid: number;
  parent: number;
  /** ms since 1970; null when the system doesn't say. */
  startedAt: number | null;
  /** The whole command line; null when the system doesn't show it. */
  command: string | null;
  /** Windows: the program's own file. */
  file?: string;
};

/** Set for every program an AI starts, so on Linux it can be told apart for sure. */
export const RUN_MARK = "ROUNDTABLE_RUN";

// ---- Listing ----

const LIST_WINDOWS = [
  "$ErrorActionPreference = 'Stop'",
  "try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }",
  "Get-CimInstance Win32_Process | ForEach-Object {",
  "  [PSCustomObject]@{ pid = $_.ProcessId; parent = $_.ParentProcessId; startedAt = $(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { $null }); command = $_.CommandLine; file = $_.ExecutablePath }",
  "} | ConvertTo-Json -Compress",
].join("\n");

const PS_ARGS = ["-A", "-ww", "-o", "pid=,ppid=,lstart=,command="];
const TIMEOUT = 15_000;

/** `ps` output: "  12    1 Tue Dec 29 09:48:01 2026 node server.js". */
export function parsePs(text: string): Proc[] {
  return text.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(line);
    if (!m || /<defunct>$/.test(m[4] ?? "")) return [];
    const at = Date.parse(m[3] ?? "");
    return [{ pid: Number(m[1]), parent: Number(m[2]), startedAt: Number.isNaN(at) ? null : at, command: m[4] ?? null }];
  });
}

/** What LIST_WINDOWS prints. */
export function parseWindows(text: string): Proc[] {
  const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
  return (Array.isArray(raw) ? raw : [raw]).flatMap((r: Partial<Proc>) =>
    typeof r.pid === "number" ? [{ pid: r.pid, parent: Number(r.parent ?? 0), startedAt: typeof r.startedAt === "number" ? r.startedAt : null, command: typeof r.command === "string" ? r.command : null, ...(typeof r.file === "string" ? { file: r.file } : {}) }] : [],
  );
}

function listCommand(): { file: string; args: string[] } {
  if (!isWin) return { file: "ps", args: PS_ARGS };
  return { file: powershell(), args: [...POWERSHELL_ARGS, "-EncodedCommand", Buffer.from(LIST_WINDOWS, "utf16le").toString("base64")] };
}

function read(code: number | null, stdout: string): Proc[] | null {
  if (code !== 0) return null;
  try {
    const list = isWin ? parseWindows(stdout) : parsePs(stdout);
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

/** Every program running now, or null when the system didn't say. */
export async function listProcesses(): Promise<Proc[] | null> {
  const { file, args } = listCommand();
  const r = await runProgram(file, args, { timeoutMs: TIMEOUT, maxOutput: 20_000_000, env: { ...process.env, LC_ALL: "C" } });
  return read(r.code, r.stdout);
}

/** The same, waiting for it: at the start and the end of Roundtable. */
export function listProcessesNow(timeout = TIMEOUT): Proc[] | null {
  const { file, args } = listCommand();
  const r = spawnSync(file, args, { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 20_000_000, env: { ...process.env, LC_ALL: "C" } });
  return read(r.status, r.stdout ?? "");
}

/** Does a process with this number exist? Says nothing about whose it is. */
export function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
  try {
    // Ended, but nobody has asked for its exit code yet.
    if (process.platform === "linux" && /\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, "utf8"))) return false;
  } catch {
    return false;
  }
  return true;
}

// ---- Whose is it? ----

/** How far the system's start time may be from the moment Roundtable noted (ms). */
const CLOCK_SLACK = 60_000;
/** Every AI is started with a prompt that names this file (A15). */
const PROMPT_FILE = ".roundtable/TASK.md";

/**
 * Is the process with a saved run's number still that run's AI? "yes" needs both: it
 * started when Roundtable started the AI, and its command line is the one Roundtable gives.
 */
export function isSavedSeat(p: Proc | undefined, savedAt: number): "yes" | "no" | "unknown" {
  if (!p) return "no";
  if (p.startedAt !== null && Math.abs(p.startedAt - savedAt) > CLOCK_SLACK) return "no";
  if (p.command === null) return "unknown";
  if (!p.command.includes(PROMPT_FILE)) return "no";
  return p.startedAt === null ? "unknown" : "yes";
}

/** Programs that run servers and watchers. Anything else in the task's folder may be your own editor. */
const RUNTIME = /^(?:node|bun|deno|npm|npx|python[\d.]*|py|ruby|php|java|go|cargo|dotnet|esbuild|cmd|powershell|pwsh|bash|sh)(?:\.exe|\.cmd)?$/i;

const isRuntime = (p: Proc) => RUNTIME.test(programName(p));

const sameSlashes = (s: string) => s.replace(/\\/g, "/").toLowerCase();

/** Does a command name this folder, or something in it? "task-1" isn't "task-12". */
function namesFolder(command: string | null, folder: string): boolean {
  const text = sameSlashes(command ?? "");
  const f = sameSlashes(folder);
  for (let at = text.indexOf(f); at >= 0; at = text.indexOf(f, at + 1)) if (!/[\w-]/.test(text[at + f.length] ?? "")) return true;
  return false;
}

/**
 * What a program that has ended left running, going by the list alone. Each of these was
 * started while it ran, and nothing alive started it: its line of parents ends at the
 * program or at one that was seen to belong to it (`known`), or (when the ones between are
 * gone too) its command names the task's folder. A server you started yourself has your
 * terminal or editor above it, so it isn't one.
 */
export function leftBehind(list: Proc[], o: { pid: number; from: number; to: number; folder: string; known?: Known[] }): Proc[] {
  const known = [...(o.known ?? []), { pid: o.pid, startedAt: null, from: o.from, to: o.to }];
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const early = (p: Proc) => p.startedAt === null || p.startedAt < o.from - Math.max(EARLY, 1000);
  return list.filter((p) => {
    // Without a command line nothing says what it is.
    if (p.pid === o.pid || early(p) || p.command === null) return false;
    let top = p;
    let named = false;
    // On a Mac a terminal or editor you opened ends the line too: only runtimes may be in it.
    let onlyRuntimes = true;
    const seen = new Set<number>();
    for (;;) {
      seen.add(top.pid);
      if (isShared(top) || hasYourWindow(top, o.folder)) return false;
      onlyRuntimes &&= isRuntime(top);
      named ||= namesFolder(top.command, o.folder);
      const above = byPid.get(top.parent);
      if (isMember(known, top) || startedByMember(known, top, above)) return true;
      // Off Windows, a program whose parent is gone moves to number 1. A later program that got the parent's number isn't the parent.
      const alone = !above || (!isWin && above.pid === 1) || (above.startedAt ?? 0) > (top.startedAt ?? 0);
      if (alone) return named && onlyRuntimes && (top.startedAt ?? 0) <= o.to + 1000;
      if (early(above) || seen.has(above.pid)) return false;
      top = above;
    }
  });
}

/** Linux only: the programs that carry a run's mark, except those to leave alone. */
export function marked(list: Proc[], mark: string, from: number): Proc[] {
  if (process.platform !== "linux") return [];
  return list.filter((p) => {
    if (p.pid === process.pid || (p.startedAt ?? 0) < from - CLOCK_SLACK || isShared(p) || hasYourWindow(p)) return false;
    try {
      return readFileSync(`/proc/${p.pid}/environ`, "utf8").split("\0").includes(`${RUN_MARK}=${mark}`);
    } catch {
      return false;
    }
  });
}

type Ended = { pid: number; from: number; to: number; folder: string; mark: string; known?: Known[] };

function leftOf(list: Proc[] | null, o: Ended): Proc[] {
  if (o.pid === 0) return [];
  const left = list ? (process.platform === "linux" ? marked(list, o.mark, o.from) : leftBehind(list, o)) : [];
  // The one that started the others first, so it doesn't start them again.
  endOnly(left.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)).map((p) => p.pid));
  return left;
}

/** Ends what a program that has ended left running, and returns it. Never throws. */
export async function endLeftRunning(o: Ended): Promise<Proc[]> {
  return leftOf(await listProcesses().catch(() => null), o);
}

/** The same, waiting for it: when Roundtable is closed. */
export function endLeftRunningNow(o: Ended[]): void {
  if (o.length === 0) return;
  // Windows gives a closed terminal only a few seconds.
  const list = listProcessesNow(4000);
  for (const one of o) leftOf(list, one);
}
