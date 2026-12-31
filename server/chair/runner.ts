// One call to the Chair: start the Chair seat's CLI with no tools (claude) or a
// read-only sandbox (codex), send the request on stdin, read back the final
// answer. Roundtable only reads the answer text and whether it failed; the rest
// of the output is never stored or logged.
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { redactSecrets } from "../secrets.js";
import { clip, failWord, resultSaid } from "../seats/claude-stream.js";
import type { Effort } from "../../shared/models.js";
import { chairArgs, spawnClaude, type SeatCommand } from "../seats/claude.js";
import { CodexStreamParser } from "../seats/codex-stream.js";
import { chairCodexArgs, spawnCodex } from "../seats/codex.js";
import { awakeTimeout } from "../system/awake.js";
import { watchEnd } from "../system/ending.js";
import { modelRefused } from "../routing/router.js";
import { CHAIR_PROMPT } from "./prompts.js";

export type ChairCallInput = {
  /** The whole request: it goes on stdin. */
  input: string;
  /** Which CLI is the Chair. Default: claude. */
  seat?: "claude" | "codex";
  model: string;
  /** null or left out = the CLI's default effort. */
  effort?: Effort | null;
  /** A folder of Roundtable's own (never the user's repo). */
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
};

/** `rateLimit`: the usage line that came with the answer (Claude Code). `notStarted`: the program isn't there, so nothing was asked. */
export type ChairAnswer = { ok: true; text: string; rateLimit?: unknown } | { ok: false; error: string; rateLimit?: unknown; notStarted?: true };

/** Asks the Chair once. Tests swap in a fake. */
export type ChairCall = (call: ChairCallInput) => Promise<ChairAnswer>;

const MAX_STDOUT = 2_000_000;
const MAX_STDERR = 20_000;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The JSON values in some output: one per line, or one for all of it (an object, or a list of events). */
function jsonValues(stdout: string): unknown[] {
  const parse = (text: string): unknown[] => {
    try {
      const v = JSON.parse(text) as unknown;
      return Array.isArray(v) ? v : [v];
    } catch {
      return [];
    }
  };
  const whole = parse(stdout.trim());
  return whole.length > 0 ? whole : stdout.split(/\r?\n/).flatMap((l) => (l.trim() ? parse(l) : []));
}

/** Reads `claude -p --output-format stream-json` output: its last result, and its last usage line. The other lines are never kept. */
export function readClaudeJson(stdout: string): ChairAnswer {
  const events = jsonValues(stdout).filter(isObj);
  if (events.length === 0) return { ok: false, error: "Claude Code's answer wasn't the JSON Roundtable expected." };
  const limit = events.findLast((e) => e.type === "rate_limit_event")?.rate_limit_info;
  const answer = readResult(events.findLast((e) => e.type === "result"));
  return limit === undefined ? answer : { ...answer, rateLimit: limit };
}

function readResult(out: Json | undefined): ChairAnswer {
  if (!out) return { ok: false, error: "Claude Code's answer had no result in it." };
  const text = resultSaid(out);
  const subtype = typeof out.subtype === "string" ? out.subtype : "unknown";
  if (out.is_error === true || subtype !== "success") {
    return { ok: false, error: `Claude Code reported an error${failWord(subtype)}${text ? `: ${clip(redactSecrets(text), 300)}` : "."}` };
  }
  return { ok: true, text };
}

type Program = {
  name: string;
  start: () => ChildProcess;
  /** What goes on stdin. */
  stdin: string;
  read: (stdout: string) => ChairAnswer;
};

/**
 * Starts a Chair program, feeds it the request, and reads its answer. Never rejects.
 * A sleep cuts the connection the answer was coming over, so after one it is asked once more.
 */
async function runChair(p: Program, cwd: string, timeoutMs: number, signal: AbortSignal | undefined): Promise<ChairAnswer> {
  const first = await askOnce(p, cwd, timeoutMs, signal);
  if (first.answer.ok || !first.slept || signal?.aborted) return first.answer;
  return (await askOnce(p, cwd, timeoutMs, signal)).answer;
}

