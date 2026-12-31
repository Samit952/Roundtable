// detect() for every seat, plus git and gh, for the setup checklist (A6, A15).
//
// A14 rule 2: we only start the official programs and read exit codes or one
// boolean. `gh auth status` output is thrown away unread; from
// `claude auth status --json` only `loggedIn` is kept (the rest names the
// account). Nothing here reads a credential file.
import { tmpdir } from "node:os";
import { SEAT_INFO, type CheckId, type CheckItem, type DetectResult } from "../../shared/types.js";
import { NO_IDENTITY } from "../git/repo.js";
import { usualPlaces } from "./usual.js";
import { firstExisting, freshEnv, runProgram, which, type RunOptions, type RunResult } from "../system/which.js";

/** What detection needs from the system. Swapped for a fake in tests. */
export type Probe = {
  which(name: string): string | null;
  run(file: string, args: readonly string[], opts?: RunOptions): Promise<RunResult>;
  firstExisting(candidates: (string | undefined)[]): string | null;
  env: NodeJS.ProcessEnv;
};

/** A real probe. Builds the fresh PATH once and shares it across all lookups. */
export function systemProbe(): Probe {
  const env = freshEnv();
  return {
    env,
    which: (name) => which(name, env),
    run: (file, args, opts) => runProgram(file, args, { env, ...opts }),
    firstExisting,
  };
}

const DETECT_TIMEOUT = 10_000;

/** "git version 2.47.1.windows.1" -> "2.47.1". */
export function parseVersion(output: string): string | undefined {
  const firstLine = output.trim().split(/\r?\n/)[0] ?? "";
  return /\d+\.\d+(?:\.\d+)?/.exec(firstLine)?.[0];
}

/** Reads only `loggedIn` from `claude auth status --json`. Anything else is dropped. */
export function parseClaudeLoggedIn(stdout: string): boolean | "unknown" {
  try {
    const json: unknown = JSON.parse(stdout);
    if (json && typeof json === "object" && "loggedIn" in json && typeof json.loggedIn === "boolean") {
      return json.loggedIn;
    }
  } catch {
    // not JSON (older version?)
  }
  return "unknown";
}

async function version(probe: Probe, file: string): Promise<string | undefined> {
  const r = await probe.run(file, ["--version"], { timeoutMs: DETECT_TIMEOUT });
  return r.code === 0 ? parseVersion(r.stdout || r.stderr) : undefined;
}

export const FIX = {
  git: "winget install --id Git.Git -e",
  ghMissing: "winget install --id GitHub.cli -e",
  ghSignedOut: "gh auth login",
  claudeMissing: "irm https://claude.ai/install.ps1 | iex",
  claudeSignedOut: "claude auth login",
  agyMissing: "Install the Antigravity CLI from antigravity.google/docs/cli",
  agySignIn: "Run agy once in a terminal and sign in with your Google account",
  codexMissing: "npm.cmd install -g @openai/codex",
  codexSignedOut: "codex.cmd login",
} as const;

const COMMAND_FIXES = new Set<string>([FIX.git, FIX.ghMissing, FIX.ghSignedOut, FIX.claudeMissing, FIX.claudeSignedOut, FIX.codexMissing, FIX.codexSignedOut]);

/** For a program that isn't on the PATH: a terminal needs the whole path too. */
function fullCommand(file: string, args = ""): string {
  return `${/\.exe$/i.test(file) ? "& " : ""}"${file}" ${args}`.trim();
}

function fixFields(fix: string | undefined, isCommand = false): { fix?: string; fixIsCommand?: boolean } {
  if (!fix) return {};
  return isCommand || COMMAND_FIXES.has(fix) ? { fix, fixIsCommand: true } : { fix };
}

export async function detectGit(probe: Probe): Promise<DetectResult> {
  const file = probe.which("git");
  if (!file) return { installed: false, signedIn: false, fix: FIX.git };
  const v = await version(probe, file);
  if (!v) return { installed: true, signedIn: "unknown" };
  // The same question every commit asks. Outside any project, so only settings for the whole computer count.
  const who = await probe.run(file, ["var", "GIT_COMMITTER_IDENT"], { timeoutMs: DETECT_TIMEOUT, cwd: tmpdir() });
  const unknown = who.code !== null && who.code !== 0;
  return { installed: true, signedIn: true, version: v, ...(unknown ? { setup: `Git ${NO_IDENTITY}` } : {}) };
}

export async function detectGh(probe: Probe): Promise<DetectResult> {
  const file = probe.which("gh");
  if (!file) return { installed: false, signedIn: false, fix: FIX.ghMissing };
  const [v, auth] = await Promise.all([
    version(probe, file),
    // Exit code only. The output is never read, stored or logged.
    probe.run(file, ["auth", "status", "--hostname", "github.com"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 0 }),
  ]);
  const signedIn = auth.timedOut || auth.error ? "unknown" : auth.code === 0;
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : { fix: FIX.ghSignedOut }) };
}

