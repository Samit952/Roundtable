// The Antigravity CLI automatic seat (A5): starts the user's own, unmodified
// `agy` program in headless mode. Roundtable never touches its login (A14 rule 2).
import type { ChildProcess } from "node:child_process";
import { agySlug, effortSent, isEffort, isModelName, type Effort } from "../../shared/models.js";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { freshEnv, spawnProgram } from "../system/which.js";
import { OWN_GROUP } from "../system/ending.js";
import { checkParts, type SeatCommand } from "./claude.js";
import { findInstalled } from "./usual.js";

export function findAgy(): SeatCommand | null {
  const file = findInstalled("agy");
  return file ? { file, prefixArgs: [] } : null;
}

/** Where the run's own settings go, inside the worktree's .roundtable folder (kept out of git). */
export const AGY_SETTINGS_FILE = "agy-settings.json";

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What may follow an allowed program's name. On Windows agy matches a rule
 * against the whole command line (not each command in a chain, as Claude Code
 * does), so `git( .*)?` would also allow `git status; anything`. The tail
 * therefore leaves out everything that chains or nests commands (; & | $
 * backtick, parentheses, braces, < > and line breaks): one plain command only.
 */
export const PLAIN_TAIL = "[^;&|<>`$(){}\\r\\n]*";

/** Options before git's own command, like `-C folder` and `-c name=value`. A commit message with the word "push" is not a push. */
const GIT_OPTIONS = '( -[^ ]+( ("[^"]*"|[^ "-][^ ]*))?)*';

/**
 * A14 rule 5 for agy: file edits inside the worktree (agy allows those by
 * itself), and terminal commands limited to git, npm, node and the table's
 * check command, each as one plain command. Anything else needs a prompt that
 * headless mode can't show, so agy denies it softly and the run says so.
 * `git push` is denied on top (Roundtable and the user push, never a seat), and
 * so is `git stash` (one list for every task and the user's own folder).
 */
export function agyPermissions(checkCommand?: string | null): { allow: string[]; deny: string[] } {
  const rule = (program: string) => `command(regex:${program}( ${PLAIN_TAIL})?)`;
  const allow = ["git", "npm", "npm\\.cmd", "node"].map(rule);
  const [check, ...more] = checkParts(checkCommand);
  if (check && more.length === 0) allow.push(rule(escapeRegex(check)));
  // The whole line as it is set, and each of its commands by itself.
  else if (check) allow.push(...[[check, ...more].map(escapeRegex).join(" *&& *"), ...[check, ...more].map(escapeRegex)].map((c) => `command(regex:${c})`));
  return { allow, deny: ["push", "send-pack", "stash"].map((command) => `command(regex:git${GIT_OPTIONS} ${command}( .*)?)`).concat("command(sudo)") };
}

/** The settings JSON for one run, passed with `--settings <file>`. It is for this session only; agy never saves it. */
export function agySettings(checkCommand?: string | null): string {
  return `${JSON.stringify({ agentMode: "accept-edits", toolPermission: "request-review", permissions: agyPermissions(checkCommand) }, null, 2)}\n`;
}

export function agyArgs(opts: { resumeConversationId?: string | null; skipPermissions?: boolean; model?: string | null; effort?: Effort | null } = {}): string[] {
  return [
    "-p",
    FIXED_PROMPT,
    ...(opts.resumeConversationId ? ["--conversation", opts.resumeConversationId] : []),
    ...agyModelFlags(opts.model, opts.effort),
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

/**
 * `--model <slug>` (antigravity.google/docs/cli/headless): the effort is part of
 * the slug, "gemini-4-neon-high". A model the catalog doesn't know goes as typed.
 * No model = agy's default model, with `--effort <level>` when one is picked.
 */
export function agyModelFlags(model: string | null | undefined, effort: Effort | null | undefined): string[] {
  if (!model || !isModelName(model)) {
    const level = effortSent("agy", null, isEffort(effort) ? effort : null);
    return level ? ["--effort", level] : [];
  }
  return ["--model", agySlug(model, effort && isEffort(effort) ? effort : null)];
}

/** Starts agy in the worktree. stdin is closed: headless mode takes its prompt from -p. */
export function spawnAgy(cmd: SeatCommand, args: string[], cwd: string, opts: { env?: NodeJS.ProcessEnv } = {}): ChildProcess {
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env: freshEnv(opts.env), stdio: ["ignore", "pipe", "pipe"], ...OWN_GROUP });
}
