// Parser for `agy -p --output-format stream-json` output (Antigravity CLI 1.5.28).
//
// One JSON object per line, each with an `event` field:
//   init         first line: conversation_id, init.cwd, init.tools, init.permission_mode
//   step_update  step_update.step_type is user_input, agent_response, tool or checkpoint;
//                state is ACTIVE while it runs, then DONE (or ERROR when a tool was denied or failed). Tool steps carry
//                tool_name and tool_info {name, parameters, output, error}. Reply text comes
//                as text_delta pieces (ACTIVE ones, then a last piece with DONE).
//   result       last line: conversation_id, status ("SUCCESS" or "ERROR"), response (the final
//                text), error, num_turns, duration_seconds, usage, and denied_actions when a
//                tool needed a permission headless mode can't ask for (it is soft-denied and
//                the run still exits 0).
// Anything else is skipped, and lines that aren't JSON are kept as raw text, so a new
// version can't break a run. It gives the same log events as the Claude parser.
//
// No process code here: this is pure and tested with recorded output.
import type { RunEventData } from "../../shared/types.js";
import { SecretLines, isSecretFile, mentionsSecretFile, redactSecrets } from "../secrets.js";
import { LineSplitter, MAX_RESULT_CHARS, clip, clipReply, logged, tokenUsage, type SeatResult } from "./claude-stream.js";

const MAX_SUMMARY_CHARS = 200;
const MAX_TEXT_CHARS = 20_000;

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A path relative to the worktree when it's inside it, with forward slashes. */
function shortPath(file: string, cwd: string | null): string {
  const norm = file.replace(/\\/g, "/");
  if (cwd) {
    const base = cwd.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
    if (norm.toLowerCase().startsWith(base.toLowerCase())) return norm.slice(base.length);
  }
  return norm;
}

export class AgyStreamParser {
  private readonly lines = new LineSplitter();
  /** Lines that aren't JSON. */
  private readonly plain = new SecretLines();
  /** Tool steps whose output must not be logged (they touched a secret file). */
  private readonly secretSteps = new Set<number>();
  private cwd: string | null = null;
  /** Reply text of the step being streamed, so one reply is logged once, not in pieces. */
  private pending: { step: number; text: string } | null = null;

  sessionId: string | null = null;
  result: SeatResult | null = null;
  /** The last thing the seat said, for when there's no result line. */
  lastText: string | null = null;

  /** Feed raw stdout. Returns the log events found in it. */
  push(chunk: string): RunEventData[] {
    return this.lines.push(chunk).flatMap((l) => this.line(l));
  }

  /** Call once stdout has closed. */
  end(): RunEventData[] {
    const out = this.lines.end().flatMap((l) => this.line(l));
    out.push(...this.flushText());
    return out;
  }

