import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { RunEventData } from "../../shared/types.js";
import { readClaudeJson } from "../chair/runner.js";
import { ClaudeStreamParser, LineSplitter, MAX_RESULT_CHARS, extractForTheTeam, failWord } from "./claude-stream.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Recorded from a real `claude -p ... --output-format stream-json --verbose` run
// (Claude Code 2.1.341, Haiku) that added a line to README.md. Paths and the
// long init lists were trimmed; everything else is as Claude Code printed it.
const recorded = readFileSync(path.join(here, "fixtures", "claude-add-line.jsonl"), "utf8");

function parseAll(text: string, chunkSize = text.length): { parser: ClaudeStreamParser; events: RunEventData[] } {
  const parser = new ClaudeStreamParser();
  const events: RunEventData[] = [];
  for (let i = 0; i < text.length; i += chunkSize) events.push(...parser.push(text.slice(i, i + chunkSize)));
  events.push(...parser.end());
  return { parser, events };
}

const line = (o: unknown) => `${JSON.stringify(o)}\n`;

describe("LineSplitter", () => {
  it("joins lines cut across chunks and handles CRLF", () => {
    const s = new LineSplitter();
    expect(s.push('{"a":')).toEqual([]);
    expect(s.push('1}\r\n{"b"')).toEqual(['{"a":1}']);
    expect(s.push(":2}\n\n")).toEqual(['{"b":2}', ""]);
    expect(s.push("tail")).toEqual([]);
    expect(s.end()).toEqual(["tail"]);
    expect(s.end()).toEqual([]);
  });

  it("handles a CRLF that is cut in the middle", () => {
    const s = new LineSplitter();
    expect(s.push("one\r")).toEqual([]);
    expect(s.push("\ntwo\r\n")).toEqual(["one", "two"]);
  });

  it("goes through a long line once, however many pieces it comes in", () => {
    const s = new LineSplitter();
    const piece = "x".repeat(10_000);
    const from = performance.now();
    for (let i = 0; i < 1_500; i++) s.push(piece);
    expect(s.push("\n")[0]).toHaveLength(15_000_000);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  it("keeps only the start of a line past the limit, and reads on after it", () => {
    const s = new LineSplitter(10);
    expect(s.push("0123456")).toEqual([]);
    expect(s.push("789abc")).toEqual([]);
    expect(s.push("def\nnext\n")).toEqual(["0123456", "next"]);
  });
});

describe("ClaudeStreamParser on recorded output", () => {
  const { parser, events } = parseAll(recorded);

  it("finds the session id from the first event", () => {
    expect(parser.sessionId).toBe("3ce7b656-5aaf-4165-8209-0fb2920c763f");
    expect(events[0]).toEqual({ kind: "session", sessionId: "3ce7b656-5aaf-4165-8209-0fb2920c763f", model: "claude-haiku-5-5" });
  });

  it("turns tool calls into short lines with paths relative to the worktree", () => {
    const tools = events.filter((e) => e.kind === "tool");
    expect(tools.map((t) => [t.name, t.summary])).toEqual([
      ["Read", ".roundtable/TASK.md"],
      ["Read", ".roundtable/CONTEXT.md"],
      ["Bash", 'ls -la && echo "---" && tail -c 200 README.md | od -c | tail -n 5'],
      ["Bash", "printf 'Hello from Roundtable.\\n' >> README.md && cat README.md && echo \"---\" && tail -n 1 README.md"],
    ]);
    const results = events.filter((e) => e.kind === "tool_result");
    expect(results).toHaveLength(4);
    expect(results.every((r) => !r.isError && r.text.length <= MAX_RESULT_CHARS)).toBe(true);
    // Every result pairs with a call.
    expect(results.map((r) => r.toolId)).toEqual(tools.map((t) => t.toolId));
  });

  it("keeps the rate-limit event for the usage meters", () => {
    const rl = events.find((e) => e.kind === "rate_limit");
    expect(rl).toBeDefined();
    expect(rl && rl.kind === "rate_limit" && rl.info).toMatchObject({
      rateLimitType: "five_hour",
      unifiedWindows: { five_hour: { utilization: 0.34 }, seven_day: { utilization: 0.24 } },
    });
  });

  it("skips thinking blocks and system chatter", () => {
    expect(events.map((e) => e.kind)).toEqual([
      "session",
      "tool",
      "tool_result",
      "tool",
      "rate_limit",
      "tool_result",
      "tool",
      "tool_result",
      "tool",
      "tool_result",
      "text",
      "result",
    ]);
  });

  it("reads the result and the For the team block", () => {
    expect(parser.result).toEqual({
      ok: true,
      subtype: "success",
      text: expect.stringContaining("## For the team"),
      denied: [],
      usage: { input: null, output: null, cached: null, reasoning: null, costUsd: 0.005959630000000001 },
      turns: 5,
      durationMs: 6067,
    });
    const result = events.at(-1);
    expect(result).toMatchObject({ kind: "result", ok: true, turns: 5, durationMs: 6067, denied: [] });
    expect(extractForTheTeam(parser.result?.text ?? "")).toBe(
      '- README.md: appended the line "Hello from Roundtable." at the end (existing content was `# Demo`).\n' +
        "- No other files touched. The `.roundtable/` directory is still untracked.",
    );
  });

  it("gives the same events however the output is chunked", () => {
    const whole = events;
    for (const size of [1, 7, 64, 1000]) expect(parseAll(recorded, size).events).toEqual(whole);
    expect(parseAll(recorded.replace(/\n/g, "\r\n")).events).toEqual(whole);
  });
});

describe("ClaudeStreamParser edge cases", () => {
  it("keeps non-JSON lines as raw text and ignores unknown event types", () => {
    const { events } = parseAll("Warning: something odd\n" + line({ type: "brand_new_event", x: 1 }) + line({ type: "system", subtype: "hook_started" }));
    expect(events).toEqual([{ kind: "raw", text: "Warning: something odd" }]);
  });

  it("copes with a run that ends without a result line", () => {
    const { parser, events } = parseAll(
      line({ type: "system", subtype: "init", session_id: "s-1", model: "m" }) +
        line({ type: "assistant", message: { content: [{ type: "text", text: "Halfway there" }] } }),
    );
    expect(parser.result).toBeNull();
    expect(parser.lastText).toBe("Halfway there");
    expect(events.map((e) => e.kind)).toEqual(["session", "text"]);
  });

  it("reports errors and tools that weren't allowed", () => {
    const { parser, events } = parseAll(
      line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "PowerShell", input: { command: "Get-ChildItem" } }] } }) +
        line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "Claude requested permissions to use PowerShell, but you haven't granted it yet." }] } }) +
        line({
          type: "result",
          subtype: "error_max_turns",
          is_error: true,
          result: "",
          num_turns: 30,
          permission_denials: [{ tool_name: "PowerShell", tool_use_id: "t1", tool_input: { command: "Get-ChildItem" } }],
        }),
    );
    expect(events[1]).toMatchObject({ kind: "tool_result", isError: true });
    expect(events[2]).toMatchObject({ kind: "result", ok: false, subtype: "error_max_turns", denied: ["PowerShell"] });
    expect(parser.result?.ok).toBe(false);
  });

  it("gives the reasons of a failure that has no text", () => {
    const { parser, events } = parseAll(line({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["The connection was closed.", { message: "Gave up after 3 tries." }] }));
    expect(parser.result?.text).toBe("The connection was closed. Gave up after 3 tries.");
    expect(events[0]).toMatchObject({ kind: "result", ok: false, text: parser.result?.text });
    expect(readClaudeJson(line({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["The connection was closed."] }))).toEqual({
      ok: false,
      error: "Claude Code reported an error (error_during_execution): The connection was closed.",
    });
  });

  it("doesn't call a failure a success", () => {
    const said = line({ type: "result", subtype: "success", is_error: true, result: "Connection error." });
    expect(parseAll(said).parser.result).toMatchObject({ ok: false, text: "Connection error." });
    expect(readClaudeJson(said)).toEqual({ ok: false, error: "Claude Code reported an error: Connection error." });
    expect(failWord("success")).toBe("");
    expect(failWord("error_max_turns")).toBe(" (error_max_turns)");
  });

  it("keeps the answer when something it left running ends later and gets a line of its own", () => {
    const result = (text: string, more: object = {}) => line({ type: "result", subtype: "success", is_error: false, result: text, num_turns: 3, ...more });
    const answer = "Added the page.\n\n## For the team\nThe page is /about.";
    const { parser } = parseAll(result(answer) + result("The dev server has stopped."));
    expect(parser.result).toMatchObject({ ok: true, text: `${answer}\n\nThe dev server has stopped.` });
    expect(extractForTheTeam(parser.lastText ?? "")).toContain("The page is /about.");
    // The last one still says how the run ended, in its own words.
    const failed = parseAll(result(answer) + result("Rate limited", { is_error: true, subtype: "error_during_execution" }));
    expect(failed.parser.result).toMatchObject({ ok: false, text: "Rate limited" });
  });

  it("says what a refused tool was for, and which of its own files it couldn't write", () => {
    const denials = [
      { tool_name: "Write", tool_input: { file_path: "C:\\work\\Demo Site\\.husky\\pre-commit" } },
      { tool_name: "Edit", tool_input: { file_path: "C:\\work\\other\\a.ts" } },
      { tool_name: "Bash", tool_input: { command: "pytest -q" } },
    ];
    const { parser, events } = parseAll(line({ type: "system", subtype: "init", session_id: "s", cwd: "C:\\work\\Demo Site" }) + line({ type: "result", subtype: "success", is_error: false, result: "x", permission_denials: denials }));
    expect(parser.result?.deniedWhat).toEqual(["Write .husky/pre-commit", "Edit C:/work/other/a.ts", "Bash: pytest -q"]);
    expect(events.at(-1)).toMatchObject({ refusedFiles: [".husky/pre-commit"] });
  });

  it("never logs what a secret file holds", () => {
    const { events } = parseAll(
      line({ type: "system", subtype: "init", session_id: "s", cwd: "C:\\work\\Demo Site" }) +
        line({ type: "assistant", message: { content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "C:\\work\\Demo Site\\.env.local" } }] } }) +
        line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "r1", content: "DB_URL=postgres://x" }] } }) +
        line({ type: "assistant", message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "cat .env" } }] } }) +
        line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", content: [{ type: "text", text: "STRIPE=sk_live" }] }] } }) +
        line({ type: "assistant", message: { content: [{ type: "text", text: "The key is API_KEY=abcdef123456 and ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" }] } }),
    );
    expect(events[1]).toEqual({ kind: "tool", toolId: "r1", name: "Read", summary: ".env.local" });
    expect(events[2]).toMatchObject({ text: "(hidden: this file can hold secrets)" });
    expect(events[4]).toMatchObject({ text: "(hidden: this file can hold secrets)" });
    expect(events[5]).toEqual({ kind: "text", text: "The key is API_KEY=[hidden] and [hidden]" });
  });

  it("logs a resumed session's init once", () => {
    const init = line({ type: "system", subtype: "init", session_id: "same" });
    expect(parseAll(init + init).events).toHaveLength(1);
  });

  it("trims long tool output", () => {
    const { events } = parseAll(line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: "y".repeat(5000) }] } }));
    const r = events[0];
    expect(r?.kind === "tool_result" && r.text.length).toBe(MAX_RESULT_CHARS);
  });
});

