// Parser for `codex exec --json` output (developers.openai.com/codex/noninteractive).
//
// One JSON object per line, each with a `type`:
//   thread.started   thread_id (the session id, used by `codex exec resume <id>`)
//   turn.started     nothing to log
//   item.started     item {id, type, ...}: a command_execution starts (item.command)
//   item.completed   item.type agent_message (text), command_execution (command,
//                    aggregated_output, exit_code, status), file_change (changes:
//                    [{path, kind}]), mcp_tool_call, web_search, reasoning, todo_list
//   turn.completed   usage (tokens). The run finished.
//   turn.failed      error {message}. The run failed.
//   error            message: a thread-level error (a usage limit lands here too)
// Anything else is skipped, and lines that aren't JSON are kept as raw text, so a new
// version can't break a run. It gives the same log events as the other seats' parsers.
//
// No process code here: this is pure and tested with a recorded-shape fixture.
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

export class CodexStreamParser {
  private readonly lines = new LineSplitter();
  /** Lines that aren't JSON. */
  private readonly plain = new SecretLines();
  /** Command items whose output must not be logged (they touched a secret file). */
  private readonly secretItems = new Set<string>();
  /** Command items already logged as started, so item.completed doesn't log them twice. */
  private readonly startedItems = new Set<string>();
  private lastError: string | null = null;

  sessionId: string | null = null;
  result: SeatResult | null = null;
  /** The last thing the seat said, for when there's no result line. */
  lastText: string | null = null;

  push(chunk: string): RunEventData[] {
    return this.lines.push(chunk).flatMap((l) => this.line(l));
  }

  end(): RunEventData[] {
    const out = this.lines.end().flatMap((l) => this.line(l));
    // It ended after an error line, with no line that closes the turn.
    if (!this.result && this.lastError !== null) this.result = { ok: false, subtype: "error", text: this.lastError, denied: [] };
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
    switch (e.type) {
      case "thread.started": {
        const id = str(e.thread_id);
        if (!id || id === this.sessionId) return [];
        this.sessionId = id;
        return [{ kind: "session", sessionId: id, model: null }];
      }
      case "item.started":
        return isObj(e.item) ? this.started(e.item) : [];
      case "item.completed":
        return isObj(e.item) ? this.completed(e.item) : [];
      case "turn.completed": {
        const text = (this.lastText ?? "").trim();
        // Codex's input_tokens include the cached ones; Roundtable counts them apart.
        const u = isObj(e.usage) ? e.usage : {};
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
        const input = num(u.input_tokens);
        const cached = num(u.cached_input_tokens);
        const usage = tokenUsage({ input: input === null ? null : Math.max(0, input - (cached ?? 0)), output: u.output_tokens, cached, reasoning: u.reasoning_output_tokens });
        this.result = { ok: true, subtype: "success", text, denied: [], usage, turns: 1 };
        return [{ kind: "result", ok: true, subtype: "success", text: clipReply(redactSecrets(text)), turns: 1, durationMs: null, denied: [], usage }];
      }
      case "turn.failed": {
        const message = (isObj(e.error) ? str(e.error.message) : null) ?? this.lastError ?? "The turn failed";
        this.result = { ok: false, subtype: "error", text: message, denied: [] };
        return [{ kind: "result", ok: false, subtype: "error", text: clip(redactSecrets(message), MAX_TEXT_CHARS), turns: 1, durationMs: null, denied: [] }];
      }
      case "error": {
        const message = str(e.message) ?? "Codex reported an error";
        // "Reconnecting... 2/5": it goes on by itself.
        if (!/^\s*reconnecting\b/i.test(message)) this.lastError = message;
        return [{ kind: "error", text: clip(redactSecrets(message), MAX_RESULT_CHARS) }];
      }
      default:
        return [];
    }
  }

  private started(item: Json): RunEventData[] {
    if (item.type !== "command_execution") return [];
    const id = str(item.id) ?? "";
    this.startedItems.add(id);
    return [this.commandTool(id, item)];
  }

  private commandTool(id: string, item: Json): RunEventData {
    const command = str(item.command) ?? "";
    if (mentionsSecretFile(command)) this.secretItems.add(id);
    return { kind: "tool", toolId: id, name: "Bash", summary: clip(redactSecrets(command.replace(/\s+/g, " ").trim()), MAX_SUMMARY_CHARS) };
  }

  private completed(item: Json): RunEventData[] {
    const id = str(item.id) ?? "";
    switch (item.type) {
      case "agent_message": {
        const text = (str(item.text) ?? "").trim();
        if (!text) return [];
        this.lastText = text;
        return [{ kind: "text", text: clip(redactSecrets(text), MAX_TEXT_CHARS) }];
      }
      case "command_execution": {
        const out: RunEventData[] = this.startedItems.has(id) ? [] : [this.commandTool(id, item)];
        const exit = typeof item.exit_code === "number" ? item.exit_code : null;
        const isError = item.status === "failed" || item.status === "declined" || (exit !== null && exit !== 0);
        const text = this.secretItems.has(id)
          ? "(hidden: this command touched a file that can hold secrets)"
          : logged((str(item.aggregated_output) ?? "").trim(), MAX_RESULT_CHARS);
        out.push({ kind: "tool_result", toolId: id, text, isError });
        return out;
      }
      case "file_change": {
        const changes = Array.isArray(item.changes) ? item.changes : [];
        const paths = changes.map((c) => (isObj(c) ? (str(c.path) ?? "") : "")).filter(Boolean);
        const shown = paths.map((p) => (isSecretFile(p) ? "(a secret file)" : p.replace(/\\/g, "/")));
        return this.done(item, "Edit", clip(shown.join(", ") || "changed files", MAX_SUMMARY_CHARS));
      }
      case "mcp_tool_call": {
        const name = [str(item.server), str(item.tool)].filter(Boolean).join(".") || "tool";
        return this.done(item, name, "");
      }
      case "web_search":
        return this.done(item, "WebSearch", clip(redactSecrets(str(item.query) ?? ""), MAX_SUMMARY_CHARS));
      default:
        return [];
    }
  }

  /** A step that is over when it is first heard of. Its empty result says so; the log doesn't show that one. */
  private done(item: Json, name: string, summary: string): RunEventData[] {
    const toolId = str(item.id) ?? "";
    return [{ kind: "tool", toolId, name, summary }, { kind: "tool_result", toolId, text: "", isError: item.status === "failed" }];
  }
}
