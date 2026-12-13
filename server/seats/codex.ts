// The Codex CLI automatic seat (A5): starts the user's own, unmodified `codex`
// program in non-interactive mode (`codex exec`). It signs in with a ChatGPT plan
// or an API key; Roundtable never reads or copies that login (A14 rule 2), and
// never touches ~/.codex/auth.json.
import type { ChildProcess } from "node:child_process";
import { isEffort, isModelName, type Effort } from "../../shared/models.js";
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
export function codexArgs(opts: { resumeSessionId?: string | null; skipPermissions?: boolean; model?: string | null; effort?: Effort | null } = {}): string[] {
  const sandbox = opts.skipPermissions ? "danger-full-access" : "workspace-write";
  return [
    "exec",
    "--json",
    "--sandbox",
    sandbox,
    // Before `resume`: exec's own options, which resume takes too.
    ...codexModelFlags(opts.model, opts.effort),
    ...(opts.resumeSessionId ? ["resume", opts.resumeSessionId] : []),
    FIXED_PROMPT,
  ];
}

/**
 * `-m <model>` and `-c model_reasoning_effort=<level>` (learn.chatgpt.com/docs/models).
 * Codex has no "max" level; only checked names reach the command line. null = no flag.
 */
export function codexModelFlags(model: string | null | undefined, effort: Effort | null | undefined): string[] {
  return [
    ...(model && isModelName(model) ? ["-m", model] : []),
    ...(effort && isEffort(effort) && effort !== "max" ? ["-c", `model_reasoning_effort=${effort}`] : []),
  ];
}

/**
 * The Chair's command line when Codex is the Chair (A8): fixed flags and a checked
 * model name only; the request goes on stdin (`-`). Read-only sandbox, no git repo
 * needed (it runs in Roundtable's own folder), and no session saved.
 */
export function chairCodexArgs(model: string | null, effort: Effort | null): string[] {
  if (model !== null && !isModelName(model)) throw new Error(`Not a model name: ${model}`);
  return ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", ...codexModelFlags(model, effort), "-"];
}

/**
 * Starts codex. stdin is closed unless `stdin` is set: with a prompt argument and
 * stdin open it would wait for piped input. The Chair sends its request on stdin.
 */
export function spawnCodex(cmd: SeatCommand, args: string[], cwd: string, opts: { stdin?: boolean } = {}): ChildProcess {
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env: freshEnv(), stdio: [opts.stdin ? "pipe" : "ignore", "pipe", "pipe"] });
}
