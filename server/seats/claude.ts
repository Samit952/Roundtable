// The Claude Code automatic seat (A5): starts the user's own, unmodified
// `claude` program in headless mode. Roundtable never touches its login (A14 rule 2).
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { isEffort, isModelName, type Effort } from "../../shared/models.js";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { redactSecrets } from "../secrets.js";
import { freshEnv, spawnProgram } from "../system/which.js";
import { OWN_GROUP } from "../system/ending.js";
import { findInstalled } from "./usual.js";

/** A program to start, plus arguments that go before Roundtable's own (tests use node + a replay script). */
export type SeatCommand = { file: string; prefixArgs: string[] };

export function findClaude(): SeatCommand | null {
  const file = findInstalled("claude");
  return file ? { file, prefixArgs: [] } : null;
}

/**
 * A14 rule 5: editing, reading, and Bash limited to git, npm, node and the
 * table's check command. Everything else (web access, ...) is denied.
 * The file rules carry a path, so they stay inside the worktree the seat starts in:
 * a bare `Edit` or `Read` allows every folder (code.claude.com/docs/en/permissions).
 * `Edit` rules cover every tool that writes files. Glob and Grep need no rule in the worktree.
 */
export const CLAUDE_ALLOWED_TOOLS = ["Read(./**)", "Edit(./**)", "Bash(git:*)", "Bash(npm:*)", "Bash(npm.cmd:*)", "Bash(node:*)"];

/** Denied even though git is allowed: Roundtable and the user push, and the stash is shared with the user's own folder (see git-env.ts). And .env files (A14 rule 6). */
export const CLAUDE_DENIED_TOOLS = [
  ...["Bash(git push:*)", "Bash(git send-pack:*)", "Bash(git stash:*)"],
  // Each by its name: a rule for .env.* would cover .env.example too, which is made to be read.
  ...["", ".local", ".development", ".production", ".test", ".staging", ".*.local"].map((end) => `Read(**/.env${end})`),
];

/** A command simple enough to allow as a rule. */
const SIMPLE_COMMAND = /^[\w .:/\\=-]{1,200}$/;
/** Programs no rule is made for, even when a check command starts them. */
const NOT_ALONE = /^(?:rm|del|erase|rmdir|rd|format|sudo)\b/i;

/**
 * The commands of a check command like `pytest && ruff check .`, when each is simple enough
 * to allow. Empty when one isn't, or when the line has a key in it: that isn't handed to a seat.
 */
export function checkParts(checkCommand: string | null | undefined): string[] {
  const line = checkCommand ?? "";
  const parts = line.split("&&").map((p) => p.trim());
  return redactSecrets(line) === line && parts.every((p) => SIMPLE_COMMAND.test(p) && (parts.length === 1 || !NOT_ALONE.test(p))) ? parts : [];
}

export function claudeArgs(opts: { checkCommand?: string | null; resumeSessionId?: string | null; model?: string | null; effort?: Effort | null; projectSettings?: boolean } = {}): string[] {
  const tools = [...CLAUDE_ALLOWED_TOOLS];
  const [check, ...more] = checkParts(opts.checkCommand);
  // Claude Code looks at each command of an && line by itself.
  if (check && more.length === 0) tools.push(`Bash(${check})`, `Bash(${check}:*)`);
  else if (check) tools.push(...[check, ...more].map((c) => `Bash(${c})`));
  return [
    // The prompt comes right after -p: --allowedTools takes a list, so anything after it would be read as a tool name.
    "-p",
    FIXED_PROMPT,
    ...(opts.resumeSessionId ? ["--resume", opts.resumeSessionId] : []),
    ...modelFlags(opts.model, opts.effort),
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    // Your own settings only, unless the table lets the project's in. A project can bring hooks, variables and MCP servers (.mcp.json), and headless mode
    // starts those without asking. This skips its CLAUDE.md too, so TASK.md names it (projectGuides).
    ...(opts.projectSettings ? [] : ["--setting-sources", "user"]),
    "--disallowedTools",
    ...CLAUDE_DENIED_TOOLS,
    "--allowedTools",
    ...tools,
  ];
}

/**
 * `--model` and `--effort` (code.claude.com/docs/en/model-config). Only names that
 * pass isModelName reach the command line; anything else is dropped, so the CLI's
 * default is used. null = no flag.
 */
export function modelFlags(model: string | null | undefined, effort: Effort | null | undefined): string[] {
  return [...(model && isModelName(model) ? ["--model", model] : []), ...(effort && isEffort(effort) ? ["--effort", effort] : [])];
}

/** The project's own instructions for Claude Code, which it doesn't load by itself with the settings above. */
export function projectGuides(worktree: string): string[] {
  return ["CLAUDE.md", ".claude/CLAUDE.md", ".claude/rules/", ".claude/skills/"].filter((f) => existsSync(path.join(worktree, f)));
}

/** The project's own settings files, which it doesn't load either. */
export function projectSettings(worktree: string): string[] {
  return [".claude/settings.json", ".mcp.json"].filter((f) => existsSync(path.join(worktree, f)));
}

/** Variables that mark "running inside another Claude Code session". A seat is its own session. */
const PARENT_SESSION_VARS = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

/**
 * Starts claude. stdin is closed unless `stdin` is set (with an open pipe and
 * nothing written, claude -p waits 3 s for input before starting). The Chair
 * sends its whole request on stdin and then closes it.
 */
export function spawnClaude(cmd: SeatCommand, args: string[], cwd: string, opts: { stdin?: boolean; env?: NodeJS.ProcessEnv } = {}): ChildProcess {
  const env = freshEnv(opts.env);
  for (const key of Object.keys(env)) if (PARENT_SESSION_VARS.includes(key.toUpperCase())) delete env[key];
  // CLAUDE_CODE_EFFORT_LEVEL outranks --effort, so when Roundtable picks one it is dropped from the child's environment.
  if (args.includes("--effort")) for (const key of Object.keys(env)) if (key.toUpperCase() === "CLAUDE_CODE_EFFORT_LEVEL") delete env[key];
  // On Windows Claude Code runs commands with a PowerShell tool first, which has rules of its own. Without it the Bash tool
  // (Git Bash, which comes with Git) does the work, under the Bash rules above (code.claude.com/docs/en/tools-reference).
  for (const key of Object.keys(env)) if (key.toUpperCase() === "CLAUDE_CODE_USE_POWERSHELL_TOOL") delete env[key];
  env.CLAUDE_CODE_USE_POWERSHELL_TOOL = "0";
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env, stdio: [opts.stdin ? "pipe" : "ignore", "pipe", "pipe"], ...OWN_GROUP });
}

/**
 * The Chair's command line (A8): only fixed, short flags. Everything variable
 * (goal, seats, tasks, notes, the answer format) goes on stdin, so it never
 * meets cmd.exe's quoting or length limits. No tools at all: the Chair plans
 * from what it is told and can't read or change any file. No MCP servers, no
 * settings files, no slash commands: that also cuts the request from about
 * 80K tokens of context to under 1K (measured with Claude Code 2.1.345).
 */
export function chairArgs(prompt: string, model: string | null, effort: Effort | null = null): string[] {
  if (model !== null && !isModelName(model)) throw new Error(`Not a model name: ${model}`);
  return [
    "-p",
    prompt,
    ...(model !== null ? ["--model", model] : []),
    ...(effort && isEffort(effort) ? ["--effort", effort] : []),
    // The stream, for the usage line it holds next to the answer. In -p mode it needs --verbose.
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    "",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--disable-slash-commands",
  ];
}
