// detect() for every seat, plus git and gh, for the setup checklist (A6, A15).
//
// A14 rule 2: we only start the official programs and read exit codes or one
// boolean. `gh auth status` output is thrown away unread; from
// `claude auth status --json` only `loggedIn` is kept (the rest names the
// account). Nothing here reads a credential file.
import path from "node:path";
import { SEAT_INFO, type CheckId, type CheckItem, type DetectResult } from "../../shared/types.js";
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
  agyAppMissing: "Install Antigravity from antigravity.google",
} as const;

const COMMAND_FIXES = new Set<string>([FIX.git, FIX.ghMissing, FIX.ghSignedOut, FIX.claudeMissing, FIX.claudeSignedOut]);

function fixFields(fix: string | undefined): { fix?: string; fixIsCommand?: boolean } {
  if (!fix) return {};
  return COMMAND_FIXES.has(fix) ? { fix, fixIsCommand: true } : { fix };
}

export async function detectGit(probe: Probe): Promise<DetectResult> {
  const file = probe.which("git");
  if (!file) return { installed: false, signedIn: false, fix: FIX.git };
  const v = await version(probe, file);
  return v ? { installed: true, signedIn: true, version: v } : { installed: false, signedIn: false, fix: FIX.git };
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
  const file = probe.which("claude");
  if (!file) return { installed: false, signedIn: false, fix: FIX.claudeMissing };
  const [v, auth] = await Promise.all([
    version(probe, file),
    probe.run(file, ["auth", "status", "--json"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 64_000 }),
  ]);
  const signedIn = parseClaudeLoggedIn(auth.stdout);
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : { fix: FIX.claudeSignedOut }) };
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
  const file = probe.which("agy");
  if (!file) return { installed: false, signedIn: false, fix: FIX.agyMissing };
  const [v, usage] = await Promise.all([
    version(probe, file),
    probe.run(file, ["usage", "--json"], { timeoutMs: DETECT_TIMEOUT, maxOutput: 64_000 }),
  ]);
  const signedIn = parseAgySignedIn(usage);
  return { installed: true, signedIn, version: v, ...(signedIn === true ? {} : { fix: FIX.agySignIn }) };
}

/** Where the Antigravity app installs on Windows. It has no launcher on PATH (PLAN.md Part D Q4). */
export function antigravityAppCandidates(env: NodeJS.ProcessEnv): (string | undefined)[] {
  const join = (base: string | undefined, ...parts: string[]) => (base ? path.join(base, ...parts) : undefined);
  return [
    join(env.LOCALAPPDATA, "Programs", "antigravity", "Antigravity.exe"),
    join(env.ProgramFiles, "Antigravity", "Antigravity.exe"),
    join(env.ProgramFiles, "Google", "Antigravity", "Antigravity.exe"),
  ];
}

export async function detectAgyApp(probe: Probe): Promise<DetectResult> {
  const found = probe.firstExisting(antigravityAppCandidates(probe.env)) ?? probe.which("antigravity");
  if (!found) return { installed: false, signedIn: false, fix: FIX.agyAppMissing };
  return { installed: true, signedIn: true };
}

/** Handoff seats are always available: the user carries the prompt over. */
export async function detectHandoff(): Promise<DetectResult> {
  return { installed: true, signedIn: true };
}

type CheckDef = {
  label: string;
  optional: boolean;
  needsSignIn: boolean;
  detect: (probe: Probe) => Promise<DetectResult>;
};

export const CHECKS: Record<CheckId, CheckDef> = {
  git: { label: "Git", optional: false, needsSignIn: false, detect: detectGit },
  gh: { label: "GitHub CLI", optional: true, needsSignIn: true, detect: detectGh },
  claude: { label: SEAT_INFO.claude.name, optional: false, needsSignIn: true, detect: detectClaude },
  agy: { label: SEAT_INFO.agy.name, optional: false, needsSignIn: true, detect: detectAgy },
  "agy-app": { label: SEAT_INFO["agy-app"].name, optional: true, needsSignIn: false, detect: detectAgyApp },
  "gemini-app": { label: SEAT_INFO["gemini-app"].name, optional: false, needsSignIn: false, detect: detectHandoff },
  chatgpt: { label: SEAT_INFO.chatgpt.name, optional: true, needsSignIn: false, detect: detectHandoff },
};

/** Turns a detect result into one checklist row with plain-words detail. */
export function toCheckItem(id: CheckId, r: DetectResult): CheckItem {
  const def = CHECKS[id];
  const base = { id, label: def.label, optional: def.optional, ...(r.version ? { version: r.version } : {}) };
  if (!r.installed) {
    return { ...base, status: "missing", detail: "Not found", ...fixFields(r.fix) };
  }
  if (SEAT_INFO[id as keyof typeof SEAT_INFO]?.mode === "handoff") {
    return { ...base, status: "ok", detail: "Always ready. You carry the prompt over" };
  }
  if (!def.needsSignIn) return { ...base, status: "ok", detail: "Found" };
  if (r.signedIn === true) return { ...base, status: "ok", detail: "Found and signed in" };
  if (r.signedIn === false) {
    return { ...base, status: "signed-out", detail: "Found, not signed in", ...fixFields(r.fix) };
  }
  return { ...base, status: "unknown", detail: "Found. Sign-in can't be checked", ...fixFields(r.fix) };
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