  line(raw: string): RunEventData[] {
    const line = raw.trim();
    if (!line) return [];
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      const text = this.plain.hide(line);
      return text === null ? [] : [{ kind: "raw", text: clip(text, MAX_RESULT_CHARS) }];
    }
    return isObj(event) ? this.event(event) : [];
  }

  event(e: Json): RunEventData[] {
    switch (e.event) {
      case "init":
        return this.init(e);
      case "step_update":
        return isObj(e.step_update) ? this.step(e.step_update) : [];
      case "result":
        return isObj(e.result) ? [...this.flushText(), ...this.finish(e.result)] : [];
      default:
        return [];
    }
  }

  private init(e: Json): RunEventData[] {
    if (isObj(e.init)) this.cwd = str(e.init.cwd);
    const sessionId = str(e.conversation_id);
    if (!sessionId || this.sessionId === sessionId) return [];
    this.sessionId = sessionId;
    return [{ kind: "session", sessionId, model: isObj(e.init) ? str(e.init.model) : null }];
  }

  private step(s: Json): RunEventData[] {
    const index = num(s.step_index) ?? -1;
    const out: RunEventData[] = [];
    // Reply text arrives in pieces; a new step (or the end) closes the one before.
    if (this.pending && this.pending.step !== index) out.push(...this.flushText());

    if (s.step_type === "agent_response") {
      const delta = str(s.text_delta);
      if (delta) {
        if (this.pending && this.pending.step === index) this.pending.text += delta;
        else this.pending = { step: index, text: delta };
      }
      if (s.state === "DONE") out.push(...this.flushText());
    } else if (s.step_type === "tool" && isObj(s.tool_info)) {
      out.push(...this.tool(index, s, s.tool_info));
    }
    return out;
  }

  private flushText(): RunEventData[] {
    const p = this.pending;
    this.pending = null;
    const text = p?.text.trim();
    if (!text) return [];
    this.lastText = text;
    return [{ kind: "text", text: clip(redactSecrets(text), MAX_TEXT_CHARS) }];
  }

  private tool(index: number, s: Json, info: Json): RunEventData[] {
    const toolId = `step-${index}`;
    const name = str(s.tool_name) ?? str(info.name) ?? "tool";
    const params = isObj(info.parameters) ? info.parameters : {};
    const out: RunEventData[] = [];
    if (s.state === "ACTIVE") {
      if (this.touchesSecret(params)) this.secretSteps.add(index);
      out.push({ kind: "tool", toolId, name, summary: this.summary(name, params) });
    } else {
      // DONE, or ERROR when the tool was denied or failed: either way the step is over.
      const error = isObj(info.error) ? (str(info.error.message) ?? "The tool failed.") : null;
      const output = str(info.output) ?? "";
      if (!this.secretSteps.has(index) && !this.touchesSecret(params)) {
        out.push({ kind: "tool_result", toolId, text: logged((error ?? output).trim(), MAX_RESULT_CHARS), isError: error !== null });
      } else {
        out.push({ kind: "tool_result", toolId, text: "(hidden: this file can hold secrets)", isError: error !== null });
      }
    }
    return out;
  }

  private touchesSecret(params: Json): boolean {
    for (const v of Object.values(params)) {
      if (typeof v !== "string") continue;
      if (isSecretFile(v) || mentionsSecretFile(v)) return true;
    }
    return false;
  }

  /** One short line saying what the tool call does. */
  private summary(name: string, params: Json): string {
    const file = str(params.Path) ?? str(params.AbsolutePath) ?? str(params.TargetFile) ?? str(params.file_path);
    let s: string;
    if (file) s = shortPath(file, this.cwd);
    else if (str(params.CommandLine)) s = str(params.CommandLine) ?? "";
    else if (str(params.Query)) s = str(params.Query) ?? "";
    else if (str(params.Url)) s = str(params.Url) ?? "";
    else s = name;
    return clip(redactSecrets(s.replace(/\s+/g, " ").trim()), MAX_SUMMARY_CHARS);
  }

  private finish(r: Json): RunEventData[] {
    const status = str(r.status) ?? "unknown";
    const text = (str(r.response) ?? "").trim();
    const error = str(r.error);
    const denied = Array.isArray(r.denied_actions)
      ? r.denied_actions.map((d) => (isObj(d) ? (str(d.display_name) ?? str(d.action) ?? "a tool") : "a tool"))
      : [];
    const ok = status === "SUCCESS" && !error;
    const shown = ok ? text : error || text;
    const u = isObj(r.usage) ? r.usage : {};
    const usage = tokenUsage({ input: u.input_tokens, output: u.output_tokens, cached: u.cache_read_tokens, reasoning: u.thinking_tokens });
    const durationMs = num(r.duration_seconds) === null ? null : Math.round((num(r.duration_seconds) ?? 0) * 1000);
    this.result = { ok, subtype: status.toLowerCase(), text: shown, denied, usage, turns: num(r.num_turns), durationMs };
    if (text) this.lastText = text;
    const sessionId = str(r.conversation_id);
    if (sessionId && !this.sessionId) this.sessionId = sessionId;
    return [
      {
        kind: "result",
        ok,
        subtype: status.toLowerCase(),
        text: clipReply(redactSecrets(shown)),
        turns: num(r.num_turns),
        durationMs,
        denied,
        usage,
      },
    ];
  }
}
