// The Codex CLI automatic seat (A5): starts the user's own, unmodified `codex`
// program in non-interactive mode (`codex exec`). It signs in with a ChatGPT plan
// or an API key; Roundtable never reads or copies that login (A14 rule 2), and
// never touches ~/.codex/auth.json.
import type { ChildProcess } from "node:child_process";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { freshEnv, spawnProgram, which } from "../system/which.js";
import type { SeatCommand } from "./claude.js";

export function findCodex(): SeatCommand | null {
  const file = which("codex");
  return file ? { file, prefixArgs: [] } : null;
}

/**
 * A14 rule 5 for Codex: `--sandbox workspace-write` lets it edit files in the
 * worktree and run commands there, with no network and nothing written outside
 * the folder. `codex exec` never stops to ask, so anything the sandbox blocks
 * just fails and the run says so. Only the table's "skip all permission prompts"
 * opt-in widens it to `danger-full-access`.
 *
 * The flags go before `resume`: they belong to `exec`, and a resumed session
 * takes them as overrides (developers.openai.com/codex/noninteractive).
 */
export function codexArgs(opts: { resumeSessionId?: string | null; skipPermissions?: boolean } = {}): string[] {
  const sandbox = opts.skipPermissions ? "danger-full-access" : "workspace-write";
  return [
    "exec",
    "--json",
    "--sandbox",
    sandbox,
    ...(opts.resumeSessionId ? ["resume", opts.resumeSessionId] : []),
    FIXED_PROMPT,
  ];
}

/** Starts codex in the worktree. stdin is closed: with a prompt argument and stdin open it would wait for piped input. */
export function spawnCodex(cmd: SeatCommand, args: string[], cwd: string): ChildProcess {
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env: freshEnv(), stdio: ["ignore", "pipe", "pipe"] });
}
