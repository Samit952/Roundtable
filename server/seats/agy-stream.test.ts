import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { RunEventData } from "../../shared/types.js";
import { extractForTheTeam } from "./claude-stream.js";
import { AgyStreamParser } from "./agy-stream.js";
import { agyArgs, agyPermissions, agySettings } from "./agy.js";
import { FIXED_PROMPT } from "../runs/task-files.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Recorded from a real `agy -p ... --output-format stream-json` run (Antigravity
// CLI 1.5.28) that added a line to README.md. The tool list was trimmed and the
// worktree path replaced; everything else is as agy printed it.
const recorded = readFileSync(path.join(here, "fixtures", "agy-add-line.jsonl"), "utf8");

function parseAll(text: string, chunkSize = text.length): { parser: AgyStreamParser; events: RunEventData[] } {
  const parser = new AgyStreamParser();
  const events: RunEventData[] = [];
  for (let i = 0; i < text.length; i += chunkSize) events.push(...parser.push(text.slice(i, i + chunkSize)));
  events.push(...parser.end());
  return { parser, events };
}

const line = (o: unknown) => `${JSON.stringify(o)}\n`;

describe("AgyStreamParser on recorded output", () => {
  const { parser, events } = parseAll(recorded);

  it("finds the conversation id from the first event", () => {
    expect(parser.sessionId).toBe("b488e917-0533-41fc-9924-87dbda66650c");
    expect(events[0]).toEqual({ kind: "session", sessionId: "b488e917-0533-41fc-9924-87dbda66650c", model: null });
  });

  it("logs each tool call once, with paths relative to the worktree, and pairs its result", () => {
    const tools = events.filter((e) => e.kind === "tool");
    expect(tools.map((t) => [t.name, t.summary])).toEqual([
      ["read_file", ".roundtable/TASK.md"],
      ["read_file", "README.md"],
      ["edit_file", "README.md"],
      ["read_file", "README.md"],
    ]);
    const results = events.filter((e) => e.kind === "tool_result");
    expect(results.map((r) => r.toolId)).toEqual(tools.map((t) => t.toolId));
    expect(results[0]).toMatchObject({ text: "1 lines, 102 bytes", isError: false });
  });

  it("joins the streamed reply pieces into one text event", () => {
    const texts = events.filter((e) => e.kind === "text");
    expect(texts).toHaveLength(1);
    expect(texts[0]?.text).toMatch(/^Added `Hello from agy`/);
    expect(texts[0]?.text).toContain("## For the team");
    expect(texts[0]?.text).toMatch(/verified the updated file contents\.$/);
  });

  it("ends with the result and finds the For the team note", () => {
    expect(parser.result).toMatchObject({ ok: true, subtype: "success", denied: [] });
    const last = events.at(-1);
    expect(last).toMatchObject({ kind: "result", ok: true, subtype: "success", turns: 1 });
    expect(extractForTheTeam(parser.result?.text ?? "")).toMatch(/^- Appended `Hello from agy`/);
    expect(events.map((e) => e.kind)).toEqual(["session", "tool", "tool_result", "tool", "tool_result", "tool", "tool_result", "tool", "tool_result", "text", "result"]);
  });

  it("gives the same events however the output is cut into chunks", () => {
    expect(parseAll(recorded, 7).events).toEqual(events);
    expect(parseAll(recorded.replace(/\n/g, "\r\n"), 50).events).toEqual(events);
  });
});

