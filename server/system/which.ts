// Windows-safe binary lookup and spawning (A15 "Windows gotchas").
//
// - Find binaries with `where.exe`: the first folder on the PATH that has one, as in a
//   terminal, and in it .exe before .cmd/.bat, never .ps1 or the extensionless npm shim
//   (PowerShell may block .ps1; the shim is for sh).
// - Spawn .exe directly with an args array (no shell).
// - Spawn .cmd/.bat through `cmd.exe /d /s /c "<line>"` with every argument
//   quoted and cmd's special characters escaped.
// - Folders new in the registry's PATH are added on every lookup, so "check again" sees
//   a program installed after Roundtable started.
// - Kill whole process trees with `taskkill /T /F`.
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { packageRoot } from "../paths.js";
import { awakeTimeout } from "./awake.js";
import { OWN_GROUP, killTree, trackGroup, watchEnd } from "./ending.js";
import { OutputEnd } from "./output-end.js";

export { killTree };

const isWin = process.platform === "win32";

// ---------- PATH ----------

/** Expands %VAR% references the way Windows does for REG_EXPAND_SZ values. */
export function expandWinVars(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value.replace(/%([^%]+)%/g, (whole, name: string) => {
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
    return key !== undefined ? (env[key] ?? whole) : whole;
  });
}

/** Parses the value out of `reg.exe query <key> /v Path` output. */
export function parseRegQuery(output: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/i.exec(line);
    if (m?.[1] !== undefined) return m[1].trim();
  }
  return null;
}

/** Everything waits while reg.exe runs, so starts that come right after each other share one answer. */
const REG_KEEP_MS = 2000;
const regSaid = new Map<string, { at: number; list: string[] }>();

function regPath(key: string): string[] {
  const known = regSaid.get(key);
  if (known && performance.now() - known.at < REG_KEEP_MS) return known.list;
  const res = spawnSync("reg.exe", ["query", key, "/v", "Path"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
  const value = res.status === 0 && typeof res.stdout === "string" ? parseRegQuery(res.stdout) : null;
  const list = value ? expandWinVars(value).split(";") : [];
  regSaid.set(key, { at: performance.now(), list });
  return list;
}

/** Joins PATH lists, keeping the first of any duplicates (case-insensitive on Windows). */
export function mergePathLists(...lists: string[][]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const entry = raw.trim();
      if (!entry) continue;
      const key = isWin ? entry.toLowerCase().replace(/\\+$/, "") : entry;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out.join(path.delimiter);
}

// `npm start` puts Roundtable's own tools (tsc, eslint, vitest ...) first on the PATH and
// describes Roundtable in npm_ variables. A project's check, an install, a commit hook or
// a seat must find the project's tools or none, as in a terminal you open yourself.

/** Folders npm adds in front of the PATH when it runs a script. */
const FROM_NPM = /[\\/]node_modules[\\/]\.bin[\\/]?$|[\\/]node-gyp-bin[\\/]?$/;
const OWN_BIN = path.join(packageRoot, "node_modules", ".bin");
/** What npm says about the script it runs. Your own settings (registry, proxy, cache) stay. */
const ABOUT_THE_SCRIPT = /^(?:npm_(?:lifecycle|package)_.*|npm_command|npm_execpath|npm_node_execpath|npm_config_(?:local_prefix|global_prefix|user_agent|npm_version|node_gyp|init_module)|init_cwd|color)$/i;

/** PATH entries without the ones that came from npm starting Roundtable. */
export function outsidePath(entries: string[], startedByNpm: boolean): string[] {
  const first = startedByNpm ? entries.findIndex((e) => !FROM_NPM.test(e)) : 0;
  const same = (e: string) => (isWin ? path.resolve(e).toLowerCase() === OWN_BIN.toLowerCase() : path.resolve(e) === OWN_BIN);
  return entries.slice(first < 0 ? entries.length : first).filter((e) => !e || !same(e));
}

/** This process's variables as they were before npm started Roundtable, and without Roundtable's own settings. */
export function outsideEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const npm = env.npm_lifecycle_event !== undefined;
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    // ROUNDTABLE_ names are for this server alone. (The demo's fake seats read their speed.)
    if (/^roundtable_(?!demo_step_ms$)/i.test(k) || (npm && ABOUT_THE_SCRIPT.test(k))) continue;
    out[k] = k.toLowerCase() === "path" ? outsidePath((v ?? "").split(path.delimiter), npm).join(path.delimiter) : v;
  }
  return out;
}

