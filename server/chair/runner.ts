// One call to the Chair: start `claude -p` with no tools, send the request on
// stdin, read back the final answer. Roundtable only reads `result`, `is_error`
// and `subtype` from the output; the rest is never stored or logged.
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { redactSecrets } from "../secrets.js";
import { clip } from "../seats/claude-stream.js";
import { chairArgs, spawnClaude, type SeatCommand } from "../seats/claude.js";
import { killTree } from "../system/which.js";
import { CHAIR_PROMPT } from "./prompts.js";

export type ChairCallInput = {
  /** The whole request: it goes on stdin. */
  input: string;
  model: string;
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

/** The real call: the user's own, unmodified claude program (A14 rule 2). */
export function claudeChairCall(findClaude: () => SeatCommand | null): ChairCall {
  return ({ input, model, cwd, timeoutMs, signal }) =>
    new Promise((resolve) => {
      const cmd = findClaude();
      if (!cmd) {
        resolve({ ok: false, error: "Claude Code isn't installed, or Roundtable can't find it. Check the setup list on the welcome page." });
        return;
      }
      let child: ChildProcess;
      try {
        mkdirSync(cwd, { recursive: true });
        child = spawnClaude(cmd, chairArgs(CHAIR_PROMPT, model), cwd, { stdin: true });
      } catch (err) {
        resolve({ ok: false, error: `Couldn't start Claude Code: ${(err as Error).message}` });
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
      child.on("error", (err) => finish({ ok: false, error: `Claude Code failed to run: ${err.message}` }));
      child.on("close", (code) => {
        if (why) return finish({ ok: false, error: why });
        if (stdout.trim()) return finish(readClaudeJson(stdout));
        const firstLine = stderr.split(/\r?\n/).find((l) => l.trim()) ?? "";
        finish({
          ok: false,
          error: `Claude Code stopped without an answer (exit code ${code ?? "none"})${firstLine ? `: ${clip(redactSecrets(firstLine.trim()), 300)}` : "."}`,
        });
      });

      // A closed pipe (the program died early) must not crash the server.
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input, "utf8");
    });
}
