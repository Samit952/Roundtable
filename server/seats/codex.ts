// The Codex CLI automatic seat (A5): starts the user's own, unmodified `codex`
// program in non-interactive mode (`codex exec`). It signs in with a ChatGPT plan
// or an API key; Roundtable never reads or copies that login (A14 rule 2), and
// never touches ~/.codex/auth.json.
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { effortSent, isEffort, isModelName, type Effort } from "../../shared/models.js";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { freshEnv, spawnProgram, which } from "../system/which.js";
import { OWN_GROUP } from "../system/ending.js";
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
 * Codex's highest level here is xhigh, so that is what "max" gets; only checked names reach the command line. null = no flag.
 */
export function codexModelFlags(model: string | null | undefined, effort: Effort | null | undefined): string[] {
  const level = effortSent("codex", model, isEffort(effort) ? effort : null);
  return [
    ...(model && isModelName(model) ? ["-m", model] : []),
    ...(level ? ["-c", `model_reasoning_effort=${level}`] : []),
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
 * Lets plain `npm` work inside Codex's Windows sandbox (A5). The sandbox runs
 * commands as another Windows user. If npm was ever updated with `npm i -g npm`,
 * npm.ps1 picks that copy in %APPDATA%\npm, which that user can see but not open,
 * and `npm test` dies with "Cannot find module npm-cli.js". Pointing npm's prefix
 * at Node's own folder makes it use the copy that comes with Node.
 * Empty when it isn't needed: not Windows, no sandbox, or no npm next to Node.
 */
export function sandboxNpmEnv(
  args: readonly string[],
  nodeFile: string | null,
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
  if (platform !== "win32" || !nodeFile || args.includes("danger-full-access")) return {};
  const dir = path.win32.dirname(nodeFile);
  return exists(path.win32.join(dir, "node_modules", "npm", "bin", "npm-cli.js")) ? { npm_config_prefix: dir } : {};
}

/**
 * Starts codex. stdin is closed unless `stdin` is set: with a prompt argument and
 * stdin open it would wait for piped input. The Chair sends its request on stdin.
 */
export function spawnCodex(cmd: SeatCommand, args: string[], cwd: string, opts: { stdin?: boolean; env?: NodeJS.ProcessEnv } = {}): ChildProcess {
  const env = freshEnv({ ...opts.env, ...sandboxNpmEnv(args, process.platform === "win32" ? which("node") : null) });
  return spawnProgram(cmd.file, [...cmd.prefixArgs, ...args], { cwd, env, stdio: [opts.stdin ? "pipe" : "ignore", "pipe", "pipe"], ...OWN_GROUP });
}
