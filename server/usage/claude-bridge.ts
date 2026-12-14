// The opt-in Claude Code usage bridge (A10). Claude Code hands its status-line
// command a JSON with `rate_limits` (5-hour and weekly use) after every reply,
// also in your own sessions outside Roundtable. With the bridge on, that
// command is a small Roundtable script that saves just those numbers to
// claude-usage.json, then passes the same JSON on to the status line you had,
// so your status line keeps working. Off by default: turning it on changes
// Claude Code's settings file, so the page asks first, the file is backed up
// next to itself, and "Turn off" puts the old status line back.
//
// Only the settings file's `statusLine` key is read or changed. Claude Code's
// login lives elsewhere and is never touched (A14).
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { UsageBridgeInfo } from "../../shared/types.js";

/** The script Claude Code runs as its status line. Plain Node, no imports from Roundtable. */
export const BRIDGE_SCRIPT = `// Roundtable's Claude Code usage bridge. Saves rate_limits from the status-line
// JSON to the file named in argv[2]; with --pass, writes the JSON on unchanged
// for the status line command that comes after it.
import { renameSync, writeFileSync } from "node:fs";
const out = process.argv[2];
const pass = process.argv.includes("--pass");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  try {
    const j = JSON.parse(input);
    const r = j && typeof j === "object" ? j.rate_limits : null;
    if (out && r && typeof r === "object") {
      const pick = (w) => (w && typeof w === "object" ? { used_percentage: w.used_percentage, resets_at: w.resets_at } : null);
      const data = { readAt: new Date().toISOString(), rate_limits: { five_hour: pick(r.five_hour), seven_day: pick(r.seven_day) } };
      writeFileSync(out + ".tmp", JSON.stringify(data));
      renameSync(out + ".tmp", out);
    }
  } catch {
    // A status line must never fail because of Roundtable.
  }
  // The next status line may not read its input; that is fine.
  process.stdout.on("error", () => undefined);
  if (pass) process.stdout.write(input);
});
`;

const SCRIPT_NAME = "claude-usage-bridge.mjs";
const STATE_NAME = "claude-usage-bridge.json";
export const USAGE_FILE_NAME = "claude-usage.json";

/** Claude Code's user settings file: CLAUDE_CONFIG_DIR, else ~/.claude. */
export function claudeSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim() ? env.CLAUDE_CONFIG_DIR : path.join(homedir(), ".claude");
  return path.join(dir, "settings.json");
}

type StatusLine = { type?: string; command?: string; padding?: number; [k: string]: unknown };
type State = { previous: StatusLine | null; backupPath: string | null; command: string };

export class BridgeError extends Error {}

/** A path for a command line that both cmd.exe and bash read the same: quoted, forward slashes. */
function q(p: string): string {
  return `"${p.replace(/\\/g, "/")}"`;
}

export type BridgeOptions = {
  /** Roundtable's data folder: the script, the saved numbers and what the bridge replaced. */
  dataDir: string;
  /** Claude Code's settings file (tests pass a temp one). */
  settingsPath?: string;
  /** The node program that runs the script. */
  nodePath?: string;
};

/**
 * Puts `tmp` in place of `target`. On Windows a running Claude Code can hold settings.json
 * open for a moment, and the rename then fails with EPERM, EACCES or EBUSY: try again a few
 * times, then write the text over the file in place.
 */
function replaceFile(tmp: string, target: string, text: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") throw err;
      if (attempt >= 4) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
    }
  }
  writeFileSync(target, text);
}

export class ClaudeBridge {
  private readonly settingsPath: string;
  private readonly nodePath: string;

  constructor(private readonly opts: BridgeOptions) {
    this.settingsPath = opts.settingsPath ?? claudeSettingsPath();
    this.nodePath = opts.nodePath ?? process.execPath;
  }

