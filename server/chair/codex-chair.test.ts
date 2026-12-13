// Codex as the Chair (A8): the request goes on stdin, the command line holds only
// fixed flags and a checked model name, and a model Codex refuses falls back to its default.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CHAIR_PROMPT } from "./prompts.js";
import { codexChairCall, readCodexJson, seatChairCall } from "./runner.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "seats", "fixtures");
const root = mkdtempSync(path.join(tmpdir(), "rt codex chair "));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let scenario = 0;
function setup(answer: string) {
  const dir = path.join(root, `s${scenario++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "answer.txt"), answer);
  const find = () => ({ file: process.execPath, prefixArgs: [path.join(fixtures, "fake-codex-chair.mjs"), dir] });
  const log = (n: number) => JSON.parse(readFileSync(path.join(dir, `call-${n}.json`), "utf8")) as { args: string[]; input: string; cwd: string };
  return { dir, find, log };
}

const cwd = path.join(root, "chair");

describe("Codex as the Chair", () => {
  it("sends the request on stdin and reads the last message", async () => {
    const { find, log } = setup('{"summary":"ok","tasks":[]}');
    const answer = await codexChairCall(find)({ input: "Plan: add a footer link", model: "gpt-6.1-terra", effort: "low", cwd, timeoutMs: 10_000 });
    expect(answer).toEqual({ ok: true, text: '{"summary":"ok","tasks":[]}' });
    const call = log(0);
    expect(call.args).toEqual(["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "-m", "gpt-6.1-terra", "-c", "model_reasoning_effort=low", "-"]);
    expect(call.args.join(" ")).not.toContain("footer");
    expect(call.input).toContain(CHAIR_PROMPT);
    expect(call.input).toContain("Plan: add a footer link");
  });

  it("asks once more with Codex's defaults when the model is refused", async () => {
    const { find, log } = setup("checked");
    const answer = await codexChairCall(find)({ input: "Check this", model: "gpt-unknown", effort: "high", cwd, timeoutMs: 10_000 });
    expect(answer).toEqual({ ok: true, text: "checked" });
    expect(log(0).args).toContain("gpt-unknown");
    expect(log(1).args).not.toContain("-m");
  });

  it("goes to Codex only when Codex is the Chair", async () => {
    const codex = setup("from codex");
    const call = seatChairCall({ claude: () => null, codex: codex.find });
    expect(await call({ seat: "codex", input: "x", model: "gpt-6.2-sol", cwd, timeoutMs: 10_000 })).toEqual({ ok: true, text: "from codex" });
    expect(await call({ seat: "claude", input: "x", model: "haiku", cwd, timeoutMs: 10_000 })).toMatchObject({ ok: false, error: expect.stringMatching(/Claude Code isn't installed/) });
  });

  it("reports a failed turn and an empty answer as errors", () => {
    expect(readCodexJson('{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit."}}\n')).toMatchObject({ ok: false, error: expect.stringMatching(/usage limit/) });
    expect(readCodexJson('{"type":"turn.started"}\n{"type":"turn.completed","usage":{}}\n')).toMatchObject({ ok: false });
  });
});