function askOnce(p: Program, cwd: string, timeoutMs: number, signal: AbortSignal | undefined): Promise<{ answer: ChairAnswer; slept: boolean }> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      mkdirSync(cwd, { recursive: true });
      child = p.start();
    } catch (err) {
      resolve({ answer: { ok: false, error: `Couldn't start ${p.name}: ${(err as Error).message}` }, slept: false });
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let why: string | null = null;
    const finish = (answer: ChairAnswer) => {
      if (settled) return;
      settled = true;
      timer.clear();
      signal?.removeEventListener("abort", onAbort);
      resolve({ answer, slept: timer.slept() });
    };
    const kill = (reason: string) => {
      why = reason;
      ending.stop();
    };
    const timer = awakeTimeout(timeoutMs, () => kill(`The Chair took longer than ${Math.round(timeoutMs / 1000)} seconds, so Roundtable stopped it.`));
    const onAbort = () => kill("Cancelled.");

    child.stdout?.setEncoding("utf8").on("data", (d: string) => {
      if (stdout.length < MAX_STDOUT) stdout += d;
    });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => {
      if (stderr.length < MAX_STDERR) stderr += d;
    });
    child.on("error", (err) => finish({ ok: false, error: `${p.name} failed to run: ${err.message}` }));
    const ending = watchEnd(child, (code) => {
      if (why) return finish({ ok: false, error: why });
      if (stdout.trim()) {
        const answer = p.read(stdout);
        if (answer.ok || !stderr.trim()) return finish(answer);
        const line = stderr.split(/\r?\n/).find((l) => l.trim()) ?? "";
        return finish({ ...answer, error: `${answer.error}${line ? ` ${clip(redactSecrets(line.trim()), 300)}` : ""}` });
      }
      const firstLine = stderr.split(/\r?\n/).find((l) => l.trim()) ?? "";
      finish({
        ok: false,
        error: `${p.name} stopped without an answer (exit code ${code ?? "none"})${firstLine ? `: ${clip(redactSecrets(firstLine.trim()), 300)}` : "."}`,
      });
    });

    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort);

    // A closed pipe (the program died early) must not crash the server.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(p.stdin, "utf8");
  });
}

/** Asks, and once more without a model and effort when the program refuses them. */
async function askWithDefaults(ask: (model: string | null, effort: Effort | null) => Promise<ChairAnswer>, model: string, effort: Effort | null, signal: AbortSignal | undefined): Promise<ChairAnswer> {
  const first = await ask(model, effort);
  if (first.ok || signal?.aborted || !modelRefused(first.error)) return first;
  const second = await ask(null, null);
  return second.ok ? second : first;
}

/**
 * The real call: the user's own, unmodified claude program (A14 rule 2).
 * If the model or effort is refused, it asks once more with Claude Code's own defaults.
 */
export function claudeChairCall(findClaude: () => SeatCommand | null): ChairCall {
  return async ({ input, model, effort, cwd, timeoutMs, signal }) => {
    const cmd = findClaude();
    if (!cmd) return { ok: false, notStarted: true, error: "Claude Code isn't installed, or Roundtable can't find it. Check the setup list on the welcome page." };
    return askWithDefaults(
      (m, e) =>
        runChair(
          { name: "Claude Code", start: () => spawnClaude(cmd, chairArgs(CHAIR_PROMPT, m, e), cwd, { stdin: true }), stdin: input, read: readClaudeJson },
          cwd,
          timeoutMs,
          signal,
        ),
      model,
      effort ?? null,
      signal,
    );
  };
}

/** Reads `codex exec --json` output: the last agent message of a turn that completed. */
export function readCodexJson(stdout: string): ChairAnswer {
  const parser = new CodexStreamParser();
  parser.push(stdout);
  parser.end();
  const r = parser.result;
  if (!r) return { ok: false, error: "Codex's answer had no result in it." };
  if (!r.ok) return { ok: false, error: `Codex reported an error: ${clip(redactSecrets(r.text), 300)}` };
  if (!r.text.trim()) return { ok: false, error: "Codex finished without an answer." };
  return { ok: true, text: r.text };
}

/**
 * The real call: the user's own, unmodified codex program (A14 rule 2), in a
 * read-only sandbox, with no session saved and the request on stdin (`-`).
 * If the model or effort is refused, it asks once more with Codex's own defaults.
 */
export function codexChairCall(findCodex: () => SeatCommand | null): ChairCall {
  return async ({ input, model, effort, cwd, timeoutMs, signal }) => {
    const cmd = findCodex();
    if (!cmd) return { ok: false, notStarted: true, error: "Codex CLI isn't installed, or Roundtable can't find it. Check the setup list on the welcome page." };
    const ask = (m: string | null, e: Effort | null) =>
      runChair(
        { name: "Codex CLI", start: () => spawnCodex(cmd, chairCodexArgs(m, e), cwd, { stdin: true }), stdin: `${CHAIR_PROMPT}\n\n${input}`, read: readCodexJson },
        cwd,
        timeoutMs,
        signal,
      );
    return askWithDefaults(ask, model, effort ?? null, signal);
  };
}

/** The Chair call for whichever seat is the Chair. */
export function seatChairCall(find: { claude: () => SeatCommand | null; codex: () => SeatCommand | null }): ChairCall {
  const claude = claudeChairCall(find.claude);
  const codex = codexChairCall(find.codex);
  return (call) => (call.seat === "codex" ? codex(call) : claude(call));
}