  /** Where the bridge saves Claude Code's numbers (UsageService reads it). */
  get usageFile(): string {
    return path.join(this.opts.dataDir, USAGE_FILE_NAME);
  }
  private get scriptPath(): string {
    return path.join(this.opts.dataDir, SCRIPT_NAME);
  }
  private get statePath(): string {
    return path.join(this.opts.dataDir, STATE_NAME);
  }

  private readSettings(): Record<string, unknown> {
    if (!existsSync(this.settingsPath)) return {};
    let v: unknown;
    try {
      v = JSON.parse(readFileSync(this.settingsPath, "utf8"));
    } catch {
      throw new BridgeError(`Claude Code's settings file isn't valid JSON, so Roundtable left it alone: ${this.settingsPath}`);
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BridgeError(`Claude Code's settings file isn't a JSON object: ${this.settingsPath}`);
    return v as Record<string, unknown>;
  }

  private writeSettings(settings: Record<string, unknown>): void {
    mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    const tmp = `${this.settingsPath}.roundtable-tmp`;
    const text = `${JSON.stringify(settings, null, 2)}\n`;
    writeFileSync(tmp, text);
    try {
      replaceFile(tmp, this.settingsPath, text);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  private readState(): State | null {
    try {
      return JSON.parse(readFileSync(this.statePath, "utf8")) as State;
    } catch {
      return null;
    }
  }

  private currentCommand(): string | null {
    try {
      const line = this.readSettings().statusLine as StatusLine | undefined;
      return typeof line?.command === "string" ? line.command : null;
    } catch {
      return null;
    }
  }

  status(): UsageBridgeInfo {
    const state = this.readState();
    const installed = state !== null && this.currentCommand() === state.command;
    return {
      installed,
      settingsPath: this.settingsPath,
      previousCommand: installed ? (state?.previous?.command ?? null) : this.currentCommand(),
      backupPath: installed ? (state?.backupPath ?? null) : null,
    };
  }

  /** Turns the bridge on: backs up the settings file, then points the status line at the bridge. */
  install(now: Date = new Date()): UsageBridgeInfo {
    if (this.status().installed) return this.status();
    const settings = this.readSettings();
    const previous = (settings.statusLine ?? null) as StatusLine | null;
    let backupPath: string | null = null;
    if (existsSync(this.settingsPath)) {
      backupPath = `${this.settingsPath}.roundtable-backup-${now.toISOString().replace(/[:.]/g, "-")}`;
      copyFileSync(this.settingsPath, backupPath);
    }
    mkdirSync(this.opts.dataDir, { recursive: true });
    writeFileSync(this.scriptPath, BRIDGE_SCRIPT);
    const prevCommand = previous?.type === "command" && typeof previous.command === "string" && previous.command.trim() ? previous.command : null;
    const base = `${q(this.nodePath)} ${q(this.scriptPath)} ${q(this.usageFile)}`;
    // Parentheses keep a previous command like "a && b" or "a; b" whole, so all of it
    // reads the piped JSON; both bash and cmd.exe group with them.
    const command = prevCommand ? `${base} --pass | (${prevCommand})` : base;
    const state: State = { previous, backupPath, command };
    writeFileSync(this.statePath, JSON.stringify(state, null, 2));
    const statusLine: StatusLine = { type: "command", command };
    if (typeof previous?.padding === "number") statusLine.padding = previous.padding;
    this.writeSettings({ ...settings, statusLine });
    return this.status();
  }

  /** Turns the bridge off: puts back the status line you had (or none). Leaves a status line you changed since alone. */
  uninstall(): UsageBridgeInfo {
    const state = this.readState();
    if (state && this.currentCommand() === state.command) {
      const settings = this.readSettings();
      if (state.previous) settings.statusLine = state.previous;
      else delete settings.statusLine;
      this.writeSettings(settings);
    }
    if (state) writeFileSync(this.statePath, JSON.stringify({ ...state, command: "" }, null, 2));
    return this.status();
  }
}
