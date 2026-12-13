// One call to the Chair: start the Chair seat's CLI with no tools (claude) or a
// read-only sandbox (codex), send the request on stdin, read back the final
// answer. Roundtable only reads the answer text and whether it failed; the rest
// of the output is never stored or logged.
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { redactSecrets } from "../secrets.js";
import { clip } from "../seats/claude-stream.js";
import type { Effort } from "../../shared/models.js";
import { chairArgs, spawnClaude, type SeatCommand } from "../seats/claude.js";
import { CodexStreamParser } from "../seats/codex-stream.js";
import { chairCodexArgs, spawnCodex } from "../seats/codex.js";
import { killTree } from "../system/which.js";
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

export type ChairAnswer = { ok: true; text: string } | { ok: false; error: string };

/** Asks the Chair once. Tests swap in a fake. */
export type ChairCall = (call: ChairCallInput) => Promise<ChairAnswer>;

const MAX_STDOUT = 2_000_000;
const MAX_STDERR = 20_000;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads `claude -p --output-format json` output: one result object. */
export function readClaudeJson(stdout: string): ChairAnswer {
  let out: unknown;
  try {
    out = JSON.parse(stdout.trim());
  } catch {
    return { ok: false, error: "Claude Code's answer wasn't the JSON Roundtable expected." };
  }
  // Older versions with --verbose print a list of events; the result is the last.
  if (Array.isArray(out)) out = [...(out as unknown[])].reverse().find((e) => isObj(e) && e.type === "result");
  if (!isObj(out)) return { ok: false, error: "Claude Code's answer had no result in it." };
  const text = typeof out.result === "string" ? out.result : "";
  const subtype = typeof out.subtype === "string" ? out.subtype : "unknown";
  if (out.is_error === true || subtype !== "success") {
    return { ok: false, error: `Claude Code reported an error (${subtype})${text ? `: ${clip(redactSecrets(text), 300)}` : "."}` };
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

/** Starts a Chair program, feeds it the request, and reads its answer. Never rejects. */
function runChair(p: Program, cwd: string, timeoutMs: number, signal: AbortSignal | undefined): Promise<ChairAnswer> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      mkdirSync(cwd, { recursive: true });
      child = p.start();
    } catch (err) {
      resolve({ ok: false, error: `Couldn't start ${p.name}: ${(err as Error).message}` });
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let why: string | null = null;
    const finish = (answer: ChairAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(answer);
    };
    const kill = (reason: string) => {
      why = reason;
      if (child.pid !== undefined) killTree(child.pid);
    };
    const timer = setTimeout(() => kill(`The Chair took longer than ${Math.round(timeoutMs / 1000)} seconds, so Roundtable stopped it.`), timeoutMs);
    const onAbort = () => kill("Cancelled.");
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort);

    child.stdout?.setEncoding("utf8").on("data", (d: string) => {
      if (stdout.length < MAX_STDOUT) stdout += d;
    });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => {
      if (stderr.length < MAX_STDERR) stderr += d;
    });
    child.on("error", (err) => finish({ ok: false, error: `${p.name} failed to run: ${err.message}` }));
    child.on("close", (code) => {
      if (why) return finish({ ok: false, error: why });
      if (stdout.trim()) {
        const answer = p.read(stdout);
        if (answer.ok || !stderr.trim()) return finish(answer);
        const line = stderr.split(/\r?\n/).find((l) => l.trim()) ?? "";
        return finish({ ok: false, error: `${answer.error}${line ? ` ${clip(redactSecrets(line.trim()), 300)}` : ""}` });
      }
      const firstLine = stderr.split(/\r?\n/).find((l) => l.trim()) ?? "";
      finish({
        ok: false,
        error: `${p.name} stopped without an answer (exit code ${code ?? "none"})${firstLine ? `: ${clip(redactSecrets(firstLine.trim()), 300)}` : "."}`,
      });
    });

    // A closed pipe (the program died early) must not crash the server.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(p.stdin, "utf8");
  });
}

/** The real call: the user's own, unmodified claude program (A14 rule 2). */
export function claudeChairCall(findClaude: () => SeatCommand | null): ChairCall {
  return async ({ input, model, effort, cwd, timeoutMs, signal }) => {
    const cmd = findClaude();
    if (!cmd) return { ok: false, error: "Claude Code isn't installed, or Roundtable can't find it. Check the setup list on the welcome page." };
    return runChair(
      { name: "Claude Code", start: () => spawnClaude(cmd, chairArgs(CHAIR_PROMPT, model, effort ?? null), cwd, { stdin: true }), stdin: input, read: readClaudeJson },
      cwd,
      timeoutMs,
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
    if (!cmd) return { ok: false, error: "Codex CLI isn't installed, or Roundtable can't find it. Check the setup list on the welcome page." };
    const ask = (m: string | null, e: Effort | null) =>
      runChair(
        { name: "Codex CLI", start: () => spawnCodex(cmd, chairCodexArgs(m, e), cwd, { stdin: true }), stdin: `${CHAIR_PROMPT}\n\n${input}`, read: readCodexJson },
        cwd,
        timeoutMs,
        signal,
      );
    const first = await ask(model, effort ?? null);
    if (first.ok || signal?.aborted || !modelRefused(first.error)) return first;
    const second = await ask(null, null);
    return second.ok ? second : first;
  };
}

/** The Chair call for whichever seat is the Chair. */
export function seatChairCall(find: { claude: () => SeatCommand | null; codex: () => SeatCommand | null }): ChairCall {
  const claude = claudeChairCall(find.claude);
  const codex = codexChairCall(find.codex);
  return (call) => (call.seat === "codex" ? codex(call) : claude(call));
}
