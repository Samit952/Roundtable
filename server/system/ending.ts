// When is a started program done? "close" comes only when every program that holds
// its output has ended, so a test server left running in the background would keep a
// run or a check open for good. So: after "exit", a few seconds for the rest of the
// output, then go on, and end what the program left behind.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { LEAVE_ALONE } from "./yours.js";

const isWin = process.platform === "win32";

/** How long the output may take to end after the program itself has ended. */
export const CLOSE_GRACE_MS = 3000;
/** How long a program may take to end after it was killed. */
const KILL_GRACE_MS = 5000;

// ---- Process trees ----

/**
 * Off Windows a program started with OWN_GROUP leads a process group, so it and
 * everything it starts can be ended together. Windows has taskkill /T for that.
 */
export const OWN_GROUP = isWin ? {} : { detached: true };
const groups = new Set<number>();

function endGroups(): void {
  for (const pid of groups) kill(-pid);
}

/** Remembers a program started with OWN_GROUP until it and its output have ended. */
export function trackGroup(child: ChildProcess): void {
  const { pid } = child;
  if (isWin || pid === undefined) return;
  // A group of its own doesn't hear Ctrl+C in the terminal, so Roundtable passes its own end on.
  if (groups.size === 0 && !process.listeners("exit").includes(endGroups)) process.on("exit", endGroups);
  groups.add(pid);
  child.once("close", () => groups.delete(pid));
}

/** False when there was nothing to kill. */
function kill(pid: number): boolean {
  try {
    return process.kill(pid, "SIGKILL");
  } catch {
    return false;
  }
}

/** Kills a running process and all its children. */
export function killTree(pid: number): void {
  if (isWin) {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  // One that an earlier Roundtable started leads a group too. A number that leads none is no group's.
  kill(-pid);
  kill(pid);
}

/** How many numbers fit well in one command. */
const AT_ONCE = 100;

/**
 * Ends these programs. On Windows only them: what they started and isn't in the list, like
 * a browser with your tabs, stays.
 */
export function endOnly(pids: number[]): void {
  if (!isWin) return pids.forEach(killTree);
  for (let i = 0; i < pids.length; i += AT_ONCE) spawnSync("taskkill", ["/F", ...pids.slice(i, i + AT_ONCE).flatMap((pid) => ["/pid", String(pid)])], { stdio: "ignore", windowsHide: true });
}

/**
 * The PowerShell line that ends what a program left behind on Windows: processes
 * whose parent it was, made while it ran (times in ms since 1970), each with its
 * own children. A later process that got the same number for its parent isn't touched,
 * nor are the programs to leave alone (yours.ts).
 */
export function leftoversScript(pid: number, from: number, to: number): string {
  return [
    `Get-CimInstance Win32_Process -Filter "ParentProcessId=${Math.trunc(pid)}" | ForEach-Object {`,
    "$t = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()",
    `if ($t -ge ${Math.trunc(from) - 1000} -and $t -le ${Math.trunc(to) + 50} -and $_.Name -notmatch '${LEAVE_ALONE}') { & taskkill.exe /pid $_.ProcessId /T /F | Out-Null }`,
    "}",
  ].join("\n");
}

export const POWERSHELL_ARGS = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];

/** The PowerShell that comes with Windows, by its full path. */
export function powershell(): string {
  const root = process.env.SystemRoot ?? process.env.windir;
  return root ? path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
}

function endLeftovers(pid: number, from: number, to: number): void {
  if (!isWin) {
    // The group's number stays taken as long as one of its processes lives.
    if (groups.has(pid)) kill(-pid);
    return;
  }
  const script = Buffer.from(leftoversScript(pid, from, to), "utf16le").toString("base64");
  try {
    const helper = spawn(powershell(), [...POWERSHELL_ARGS, "-EncodedCommand", script], { stdio: "ignore", windowsHide: true });
    helper.on("error", () => undefined);
    helper.unref();
  } catch {
    // A company's rules can forbid PowerShell: then what is left stays.
  }
}

// ---- The end of a program ----

export type Ending = {
  /** Kills the program with everything it started; `onEnd` follows in any case. */
  stop: () => void;
};

/**
 * Calls `onEnd` once when the program is done: its exit code, and whether something
 * it started was still running, and was ended. Attach right after starting it.
 * `leftovers: "leave"` is for git and gh, whose background helpers may stay.
 */
export function watchEnd(child: ChildProcess, onEnd: (code: number | null, leftBehind: boolean) => void, opts: { leftovers?: "end" | "leave"; graceMs?: number } = {}): Ending {
  const startedAt = Date.now();
  let exitedAt: number | null = null;
  let code: number | null = null;
  let done = false;
  let timer: NodeJS.Timeout | null = null;

  const finish = (leftBehind: boolean) => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    onEnd(code, leftBehind);
  };
  const goOn = () => {
    if (done) return;
    if (exitedAt !== null && child.pid !== undefined && opts.leftovers !== "leave") endLeftovers(child.pid, startedAt, exitedAt);
    finish(true);
    child.stdout?.destroy();
    child.stderr?.destroy();
  };
  const within = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(goOn, ms);
  };

  child.once("exit", (c) => {
    code = c;
    exitedAt = Date.now();
    if (!done) within(opts.graceMs ?? CLOSE_GRACE_MS);
  });
  // First, while trackGroup still knows the group.
  child.prependOnceListener("close", (c) => {
    code = c;
    // Its output has ended, but a server that writes to a file or nowhere may still run.
    const left = !done && opts.leftovers !== "leave" && !isWin && child.pid !== undefined && groups.has(child.pid) && kill(-child.pid);
    finish(left);
  });
  return {
    stop: () => {
      if (done) return;
      // Its number may belong to another program once it has ended.
      if (exitedAt !== null || child.exitCode !== null || child.signalCode !== null) return goOn();
      if (child.pid !== undefined) killTree(child.pid);
      within(KILL_GRACE_MS);
    },
  };
}