describe("AgyStreamParser edge cases", () => {
  it("reports an ERROR result as not ok, with the error text", () => {
    const { parser, events } = parseAll(line({ event: "result", result: { conversation_id: "c1", status: "ERROR", response: "", error: "unknown model", num_turns: 0 } }));
    expect(parser.result).toMatchObject({ ok: false, subtype: "error", text: "unknown model", denied: [], turns: 0 });
    expect(events).toEqual([{ kind: "result", ok: false, subtype: "error", text: "unknown model", turns: 0, durationMs: null, usage: null, denied: [] }]);
    expect(parser.sessionId).toBe("c1");
  });

  it("lists actions that were soft-denied in headless mode", () => {
    const { parser } = parseAll(
      line({ event: "result", result: { conversation_id: "c1", status: "SUCCESS", response: "", denied_actions: [{ action: "command", display_name: "Bash" }] } }),
    );
    expect(parser.result).toMatchObject({ ok: true, denied: ["Bash"] });
  });

  it("shows a denied or failed tool's error message (the step ends in state ERROR)", () => {
    const { events } = parseAll(
      line({
        event: "step_update",
        step_update: { step_index: 3, state: "ERROR", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "npm test" }, error: { type: "X", message: "exit 1" } } },
      }),
    );
    expect(events).toEqual([{ kind: "tool_result", toolId: "step-3", text: "exit 1", isError: true }]);
  });

  it("hides output of tools that touched a secret file", () => {
    const step = (state: string, extra: object) => ({
      event: "step_update",
      step_update: { step_index: 2, state, step_type: "tool", tool_name: "read_file", tool_info: { name: "read_file", parameters: { Path: "C:\\wt\\.env" }, ...extra } },
    });
    const { events } = parseAll(line(step("ACTIVE", {})) + line(step("DONE", { output: "API_KEY=hunter2hunter2" })));
    expect(JSON.stringify(events)).not.toContain("hunter2");
    expect(events[1]).toMatchObject({ kind: "tool_result", text: "(hidden: this file can hold secrets)" });
  });

  it("keeps lines that aren't JSON as raw text, skips unknown events, and flushes reply text at the end", () => {
    const text = `not json\n${line({ event: "future_thing", x: 1 })}${line({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "partial" } })}`;
    const { events, parser } = parseAll(text);
    expect(events).toEqual([
      { kind: "raw", text: "not json" },
      { kind: "text", text: "partial" },
    ]);
    expect(parser.lastText).toBe("partial");
    expect(parser.result).toBeNull();
  });
});

describe("agy command line and settings", () => {
  it("uses the fixed prompt, stream-json and the run's own settings file, never skipping permissions by default", () => {
    const args = agyArgs();
    expect(args.slice(0, 2)).toEqual(["-p", FIXED_PROMPT]);
    expect(args).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--mode", "accept-edits", "--settings", ".roundtable/agy-settings.json"]));
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(agyArgs({ skipPermissions: true })).toContain("--dangerously-skip-permissions");
    expect(agyArgs({ resumeConversationId: "abc" }).join(" ")).toContain("--conversation abc");
  });

  it("allows an && line as it is set, and each of its commands", () => {
    const rules = agyPermissions("cd web && npm.cmd test && ruff check .").allow.map((r) => new RegExp(`^(?:${r.slice("command(regex:".length, -1)})$`));
    const ok = (cmd: string) => rules.some((r) => r.test(cmd));
    for (const good of ["cd web && npm.cmd test && ruff check .", "cd web&&npm.cmd test&&ruff check .", "ruff check .", "cd web"]) expect(ok(good), good).toBe(true);
    for (const bad of ["ruff check . && del a", "cd web && npm.cmd test && ruff check . && del a", "cd ..", "ruff clean", "ruff check x"]) expect(ok(bad), bad).toBe(false);
  });

  it("allows git, npm and node and the check command, and denies git push", () => {
    const { allow, deny } = agyPermissions("npm.cmd run check");
    expect(allow).toHaveLength(5);
    // A check command with odd characters is left out rather than turned into a rule.
    expect(agyPermissions("npm test && rm -rf /").allow).toHaveLength(4);
    // agy matches the whole command line against a rule, so a rule must not let a chain through.
    const whole = (rule: string) => new RegExp(`^(?:${rule.replace(/^command\(regex:/, "").replace(/\)$/, "")})$`);
    const allowed = allow.map(whole);
    const ok = (cmd: string) => allowed.some((r) => r.test(cmd));
    for (const good of ["git status", "git log --oneline -5", "npm.cmd run check", "npm test", "node x.js", "git"]) expect(ok(good)).toBe(true);
    for (const bad of ["git status; echo x", "git log && del a", "git log | more", "git log $(whoami)", "git log `id`", "git log > out.txt", "node x.js\nrm y", "powershell -c x", "del README.md"]) {
      expect(ok(bad), bad).toBe(false);
    }
    const pushed = deny.filter((r) => r.startsWith("command(regex:")).map(whole);
    const denied = (cmd: string) => pushed.some((r) => r.test(cmd));
    for (const push of ["git push", "git push origin main", "git -C . push", "git -c a=b push --force", 'git -C "a b" push', "git --no-pager push", "git stash", "git stash pop", "git -C . stash"]) expect(denied(push), push).toBe(true);
    for (const fine of ["git status", 'git commit -m "Add push notifications"', 'git commit -m "Show the stash"', "git log --grep push"]) expect(denied(fine), fine).toBe(false);
    expect(JSON.parse(agySettings(null))).toMatchObject({ agentMode: "accept-edits", permissions: { allow: expect.any(Array) } });
  });
});
