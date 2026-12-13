// The model and effort flags each CLI gets (A8 "routing"), and that nothing else
// can reach a command line through them.
import { describe, expect, it } from "vitest";
import { agySlug, isModelName } from "../../shared/models.js";
import { FIXED_PROMPT } from "../runs/task-files.js";
import { agyArgs, agyModelFlags } from "./agy.js";
import { chairArgs, claudeArgs, modelFlags } from "./claude.js";
import { chairCodexArgs, codexArgs, codexModelFlags } from "./codex.js";

describe("model names", () => {
  it("takes the CLIs' names and aliases, and nothing that could be read as a flag or a second argument", () => {
    for (const ok of ["haiku", "opus[1m]", "gpt-6.2-sol", "gemini-4-neon", "claude-sonnet-5-5"]) expect(isModelName(ok)).toBe(true);
    for (const bad of ["--dangerously-skip-permissions", "-m", "a b", "opus;calc", "x".repeat(61), "", "sonnet\n--tools"]) expect(isModelName(bad)).toBe(false);
  });
});

describe("Claude Code", () => {
  it("passes --model and --effort after the prompt and any --resume", () => {
    const args = claudeArgs({ resumeSessionId: "s1", model: "sonnet", effort: "high" });
    expect(args.slice(0, 8)).toEqual(["-p", FIXED_PROMPT, "--resume", "s1", "--model", "sonnet", "--effort", "high"]);
    expect(claudeArgs()).not.toContain("--model");
  });

  it("drops a name the CLI wouldn't take", () => {
    expect(modelFlags("--tools", "max")).toEqual(["--effort", "max"]);
    expect(modelFlags(null, null)).toEqual([]);
  });

  it("gives the Chair its model and effort as fixed flags", () => {
    expect(chairArgs("Do it", "haiku", "low")).toEqual(expect.arrayContaining(["--model", "haiku", "--effort", "low"]));
    expect(() => chairArgs("Do it", "--tools")).toThrow();
  });
});

describe("Codex CLI", () => {
  it("passes -m and model_reasoning_effort before resume", () => {
    expect(codexArgs({ resumeSessionId: "t1", model: "gpt-6-luna", effort: "medium" })).toEqual([
      "exec",
      "--json",
      "--sandbox",
      "workspace-write",
      "-m",
      "gpt-6-luna",
      "-c",
      "model_reasoning_effort=medium",
      "resume",
      "t1",
      FIXED_PROMPT,
    ]);
  });

  it("has no max effort, so leaves it to the CLI", () => {
    expect(codexModelFlags("gpt-6.3-astra", "max")).toEqual(["-m", "gpt-6.3-astra"]);
  });

  it("runs the Chair read-only, outside any repo, with the request on stdin", () => {
    expect(chairCodexArgs("gpt-6.1-terra", "low")).toEqual([
      "exec",
      "--json",
      "--sandbox",
      "read-only",
      "--skip-git-repo-check",
      "--ephemeral",
      "-m",
      "gpt-6.1-terra",
      "-c",
      "model_reasoning_effort=low",
      "-",
    ]);
    expect(chairCodexArgs(null, null).at(-1)).toBe("-");
    expect(() => chairCodexArgs("-c", null)).toThrow();
  });
});

describe("Antigravity CLI", () => {
  it("puts the effort into the model slug", () => {
    expect(agySlug("gemini-4-neon", "xhigh")).toBe("gemini-4-neon-xhigh");
    // Carbon has no extra high: its default instead.
    expect(agySlug("gemini-4-carbon", "xhigh")).toBe("gemini-4-carbon-medium");
    expect(agySlug("gemini-4-neon", null)).toBe("gemini-4-neon-high");
    // A name the catalog doesn't know goes as typed.
    expect(agySlug("gemini-5-pro-low", "high")).toBe("gemini-5-pro-low");
  });

  it("passes --model only with a model, since agy has no separate effort flag", () => {
    expect(agyModelFlags("gemini-4-hydrogen", "low")).toEqual(["--model", "gemini-4-hydrogen-low"]);
    expect(agyModelFlags(null, "high")).toEqual([]);
    expect(agyArgs({ model: "gemini-4-neon", effort: "medium" })).toEqual(expect.arrayContaining(["--model", "gemini-4-neon-medium"]));
    expect(agyArgs()).not.toContain("--model");
  });
});