/**
 * The PATH of the terminal Roundtable was started in, in its own order (a tool like fnm or a
 * Python venv puts its folder first for that one window), then the folders in the
 * registry it lacks: a program installed since then is found too.
 */
export function terminalPath(current: string[], machine: string[], user: string[]): string {
  return mergePathLists(current, machine, user);
}

/** The PATH for everything Roundtable starts. */
export function freshPath(): string {
  const current = outsidePath((process.env.PATH ?? process.env.Path ?? "").split(path.delimiter), process.env.npm_lifecycle_event !== undefined);
  if (!isWin) return current.join(path.delimiter);
  const machine = regPath("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment");
  const user = regPath("HKCU\\Environment");
  return terminalPath(current, machine, user);
}

/** outsideEnv() with PATH replaced by freshPath(). On Windows the key is "Path" in any case. */
export function freshEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(outsideEnv())) if (k.toLowerCase() !== "path") env[k] = v;
  env[isWin ? "Path" : "PATH"] = freshPath();
  return { ...env, ...extra };
}

// ---------- Lookup ----------

const EXT_RANK: Record<string, number> = { ".exe": 0, ".cmd": 1, ".bat": 2 };

/**
 * Picks the match a terminal would run from `where.exe` output (in PATH order): the first
 * folder with an .exe, .cmd or .bat, in that order within the folder. .ps1 and
 * extensionless shims are never picked.
 */
export function pickWhereResult(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("INFO:"));
  const folder = (file: string) => path.win32.dirname(file).toLowerCase();
  let best: { file: string; rank: number } | null = null;
  for (const file of lines) {
    const rank = EXT_RANK[path.extname(file).toLowerCase()];
    if (rank === undefined) continue;
    if (!best || (rank < best.rank && folder(file) === folder(best.file))) best = { file, rank };
  }
  return best?.file ?? null;
}

/** Only plain program names go to where.exe (it treats * ? and : specially). */
const NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Where each program was last found. */
const lastFound = new Map<string, string>();

/**
 * Finds a program on a fresh PATH. Returns its full path, or null.
 * Never cached: every call looks again. A look that gets no answer in time (a computer that
 * has just woken up) doesn't say the program is gone: then it is where it was, or looked for once more.
 */
export function which(name: string, env: NodeJS.ProcessEnv = freshEnv(), timeoutMs = 5000): string | null {
  if (!NAME_PATTERN.test(name)) throw new Error(`Not a program name: ${name}`);
  const look = (timeout: number) => spawnSync(isWin ? "where.exe" : "which", [name], { encoding: "utf8", windowsHide: true, timeout, env });
  let res = look(timeoutMs);
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") {
    const before = lastFound.get(name);
    if (before && existsSync(before)) return before;
    res = look(timeoutMs * 3);
  }
  // Exit code 1 = not found (where.exe prints an INFO line on stderr).
  const found = res.status !== 0 || typeof res.stdout !== "string" ? null : isWin ? pickWhereResult(res.stdout) : res.stdout.trim().split("\n")[0] || null;
  if (found) lastFound.set(name, found);
  return found;
}

