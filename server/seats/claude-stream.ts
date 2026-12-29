// Parser for `claude -p --output-format stream-json --verbose` output.
//
// The output is one JSON object per line. The types seen (Claude Code 2.1.341):
//   system/init        first line: session_id, model, permissionMode, tools ...
//   assistant          message.content: text, thinking, tool_use blocks
//   user               message.content: tool_result blocks
//   rate_limit_event   rate_limit_info with five_hour / seven_day utilization
//   system/<other>     thinking_tokens and friends (skipped)
//   result             last line: subtype, is_error, result (final text), num_turns,
//                      duration_ms, permission_denials
// Anything else is skipped, and lines that aren't JSON are kept as raw text, so
// a new Claude Code version can't break a run.
//
// No process code here: this is pure and tested with recorded output.
import type { RunEventData, TokenUsage } from "../../shared/types.js";
import { SecretLines, hideSecretOutput, isSecretFile, mentionsSecretFile, redactSecrets } from "../secrets.js";

/** Longest tool result kept in the log. The worktree has the full files. */
export const MAX_RESULT_CHARS = 600;
const MAX_SUMMARY_CHARS = 200;
const MAX_TEXT_CHARS = 20_000;

/** The longest line kept whole, far above any picture or file a program prints. Of a longer one only the start is kept. */
const MAX_LINE_CHARS = 64_000_000;
/** How much of a text is looked through for the log, which shows far less. */
const MAX_READ_CHARS = 200_000;

/** Splits a byte stream into lines. Copes with CRLF and lines cut across chunks. */
export class LineSplitter {
  /** The unfinished line, in the pieces it came in: joining them once keeps a long line fast. */
  private rest: string[] = [];
  private length = 0;

  constructor(private readonly max = MAX_LINE_CHARS) {}

  push(chunk: string): string[] {
    const parts = chunk.split("\n");
    const last = parts.pop() ?? "";
    const lines = parts.map((part) => {
      this.keep(part);
      const line = this.take();
      return line.endsWith("\r") ? line.slice(0, -1) : line;
    });
    this.keep(last);
    return lines;
  }

  /** The last line, if the stream ended without a newline. */
  end(): string[] {
    const last = this.take();
    return last.trim() ? [last] : [];
  }

  private keep(piece: string): void {
    this.length += piece.length;
    if (this.length <= this.max) this.rest.push(piece);
    else this.rest = [this.rest.join("").slice(0, MAX_READ_CHARS) || piece.slice(0, MAX_READ_CHARS)];
  }

  private take(): string {
    const line = this.rest.join("");
    this.rest = [];
    this.length = 0;
    return line;
  }
}

/** How a run ended, as the seat's own output said. Both seats' parsers give this shape. */
export type SeatResult = {
  ok: boolean;
  subtype: string;
  text: string;
  denied: string[];
  /** The same with what each was for: "Write .husky/pre-commit", "Bash: pytest -q". */
  deniedWhat?: string[];
  /** Files in its own folder the seat's program didn't let it write. */
  refusedFiles?: string[];
  /** Tokens it used, when the seat reports them. */
  usage?: TokenUsage | null;
  turns?: number | null;
  durationMs?: number | null;
};

/**
 * A seat's token counts in one shape. `input` counts input tokens not read from
 * a cache; `cached` the ones that were. Returns null when there is nothing to read.
 */
export function tokenUsage(u: { input?: unknown; output?: unknown; cached?: unknown; reasoning?: unknown; costUsd?: unknown }): TokenUsage | null {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const out: TokenUsage = { input: n(u.input), output: n(u.output), cached: n(u.cached), reasoning: n(u.reasoning), costUsd: n(u.costUsd) };
  return Object.values(out).some((v) => v !== null) ? out : null;
}
export type ClaudeResult = SeatResult;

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

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A seat's whole reply, cut in the middle: what others need from it (the team's note, the files it waits for) comes last. */
export function clipReply(text: string, max = MAX_TEXT_CHARS): string {
  if (text.length <= max) return text;
  const end = Math.floor(max * 0.4);
  return `${text.slice(0, max - end - 20).trimEnd()}\n\n[... cut ...]\n\n${text.slice(-end)}`;
}

