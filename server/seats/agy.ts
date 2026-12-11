// The Antigravity CLI automatic seat (A5): starts the user's own, unmodified
// `agy` program in headless mode. Roundtable never touches its login (A14 rule 2).
import type { ChildProcess } from "node:child_process";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { freshEnv, spawnProgram, which } from "../system/which.js";
import type { SeatCommand } from "./claude.js";

export function findAgy(): SeatCommand | null {
  const file = which("agy");
  return file ? { file, prefixArgs: [] } : null;
}

/** Where the run's own settings go, inside the worktree's .roundtable folder (kept out of git). */
export const AGY_SETTINGS_FILE = "agy-settings.json";

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A check command simple enough to allow as a rule (same test as the Claude seat). */
const SIMPLE_COMMAND = /^[\w .:/\\=-]{1,200}$/;

/**
 * What may follow an allowed program's name. On Windows agy matches a rule
 * against the whole command line (not each command in a chain, as Claude Code
 * does), so `git( .*)?` would also allow `git status; anything`. The tail
 * therefore leaves out everything that chains or nests commands (; & | $
 * backtick, parentheses, braces, < > and line breaks): one plain command only.
 */
export const PLAIN_TAIL = "[^;&|<>`$(){}\\r\\n]*";

/**
 * A14 rule 5 for agy: file edits inside the worktree (agy allows those by
 * itself), and terminal commands limited to git, npm, node and the table's
 * check command, each as one plain command. Anything else needs a prompt that
 * headless mode can't show, so agy denies it softly and the run says so.
 * `git push` is denied on top (Roundtable and the user push, never a seat).
 */
export function agyPermissions(checkCommand?: string | null): { allow: string[]; deny: string[] } {
  const rule = (program: string) => `command(regex:${program}( ${PLAIN_TAIL})?)`;
  const allow = ["git", "npm", "npm\\.cmd", "node"].map(rule);
  const check = checkCommand?.trim();
  if (check && SIMPLE_COMMAND.test(check)) allow.push(rule(escapeRegex(check)));
  return { allow, deny: ["command(regex:git( .*)? push( .*)?)", "command(sudo)"] };
}

/** The settings JSON for one run, passed with `--settings <file>`. It is for this session only; agy never saves it. */
export function agySettings(checkCommand?: string | null): string {
  return `${JSON.stringify({ agentMode: "accept-edits", toolPermission: "request-review", permissions: agyPermissions(checkCommand) }, null, 2)}\n`;
}

export function agyArgs(opts: { resumeConversationId?: string | null; skipPermissions?: boolean } = {}): string[] {
  return [
    "-p",
    FIXED_PROMPT,
    ...(opts.resumeConversationId ? ["--conversation", opts.resumeConversationId] : []),
    "--output-format",
    "stream-json",
    "--mode",
    "accept-edits",
    "--settings",
    `.roundtable/${AGY_SETTINGS_FILE}`,
    // Only with the table's opt-in (A14 rule 5).
    ...(opts.skipPermissions ? ["--dangerously-skip-permissions"] : []),
  ];
}

/** Starts agy in the worktree. stdin is closed: headless mode takes its prompt from -p. */
export function spawnAgy(cmd: SeatCommand, args: string[], cwd: string): ChildProcess {
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env: freshEnv(), stdio: ["ignore", "pipe", "pipe"] });
}