/** First of the given absolute paths that exists. Used for apps that aren't on PATH. */
export function firstExisting(candidates: (string | undefined)[]): string | null {
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

// ---------- Spawning ----------

const CMD_META = /[()%!^"<>&|]/g;

/**
 * Quotes one argument for a cmd.exe command line (the cross-spawn method):
 * MSVCRT quoting, then every cmd special character escaped with ^ so cmd
 * passes it through literally. Throws on characters that can't be passed
 * safely: double quotes and line breaks. Task text never goes on a command
 * line anyway (A15), so this only ever sees paths and fixed flags.
 */
export function quoteCmdArg(arg: string): string {
  if (/["\r\n\0]/.test(arg)) throw new Error("Arguments to a .cmd program can't contain quotes or line breaks");
  // Backslashes before the closing quote must be doubled.
  const quoted = `"${arg.replace(/(\\*)$/, "$1$1")}"`;
  return quoted.replace(CMD_META, "^$&");
}

/**
 * The full `/c` line for cmd.exe. The outer quotes are what /s strips.
 * The program path is in plain quotes (cmd finds the program by them, and
 * inside them & ( ) are literal). The arguments use the escaped form above.
 */
export function buildCmdLine(file: string, args: readonly string[]): string {
  if (/["%\r\n\0]/.test(file)) throw new Error(`Can't run a .cmd program from this path: ${file}`);
  return `""${file}" ${args.map(quoteCmdArg).join(" ")}"`.replace(/ "$/, '"');
}

export function isCmdShim(file: string): boolean {
  return isWin && /\.(cmd|bat)$/i.test(file);
}

/**
 * Spawns a resolved program (a full path from which()) safely on Windows.
 * Never uses `shell: true`.
 */
export function spawnProgram(file: string, args: readonly string[], opts: SpawnOptions = {}): ChildProcess {
  const base: SpawnOptions = { windowsHide: true, ...opts, env: opts.env ?? freshEnv() };
  if (isCmdShim(file)) {
    const comspec = process.env.ComSpec ?? "cmd.exe";
    return spawn(comspec, ["/d", "/s", "/c", buildCmdLine(file, args)], { ...base, windowsVerbatimArguments: true });
  }
  const child = spawn(file, [...args], base);
  if (base.detached) trackGroup(child);
  return child;
}

export type RunResult = {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the program couldn't be started at all. */
  error?: string;
  /** With `onlyEnd`: how many characters came before `stdout`. */
  dropped?: number;
  /** The computer slept while it ran, so a failure may not be its own. */
  slept?: boolean;
};

export type RunOptions = {
  cwd?: string;
  /** Counts only while the computer is awake. */
  timeoutMs?: number;
  /** Ends the program with everything it started. */
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  /** Cap on captured output per stream, so a chatty program can't eat memory. */
  maxOutput?: number;
  /** For a program whose last words count: both streams come as one in `stdout`, and `maxOutput` keeps the end. */
  onlyEnd?: boolean;
  /** A project's own scripts run in it (npm install): what it leaves running is ended with it. */
  endLeftovers?: boolean;
  /** Hears its process number once it has started. */
  onStart?: (pid: number) => void;
};

/** Runs a program to completion, capturing its output, with a timeout that kills the whole tree. */
export function runProgram(file: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const { cwd, timeoutMs = 10_000, env, maxOutput = 1_000_000, onlyEnd = false, endLeftovers = false, signal, onStart } = opts;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnProgram(file, args, { cwd, env: env ?? freshEnv(), stdio: ["ignore", "pipe", "pipe"], ...(endLeftovers ? OWN_GROUP : {}) });
    } catch (err) {
      resolve({ code: null, stdout: "", stderr: "", timedOut: false, error: (err as Error).message });
      return;
    }
    if (child.pid !== undefined) onStart?.(child.pid);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const end = onlyEnd ? new OutputEnd(maxOutput) : null;
    child.stdout?.setEncoding("utf8").on("data", (d: string) => {
      if (end) end.add(d);
      else if (stdout.length < maxOutput) stdout += d;
    });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => {
      if (end) end.add(d);
      else if (stderr.length < maxOutput) stderr += d;
    });
    const stop = () => ending.stop();
    const timer = awakeTimeout(timeoutMs, () => {
      timedOut = true;
      stop();
    });
    const finish = (result: RunResult) => {
      if (settled) return;
      settled = true;
      const r = end ? { ...result, stdout: end.text, dropped: end.dropped } : result;
      timer.clear();
      signal?.removeEventListener("abort", stop);
      resolve(timer.slept() ? { ...r, slept: true } : r);
    };
    child.on("error", (err) => finish({ code: null, stdout, stderr, timedOut, error: err.message }));
    const ending = watchEnd(child, (code) => finish({ code, stdout, stderr, timedOut }), { leftovers: endLeftovers ? "end" : "leave" });
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop);
  });
}
