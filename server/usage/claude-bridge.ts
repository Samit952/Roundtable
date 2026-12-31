// The opt-in Claude Code usage bridge (A10). Claude Code hands its status-line
// command a JSON with `rate_limits` (5-hour and weekly use) after every reply,
// also in your own sessions outside Roundtable. With the bridge on, that
// command is a small Roundtable script that saves just those numbers to
// claude-usage.json, then passes the same JSON on to the status line you had,
// so your status line keeps working. Off by default: turning it on changes
// Claude Code's settings file, so the page asks first, the file is backed up
// next to itself, and "Turn off" puts the old status line back and removes the backup.
//
// Only the settings file's `statusLine` key is read or changed: the rest of the file keeps every
// character. A settings file that is a link stays one. Claude Code's
// login lives elsewhere and is never touched (A14).
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { UsageBridgeInfo } from "../../shared/types.js";
import { memberText, setMember, type NewValue } from "./json-member.js";

/** The script Claude Code runs as its status line. Plain Node, no imports from Roundtable. */
export const BRIDGE_SCRIPT = `// Roundtable's Claude Code usage bridge. Saves rate_limits from the status-line
// JSON to the file named in argv[2]; with --pass, writes the JSON on unchanged
// for the status line command that comes after it.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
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
      const said = { five_hour: pick(r.five_hour), seven_day: pick(r.seven_day) };
      const data = newer(said, typeof j.session_id === "string" ? j.session_id.slice(0, 64) : null);
      if (data) {
        writeFileSync(out + ".tmp", JSON.stringify(data));
        renameSync(out + ".tmp", out);
      }
    }
  } catch {
    // A status line must never fail because of Roundtable.
  }
  // The next status line may not read its input; that is fine.
  process.stdout.on("error", () => undefined);
  if (pass) process.stdout.write(input);
});

// What to save, or null for nothing. A Claude Code window that sits idle sends the numbers of its
// last reply again each time it redraws, so what a session sent before is no news. The first a
// session sends counts too, but not when it is lower than what is known of the same limit.
function newer(said, session) {
  const readAt = new Date().toISOString();
  if (!session) return { readAt, rate_limits: said };
  let old = null;
  try {
    old = JSON.parse(readFileSync(out, "utf8"));
  } catch {
    // Nothing saved yet.
  }
  const seen = old && old.seen && typeof old.seen === "object" ? { ...old.seen } : {};
  const text = JSON.stringify(said);
  const before = seen[session];
  if (before === text) return null;
  delete seen[session];
  seen[session] = text;
  for (const s of Object.keys(seen).slice(0, -40)) delete seen[s];
  if (before === undefined && old && old.rate_limits && isOlder(said, old.rate_limits)) return { ...old, seen };
  return { readAt, rate_limits: said, fresh: before !== undefined, seen };
}
function isOlder(a, b) {
  return ["five_hour", "seven_day"].some((k) => {
    const [x, y] = [a[k], b[k]];
    if (!x || !y || !(x.resets_at > 0) || !(y.resets_at > 0) || y.resets_at * 1000 <= Date.now()) return false;
    const apart = x.resets_at - y.resets_at;
    return apart < -3600 || (apart < 3600 && x.used_percentage < y.used_percentage);
  });
}
`;

const SCRIPT_NAME = "claude-usage-bridge.mjs";
const STATE_NAME = "claude-usage-bridge.json";
export const USAGE_FILE_NAME = "claude-usage.json";
const BACKUP = ".roundtable-backup-";
const BACKUP_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

/** Claude Code's user settings file: CLAUDE_CONFIG_DIR, else ~/.claude. */
export function claudeSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim() ? env.CLAUDE_CONFIG_DIR : path.join(homedir(), ".claude");
  return path.join(dir, "settings.json");
}

