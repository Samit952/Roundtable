// The Claude Code automatic seat (A5): starts the user's own, unmodified
// `claude` program in headless mode. Roundtable never touches its login (A14 rule 2).
import type { ChildProcess } from "node:child_process";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { freshEnv, spawnProgram, which } from "../system/which.js";

/** A program to start, plus arguments that go before Roundtable's own (tests use node + a replay script). */
export type SeatCommand = { file: string; prefixArgs: string[] };

export function findClaude(): SeatCommand | null {
  const file = which("claude");
  return file ? { file, prefixArgs: [] } : null;
}

/**
 * A14 rule 5: editing, reading, and Bash limited to git, npm, node and the
 * table's check command. Everything else (PowerShell, web access, ...) is denied.
 */
export const CLAUDE_ALLOWED_TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Bash(git:*)", "Bash(npm:*)", "Bash(npm.cmd:*)", "Bash(node:*)"];

/** A check command simple enough to allow as a Bash rule. */
const SIMPLE_COMMAND = /^[\w .:/\\=-]{1,200}$/;

export function claudeArgs(opts: { checkCommand?: string | null; resumeSessionId?: string | null } = {}): string[] {
  const tools = [...CLAUDE_ALLOWED_TOOLS];
  const check = opts.checkCommand?.trim();
  if (check && SIMPLE_COMMAND.test(check)) tools.push(`Bash(${check})`, `Bash(${check}:*)`);
  return [
    // The prompt comes right after -p: --allowedTools takes a list, so anything after it would be read as a tool name.
    "-p",
    FIXED_PROMPT,
    ...(opts.resumeSessionId ? ["--resume", opts.resumeSessionId] : []),
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    ...tools,
  ];
}

/** Variables that mark "running inside another Claude Code session". A seat is its own session. */
const PARENT_SESSION_VARS = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

export function spawnClaude(cmd: SeatCommand, args: string[], cwd: string): ChildProcess {
  const env = freshEnv();
  for (const key of Object.keys(env)) if (PARENT_SESSION_VARS.includes(key.toUpperCase())) delete env[key];
  // stdin closed: with a pipe, claude -p waits 3 s for input before starting.
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
}
