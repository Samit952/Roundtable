// Keeps the computer from going to sleep on idle while seats are working (A13).
// On Windows a small PowerShell helper calls SetThreadExecutionState
// (ES_CONTINUOUS | ES_SYSTEM_REQUIRED) and holds it until Roundtable closes its
// input; Windows also lets go when the helper exits. On a Mac, `caffeinate -i`
// does the same. Closing the lid still sleeps a laptop if Windows is set to.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Database } from "better-sqlite3";
import type { PowerSettings } from "../../shared/types.js";
import type { EventBus } from "../events.js";
import { killTree } from "./which.js";

const KEY = "power.keepAwake";

/** The helper script. Fixed text: nothing from a task or the user goes in. */
export const WINDOWS_SCRIPT = [
  "$sig = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
  "$k = Add-Type -MemberDefinition $sig -Name Power -Namespace Roundtable -PassThru",
  // ES_CONTINUOUS | ES_SYSTEM_REQUIRED
  "[void]$k::SetThreadExecutionState([uint32]2147483649)",
  // Holds until Roundtable closes stdin (or dies).
  "[void][Console]::In.ReadLine()",
  // ES_CONTINUOUS: back to normal
  "[void]$k::SetThreadExecutionState([uint32]2147483648)",
].join("\n");

/** PowerShell's -EncodedCommand wants the script as base64 of UTF-16LE. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

export type HelperCommand = { cmd: string; args: string[] };

/** How to keep this computer awake, or null where Roundtable can't. */
export function helperCommand(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): HelperCommand | null {
  if (platform === "win32") {
    const root = env.SystemRoot ?? env.windir;
    const cmd = root ? path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
    return { cmd, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodeCommand(WINDOWS_SCRIPT)] };
  }
  // -w: caffeinate ends by itself if Roundtable dies.
  if (platform === "darwin") return { cmd: "caffeinate", args: ["-i", "-w", String(process.pid)] };
  return null;
}

export function getKeepAwake(db: Database): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  return row ? row.value !== "0" : true; // on by default
}

export function setKeepAwake(db: Database, on: boolean): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, on ? "1" : "0");
}

export type KeepAwakeOptions = {
  /** What to run (tests pass a harmless one, or null for "not supported"). */
  helper?: HelperCommand | null;
  spawnHelper?: (h: HelperCommand) => ChildProcess;
};

function defaultSpawn(h: HelperCommand): ChildProcess {
  return spawn(h.cmd, h.args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
}

export class KeepAwake {
  private child: ChildProcess | null = null;
  private unsubscribe: (() => void) | null = null;
  private readonly helper: HelperCommand | null;
  private readonly spawnHelper: (h: HelperCommand) => ChildProcess;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    opts: KeepAwakeOptions = {},
  ) {
    this.helper = opts.helper === undefined ? helperCommand() : opts.helper;
    this.spawnHelper = opts.spawnHelper ?? defaultSpawn;
  }

  /** Follows task moves: holds the computer awake while anything is Working or Checking. */
  watch(): void {
    this.unsubscribe ??= this.bus.subscribe((e) => {
      if (e.type === "tasks") this.update();
    });
    this.update();
  }

  status(): PowerSettings {
    return { keepAwake: getKeepAwake(this.db), active: this.child !== null, supported: this.helper !== null };
  }

  setEnabled(on: boolean): PowerSettings {
    setKeepAwake(this.db, on);
    this.update();
    return this.status();
  }

  /** Starts or lets go of the helper to match what's going on. */
  update(): void {
    const want = this.helper !== null && getKeepAwake(this.db) && this.busy();
    if (want && !this.child) this.hold();
    else if (!want && this.child) this.release();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.release();
  }

  private busy(): boolean {
    return this.db.prepare("SELECT 1 FROM tasks WHERE state IN ('working', 'checking') LIMIT 1").get() !== undefined;
  }

  private hold(): void {
    if (!this.helper) return;
    try {
      const child = this.spawnHelper(this.helper);
      this.child = child;
      child.on("error", (err) => {
        console.warn(`Couldn't keep the computer awake: ${err.message}`);
        if (this.child === child) this.child = null;
      });
      child.on("exit", () => {
        if (this.child === child) this.child = null;
      });
      child.stdin?.on("error", () => undefined);
    } catch (err) {
      console.warn(`Couldn't keep the computer awake: ${err instanceof Error ? err.message : String(err)}`);
      this.child = null;
    }
  }

  private release(): void {
    const child = this.child;
    this.child = null;
    if (!child) return;
    // Closing its input lets the Windows helper reset the state and exit; kill it if it doesn't.
    child.stdin?.end();
    if (process.platform !== "win32") child.kill();
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) killTree(child.pid);
    }, 3000);
    timer.unref?.();
  }
}