type StatusLine = { type?: string; command?: string; padding?: number; [k: string]: unknown };
type State = {
  previous: StatusLine | null;
  /** `previous` as it was written in the file. Missing in a state from before this was kept. */
  previousText?: string | null;
  backupPath: string | null;
  command: string;
  /** The command that `command` is about to replace. */
  was?: string;
};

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

  /** The settings file itself, when settingsPath is a link to it. */
  private realSettingsPath(): string {
    try {
      return realpathSync(this.settingsPath);
    } catch {
      try {
        // A link to a file that isn't there yet.
        return path.resolve(path.dirname(this.settingsPath), readlinkSync(this.settingsPath));
      } catch {
        return this.settingsPath;
      }
    }
  }

  private readText(): string | null {
    return existsSync(this.settingsPath) ? readFileSync(this.settingsPath, "utf8") : null;
  }

  private parse(text: string | null): Record<string, unknown> {
    if (text === null) return {};
    let v: unknown;
    try {
      v = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch {
      throw new BridgeError(`Claude Code's settings file isn't valid JSON, so Roundtable left it alone: ${this.settingsPath}`);
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BridgeError(`Claude Code's settings file isn't a JSON object: ${this.settingsPath}`);
    return v as Record<string, unknown>;
  }

  private readSettings(): Record<string, unknown> {
    return this.parse(this.readText());
  }

  /** Changes only the status line in the file's text. Null takes it out. */
  private writeStatusLine(value: NewValue | null): void {
    const target = this.realSettingsPath();
    const text = setMember(this.readText() ?? "{\n}\n", "statusLine", value);
    this.parse(text);
    mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.roundtable-tmp`;
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : null;
    rmSync(tmp, { force: true });
    writeFileSync(tmp, text, mode === null ? {} : { mode });
    try {
      if (mode !== null) chmodSync(tmp, mode);
      replaceFile(tmp, target, text);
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

  private writeState(state: State): void {
    writeFileSync(this.statePath, JSON.stringify(state, null, 2));
  }

  /** Is the status line in the settings file the bridge's own? */
  private isOn(state: State | null): state is State {
    const current = this.currentCommand();
    return state !== null && !!current && (current === state.command || current === state.was);
  }

  /** The command for the status line: the bridge's script, then the one you had. */
  private commandFor(previous: StatusLine | null): string {
    const before = previous?.type === "command" && typeof previous.command === "string" && previous.command.trim() ? previous.command : null;
    const base = `${q(this.nodePath)} ${q(this.scriptPath)} ${q(this.usageFile)}`;
    if (!before) return base;
    // Parentheses keep a previous command like "a && b" or "a; b" whole, so all of it
    // reads the piped JSON; both bash and cmd.exe group with them. After a # comment
    // (bash) the closing one needs a line of its own.
    return `${base} --pass | (${before}${/(^|[\s;&|()])#|\n/.test(before) ? "\n" : ""})`;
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
    const installed = this.isOn(state);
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
    const text = this.readText();
    const settings = this.parse(text);
    const previous = (settings.statusLine ?? null) as StatusLine | null;
    let backupPath: string | null = null;
    if (text !== null) {
      backupPath = `${this.settingsPath}${BACKUP}${now.toISOString().replace(/[:.]/g, "-")}`;
      copyFileSync(this.settingsPath, backupPath);
    }
    // One backup is enough: it holds all the settings, also a login you may keep there.
    this.removeBackups(backupPath);
    mkdirSync(this.opts.dataDir, { recursive: true });
    writeFileSync(this.scriptPath, BRIDGE_SCRIPT);
    const command = this.commandFor(previous);
    this.writeState({ previous, previousText: text === null ? null : memberText(text, "statusLine"), backupPath, command });
    this.writeStatusLine({ json: { ...previous, type: "command", command } });
    return this.status();
  }

  /**
   * At the start: the bridge's line names the node program and the script by their full paths.
   * When either moved (another Node version), or the line is made another way now, writes it again.
   */
  refresh(): void {
    const state = this.readState();
    if (!this.isOn(state)) return;
    writeFileSync(this.scriptPath, BRIDGE_SCRIPT);
    const command = this.commandFor(state.previous);
    const line = this.readSettings().statusLine as StatusLine;
    if (line.command === command) return;
    this.writeState({ ...state, command, was: line.command as string });
    this.writeStatusLine({ json: { ...state.previous, ...line, type: "command", command } });
  }

  /** Turns the bridge off: puts back the status line you had (or none). Leaves a status line you changed since alone. */
  uninstall(): UsageBridgeInfo {
    const state = this.readState();
    if (!state) return this.status();
    let backupPath = state.backupPath;
    if (this.isOn(state)) {
      if (typeof state.previousText === "string") this.writeStatusLine({ text: state.previousText });
      else this.writeStatusLine(state.previous && { json: state.previous });
      this.removeBackups(null);
      backupPath = null;
    }
    this.writeState({ ...state, backupPath, command: "", was: undefined });
    return this.status();
  }

  /** Removes the copies of the settings file that turning the bridge on made, except `keep`. */
  private removeBackups(keep: string | null): void {
    const dir = path.dirname(this.settingsPath);
    const start = `${path.basename(this.settingsPath)}${BACKUP}`;
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.startsWith(start) && BACKUP_TIME.test(n.slice(start.length)));
    } catch {
      return;
    }
    for (const n of names) {
      const file = path.join(dir, n);
      if (keep === null || file !== path.normalize(keep)) rmSync(file, { force: true });
    }
  }
}
