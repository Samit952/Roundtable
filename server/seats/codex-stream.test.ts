import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCodexJson } from "../chair/runner.js";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { CodexStreamParser } from "./codex-stream.js";
import { codexArgs } from "./codex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const recorded = readFileSync(path.join(here, "fixtures", "codex-add-line.jsonl"), "utf8");

describe("codex exec --json parser", () => {
  const parser = new CodexStreamParser();
  // Fed in odd-sized chunks, like a real pipe.
  const events = [...recorded.match(/[\s\S]{1,37}/g)!.flatMap((c) => parser.push(c)), ...parser.end()];

  it("reads the thread id, commands, file changes, the reply and the end", () => {
    expect(parser.sessionId).toBe("0199a213-81c0-7800-8aa1-bbab2a035a53");
    expect(events.map((e) => e.kind)).toEqual(["session", "tool", "tool_result", "tool", "tool_result", "text", "result"]);
    expect(events[1]).toMatchObject({ kind: "tool", name: "Bash", summary: "bash -lc 'cat .roundtable/TASK.md'" });
    expect(events[2]).toMatchObject({ kind: "tool_result", isError: false, text: expect.stringContaining("Add a line") });
    expect(events[3]).toMatchObject({ kind: "tool", name: "Edit", summary: "README.md" });
    expect(parser.result).toEqual({
      ok: true,
      subtype: "success",
      text: expect.stringContaining("## For the team"),
      denied: [],
      usage: { input: 315, output: 122, cached: 24448, reasoning: null, costUsd: null },
      turns: 1,
    });
  });

  it("a failed turn is a failed result, with the error's words", () => {
    const p = new CodexStreamParser();
    const out = p.push('{"type":"error","message":"You\'ve hit your usage limit."}\n{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit."}}\n');
    expect(out.map((e) => e.kind)).toEqual(["error", "result"]);
    expect(p.result).toMatchObject({ ok: false, text: "You've hit your usage limit." });
  });

  it("an error line with nothing after it is a failed result too", () => {
    const p = new CodexStreamParser();
    p.push('{"type":"thread.started","thread_id":"t"}\n{"type":"error","message":"You\'ve hit your usage limit. Try again in 3 hours."}\n');
    expect(p.end()).toEqual([]);
    expect(p.result).toMatchObject({ ok: false, text: "You've hit your usage limit. Try again in 3 hours." });
    expect(readCodexJson('{"type":"error","message":"You\'ve hit your usage limit."}\n')).toMatchObject({ ok: false, error: expect.stringContaining("You've hit your usage limit.") });
  });

  it("doesn't take a lost connection it repairs for the end", () => {
    const p = new CodexStreamParser();
    p.push('{"type":"error","message":"Reconnecting... 1/5 (stream disconnected before completion)"}\n');
    p.end();
    expect(p.result).toBeNull();
  });

  it("closes edits, searches and other finished steps, so none counts as still going", () => {
    const steps = [
      { id: "a", type: "file_change", status: "completed", changes: [{ path: "a.ts", kind: "update" }] },
      { id: "b", type: "web_search", query: "x" },
      { id: "c", type: "mcp_tool_call", server: "docs", tool: "find", status: "failed" },
    ];
    const out = new CodexStreamParser().push(steps.map((item) => `${JSON.stringify({ type: "item.completed", item })}\n`).join(""));
    expect(out.map((e) => [e.kind, "toolId" in e && e.toolId, "isError" in e && e.isError])).toEqual([
      ["tool", "a", false], ["tool_result", "a", false], ["tool", "b", false], ["tool_result", "b", false], ["tool", "c", false], ["tool_result", "c", true],
    ]);
  });

  it("hides the output of a command that read a secret file", () => {
    const p = new CodexStreamParser();
    const out = p.push('{"type":"item.completed","item":{"id":"i1","type":"command_execution","command":"cat .env","aggregated_output":"API_KEY=abcdef123456","exit_code":0,"status":"completed"}}\n');
    expect(out[1]).toMatchObject({ kind: "tool_result", text: expect.stringContaining("hidden") });
    expect(JSON.stringify(out)).not.toContain("abcdef123456");
  });

  it("keeps lines that aren't JSON", () => {
    expect(new CodexStreamParser().push("warning: something\n")).toEqual([{ kind: "raw", text: "warning: something" }]);
  });
});

describe("codex command line", () => {
  it("is fixed flags and the fixed prompt; resume puts the flags before `resume <id>`", () => {
    expect(codexArgs()).toEqual(["exec", "--json", "--sandbox", "workspace-write", FIXED_PROMPT]);
    expect(codexArgs({ resumeSessionId: "t-1" })).toEqual(["exec", "--json", "--sandbox", "workspace-write", "resume", "t-1", FIXED_PROMPT]);
    expect(codexArgs({ skipPermissions: true })).toContain("danger-full-access");
  });
});