export async function detectClaude(probe: Probe): Promise<DetectResult> {
  const onPath = probe.which("claude");
  const file = onPath ?? probe.firstExisting(usualPlaces("claude", probe.env));
  if (!file) return { installed: false, signedIn: false, fix: FIX.claudeMissing };
  const [v, auth] = await Promise.all([
    version(probe, file),
    probe.run(file, ["auth", "status", "--json"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 64_000 }),
  ]);
  const signedIn = parseClaudeLoggedIn(auth.stdout);
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : onPath ? { fix: FIX.claudeSignedOut } : { fix: fullCommand(file, "auth login"), fixIsCommand: true }) };
}

/**
 * agy has no auth-status command, but `agy usage --json` (account quota) only
 * works when signed in. Reads only `status`. A failure counts as signed out
 * only when it talks about signing in; anything else (network, timeout) is
 * "unknown", so a flaky connection never shows up as "not signed in".
 */
export function parseAgySignedIn(r: RunResult): boolean | "unknown" {
  if (r.timedOut || r.error) return "unknown";
  let status: unknown;
  try {
    const json: unknown = JSON.parse(r.stdout);
    if (json && typeof json === "object" && "status" in json) status = json.status;
  } catch {
    // not JSON
  }
  if (r.code === 0 && status === "SUCCESS") return true;
  return /sign.?in|log.?in|logged out|not authenticated|unauthenticated|auth(entication)? required|credential/i.test(`${r.stdout}\n${r.stderr}`)
    ? false
    : "unknown";
}

export async function detectAgy(probe: Probe): Promise<DetectResult> {
  const onPath = probe.which("agy");
  const file = onPath ?? probe.firstExisting(usualPlaces("agy", probe.env));
  if (!file) return { installed: false, signedIn: false, fix: FIX.agyMissing };
  const [v, usage] = await Promise.all([
    version(probe, file),
    probe.run(file, ["usage", "--json"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 64_000 }),
  ]);
  const signedIn = parseAgySignedIn(usage);
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : { fix: onPath ? FIX.agySignIn : `${FIX.agySignIn}. It isn't on your PATH, so type: ${fullCommand(file)}` }) };
}

/**
 * Codex CLI: `codex login status` exits 0 when signed in (with a ChatGPT plan or
 * an API key). Exit code only: its output is thrown away unread (A14 rule 2).
 */
export async function detectCodex(probe: Probe): Promise<DetectResult> {
  const file = probe.which("codex");
  if (!file) return { installed: false, signedIn: false, fix: FIX.codexMissing };
  const [v, auth] = await Promise.all([
    version(probe, file),
    probe.run(file, ["login", "status"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 0 }),
  ]);
  const signedIn = auth.timedOut || auth.error ? "unknown" : auth.code === 0;
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : { fix: FIX.codexSignedOut }) };
}

type CheckDef = {
  label: string;
  optional: boolean;
  needsSignIn: boolean;
  detect: (probe: Probe) => Promise<DetectResult>;
};

/** Claude Code and Codex CLI stand in for each other (one is the Chair), so neither is optional by itself: see canDoWithout. */
export const CHECKS: Record<CheckId, CheckDef> = {
  git: { label: "Git", optional: false, needsSignIn: false, detect: detectGit },
  gh: { label: "GitHub CLI", optional: true, needsSignIn: true, detect: detectGh },
  claude: { label: SEAT_INFO.claude.name, optional: false, needsSignIn: true, detect: detectClaude },
  agy: { label: SEAT_INFO.agy.name, optional: true, needsSignIn: true, detect: detectAgy },
  codex: { label: SEAT_INFO.codex.name, optional: false, needsSignIn: true, detect: detectCodex },
};

/** Turns a detect result into one checklist row with plain-words detail. */
export function toCheckItem(id: CheckId, r: DetectResult): CheckItem {
  const def = CHECKS[id];
  const base = { id, label: def.label, optional: def.optional, ...(r.version ? { version: r.version } : {}) };
  if (!r.installed) {
    return { ...base, status: "missing", detail: "Not found", ...fixFields(r.fix, r.fixIsCommand) };
  }
  if (r.setup) return { ...base, status: "setup", detail: "Found, but it needs one more step", fix: r.setup };
  if (!def.needsSignIn && r.signedIn === "unknown") return { ...base, status: "unknown", detail: "Found, but it didn't answer. Check again" };
  if (!def.needsSignIn) return { ...base, status: "ok", detail: "Found" };
  if (r.signedIn === true) return { ...base, status: "ok", detail: "Found and signed in" };
  if (r.signedIn === false) {
    return { ...base, status: "signed-out", detail: "Found, not signed in", ...fixFields(r.fix, r.fixIsCommand) };
  }
  return { ...base, status: "unknown", detail: "Found. Sign-in can't be checked", ...fixFields(r.fix, r.fixIsCommand) };
}

export async function detectOne(id: CheckId, probe: Probe = systemProbe()): Promise<CheckItem> {
  try {
    return toCheckItem(id, await CHECKS[id].detect(probe));
  } catch (err) {
    console.warn(`detect ${id} failed: ${(err as Error).message}`);
    return { id, label: CHECKS[id].label, optional: CHECKS[id].optional, status: "unknown", detail: "The check itself failed" };
  }
}

/** Runs every check in parallel. */
export async function detectAll(probe: Probe = systemProbe()): Promise<CheckItem[]> {
  const ids = Object.keys(CHECKS) as CheckId[];
  return Promise.all(ids.map((id) => detectOne(id, probe)));
}