describe("extractForTheTeam", () => {
  it.each([
    "**For the team**\nX moved.",
    "**For the team** X moved.",
    "**For the team:** X moved.",
    "For the team:\nX moved.",
    "For the team: X moved.",
    "## For the team (notes)\nX moved.",
    "## For the team.\nX moved.",
    "## 5. For the team\nX moved.",
    "### \u{1F4E3} For the team\nX moved.",
    "## For the team: X moved.",
    "```npm test``` passed.\n\n## For the team\nX moved.",
  ])("finds the note under a heading that is close: %j", (text) => {
    expect(extractForTheTeam(`Did it.\n\n${text}\n\n## Next steps\nnot in`)).toBe("X moved.");
  });

  it("doesn't take other words for the heading", () => {
    expect(extractForTheTeam("## For the team page\nAdded a photo.")).toBeNull();
    expect(extractForTheTeam("I made it good for the team: fast.\nFor the team it is easier.")).toBeNull();
    expect(extractForTheTeam("**For the team page** I added a photo.")).toBeNull();
    expect(extractForTheTeam("## For the team\n- A\n**For the team:** B")).toBe("- A\n**For the team:** B");
  });

  it("takes the block at the end", () => {
    expect(extractForTheTeam("Did it.\n\n## For the team\n- Added a footer\n- Uses the new icon\n")).toBe("- Added a footer\n- Uses the new icon");
  });

  it("stops at the next heading of the same level", () => {
    expect(extractForTheTeam("## For the team\nChanged the nav.\n### Detail\nstill in\n## Next steps\nnot in")).toBe("Changed the nav.\n### Detail\nstill in");
  });

  it("returns null when there is no block, or it is empty", () => {
    expect(extractForTheTeam("All done, nothing else.")).toBeNull();
    expect(extractForTheTeam("## For the team\n\n## Other\ntext")).toBeNull();
  });

  it("ignores a heading inside a code fence", () => {
    const text = "Here is the template:\n```md\n## For the team\nexample only\n```\nNo real block.";
    expect(extractForTheTeam(text)).toBeNull();
    expect(extractForTheTeam(`${text}\n\n## For the team\nThe real one.`)).toBe("The real one.");
  });

  it("accepts small variations and keeps the last block", () => {
    expect(extractForTheTeam("Done.\n# **For the team:**\nBold heading, level 1")).toBe("Bold heading, level 1");
    expect(extractForTheTeam("### for the team\nlower case, level 3\n## Bigger heading\nnot in")).toBe("lower case, level 3");
    expect(extractForTheTeam("## For the team\nold\n## For the team\nnew")).toBe("new");
  });

  it("caps the length and hides secrets", () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    expect(extractForTheTeam(`## For the team\n${long}`)?.split("\n")).toHaveLength(10);
    expect(extractForTheTeam("## For the team\nSet TOKEN=abcdefghij in the env")).toBe("Set TOKEN=[hidden] in the env");
  });
});