/** A program's own output for the log: without secrets, and cut. */
export function logged(text: string, max: number): string {
  return clip(hideSecretOutput(text.slice(0, MAX_READ_CHARS)), max);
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

/** The text inside a tool_result block (a string, or a list of text parts). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (isObj(part) && part.type === "text" ? (str(part.text) ?? "") : isObj(part) ? `[${String(part.type)}]` : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** What a result line says: its text, or for a failure without one the reasons in `errors`. */
export function resultSaid(e: Json): string {
  const text = (str(e.result) ?? "").trim();
  if (text || !Array.isArray(e.errors) || (e.is_error !== true && e.subtype === "success")) return text;
  return e.errors
    .map((err) => (isObj(err) ? (str(err.message) ?? "") : (str(err) ?? "")).trim())
    .filter(Boolean)
    .join(" ");
}

/** Claude Code's word for how it failed, in brackets. It says "success" for a request that failed, which helps nobody. */
export function failWord(subtype: string): string {
  return subtype === "success" ? "" : ` (${subtype})`;
}

export class ClaudeStreamParser {
  private readonly lines = new LineSplitter();
  /** Lines that aren't JSON. */
  private readonly plain = new SecretLines();
  /** Tool calls whose results must not be logged (they touched a secret file). */
  private readonly secretTools = new Set<string>();
  private cwd: string | null = null;

  sessionId: string | null = null;
  result: ClaudeResult | null = null;
  /** The seat's answers so far. Something it left running can end later and give it one more turn, with a result of its own. */
  private readonly answers: string[] = [];
  /** The last thing the seat said, for when there's no result line. */
  lastText: string | null = null;

  /** Feed raw stdout. Returns the log events found in it. */
  push(chunk: string): RunEventData[] {
    return this.lines.push(chunk).flatMap((l) => this.line(l));
  }

  /** Call once stdout has closed. */
  end(): RunEventData[] {
    return this.lines.end().flatMap((l) => this.line(l));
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
      case "system":
        return e.subtype === "init" ? this.init(e) : [];
      case "assistant":
        return this.assistant(e);
      case "user":
        return this.toolResults(e);
      case "rate_limit_event":
        return isObj(e.rate_limit_info) ? [{ kind: "rate_limit", info: e.rate_limit_info }] : [];
      case "result":
        return this.finish(e);
      default:
        return [];
    }
  }

  private init(e: Json): RunEventData[] {
    this.cwd = str(e.cwd);
    const sessionId = str(e.session_id);
    if (!sessionId) return [];
    // Resumed sessions send init again with the same id; log it once.
    if (this.sessionId === sessionId) return [];
    this.sessionId = sessionId;
    return [{ kind: "session", sessionId, model: str(e.model) }];
  }

  private assistant(e: Json): RunEventData[] {
    // Sub-agent chatter (parent_tool_use_id set) is skipped; the main thread is enough.
    if (str(e.parent_tool_use_id)) return [];
    const content = isObj(e.message) && Array.isArray(e.message.content) ? e.message.content : [];
    const out: RunEventData[] = [];
    for (const block of content) {
      if (!isObj(block)) continue;
      if (block.type === "text") {
        const text = (str(block.text) ?? "").trim();
        if (!text) continue;
        this.lastText = text;
        out.push({ kind: "text", text: clip(redactSecrets(text), MAX_TEXT_CHARS) });
      } else if (block.type === "tool_use") {
        const toolId = str(block.id) ?? "";
        const name = str(block.name) ?? "tool";
        const input = isObj(block.input) ? block.input : {};
        if (this.touchesSecret(input)) this.secretTools.add(toolId);
        out.push({ kind: "tool", toolId, name, summary: this.summary(name, input) });
      }
    }
    return out;
  }

  private touchesSecret(input: Json): boolean {
    const file = str(input.file_path) ?? str(input.path) ?? str(input.notebook_path);
    if (file && isSecretFile(file)) return true;
    return mentionsSecretFile(`${str(input.command) ?? ""} ${str(input.glob) ?? ""}`);
  }

  /** One short line saying what the tool call does. */
  private summary(name: string, input: Json): string {
    const file = str(input.file_path) ?? str(input.notebook_path);
    let s: string;
    if (file) s = shortPath(file, this.cwd);
    else if (str(input.command)) s = str(input.command) ?? "";
    else if (str(input.pattern)) s = `${str(input.pattern)}${str(input.path) ? ` in ${shortPath(str(input.path) ?? "", this.cwd)}` : ""}`;
    else if (str(input.description)) s = str(input.description) ?? "";
    else if (str(input.url)) s = str(input.url) ?? "";
    else s = name === "TodoWrite" ? "updated its to-do list" : "";
    return clip(redactSecrets(s.replace(/\s+/g, " ").trim()), MAX_SUMMARY_CHARS);
  }

  private toolResults(e: Json): RunEventData[] {
    if (str(e.parent_tool_use_id)) return [];
    const content = isObj(e.message) && Array.isArray(e.message.content) ? e.message.content : [];
    const out: RunEventData[] = [];
    for (const block of content) {
      if (!isObj(block) || block.type !== "tool_result") continue;
      const toolId = str(block.tool_use_id) ?? "";
      const isError = block.is_error === true;
      const text = this.secretTools.has(toolId)
        ? "(hidden: this file can hold secrets)"
        : logged(resultText(block.content).trim(), MAX_RESULT_CHARS);
      out.push({ kind: "tool_result", toolId, text, isError });
    }
    return out;
  }

  private finish(e: Json): RunEventData[] {
    const subtype = str(e.subtype) ?? "unknown";
    const text = resultSaid(e);
    const denials = Array.isArray(e.permission_denials) ? e.permission_denials.map((d) => this.denial(d)) : [];
    const denied = denials.map((d) => d.tool);
    const ok = e.is_error !== true && subtype === "success";
    const u = isObj(e.usage) ? e.usage : {};
    const fresh = (num(u.input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0);
    const usage = tokenUsage({
      input: isObj(e.usage) ? fresh : undefined,
      output: u.output_tokens,
      cached: u.cache_read_input_tokens,
      costUsd: e.total_cost_usd,
    });
    if (ok && text && !this.answers.includes(text)) this.answers.push(text);
    const whole = ok ? this.answers.join("\n\n") : text;
    const before = this.result;
    const deniedWhat = [...new Set([...(before?.deniedWhat ?? []), ...denials.map((d) => d.what)])];
    const refusedFiles = [...new Set([...(before?.refusedFiles ?? []), ...denials.flatMap((d) => d.file ?? [])])];
    this.result = {
      ok,
      subtype,
      text: whole,
      denied: [...(before?.denied ?? []), ...denied],
      ...(deniedWhat.length > 0 ? { deniedWhat } : {}),
      ...(refusedFiles.length > 0 ? { refusedFiles } : {}),
      usage,
      turns: num(e.num_turns),
      durationMs: num(e.duration_ms),
    };
    if (whole) this.lastText = whole;
    return [
      {
        kind: "result",
        ok,
        subtype,
        text: clipReply(redactSecrets(text)),
        turns: num(e.num_turns),
        durationMs: num(e.duration_ms),
        denied,
        ...(refusedFiles.length > 0 ? { refusedFiles } : {}),
        usage,
      },
    ];
  }

  private denial(d: unknown): { tool: string; what: string; file: string | null } {
    const tool = (isObj(d) && str(d.tool_name)) || "a tool";
    const input = isObj(d) && isObj(d.tool_input) ? d.tool_input : {};
    const summary = this.summary(tool, input);
    const file = str(input.file_path) ?? str(input.notebook_path);
    const short = file && /^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(tool) ? shortPath(file, this.cwd).replace(/^\.\//, "") : null;
    const inside = short !== null && !/^(?:[A-Za-z]:|\/|~|\.\.(?:\/|$))/.test(short);
    return { tool, what: summary ? `${tool}${file ? " " : ": "}${summary}` : tool, file: inside ? short : null };
  }
}

/** Lines kept from a "## For the team" block (the prompt asks for 1 to 5). */
const TEAM_MAX_LINES = 10;
const TEAM_MAX_CHARS = 1500;

/** "For the team", alone or with more after a colon, dash or bracket: "For the team (notes)". Not "For the team page". */
const TEAM_WORDS = /^[^\p{L}]*for the team(?: notes?)?\s*(?![\p{L}\p{N}\s])(.*)$/iu;

/** The heading of a "For the team" block: its level, and the note's first words when they are on the same line. */
function teamHeading(line: string, depth: number, title: string): { level: number; first: string } | null {
  const after = (rest: string) => /^\s*(?::|[-\u2013\u2014](?=\s)|\.(?=\s))\s*(.*)$/.exec(rest)?.[1] ?? "";
  if (depth > 0) {
    const m = TEAM_WORDS.exec(title.replace(/[*_`]/g, "").trim());
    return m ? { level: depth, first: after(m[1] ?? "") } : null;
  }
  // Without a #: the words in bold, or with a colon. Any heading ends such a block.
  const bold = /^\s{0,3}(\*\*|__)(.+?)\1\s*:?\s*(.*)$/.exec(line);
  if (bold && TEAM_WORDS.test(bold[2] ?? "")) return { level: 6, first: bold[3] ?? "" };
  const plain = /^\s{0,3}for the team(?: notes?)?\s*:\s*(.*)$/i.exec(line);
  return plain ? { level: 6, first: plain[1] ?? "" } : null;
}

/**
 * Finds the seat's "## For the team" block (A9) and returns its body, or null.
 * The block runs until the next heading of the same or a higher level. Headings
 * inside code fences don't count. If there are several, the last one wins.
 */
export function extractForTheTeam(text: string): string | null {
  const lines = text.split(/\r?\n/);
  let fence: string | null = null;
  let found: string[] | null = null;
  let level = 0;
  let current: string[] | null = null;

  for (const line of lines) {
    const fenceMatch = /^\s{0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
    if (fenceMatch?.[1]) {
      const mark = fenceMatch[1][0] ?? "`";
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      current?.push(line);
      continue;
    }
    const heading = fence === null ? /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line) : null;
    const depth = heading?.[1]?.length ?? 0;
    const team = fence === null ? teamHeading(line, depth, heading?.[2] ?? "") : null;
    if (team && (depth > 0 || !current)) {
      if (current) found = current;
      current = team.first ? [team.first] : [];
      level = team.level;
      continue;
    }
    if (depth > 0) {
      if (current && depth <= level) {
        found = current;
        current = null;
        continue;
      }
    }
    current?.push(line);
  }
  if (current) found = current;
  if (!found) return null;

  const body = found
    .join("\n")
    .trim()
    .split("\n")
    .slice(0, TEAM_MAX_LINES)
    .join("\n");
  return body ? clip(redactSecrets(body), TEAM_MAX_CHARS) : null;
}
