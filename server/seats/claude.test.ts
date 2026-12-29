import { once } from "node:events";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { world } from "../world.kit.js";
import { updateTable } from "../db/tables.js";
import { claudeArgs, spawnClaude } from "./claude.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

it("runs commands with the Bash tool, which the rules are written for", async () => {
  vi.stubEnv("CLAUDE_CODE_USE_POWERSHELL_TOOL", "1");
  const child = spawnClaude({ file: process.execPath, prefixArgs: ["-p", "process.env.CLAUDE_CODE_USE_POWERSHELL_TOOL"] }, [], tmpdir());
  vi.unstubAllEnvs();
  let out = "";
  child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
  await once(child, "close");
  expect(out.trim()).toBe("0");
});

it("may not open .env files, and may open the example made to be shared", () => {
  const args = claudeArgs({});
  const denied = args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--allowedTools"));
  expect(denied).toEqual(expect.arrayContaining(["Read(**/.env)", "Read(**/.env.local)", "Read(**/.env.production)"]));
  expect(denied.filter((r) => /example|\.env\.\*\)|\.env\*/.test(r))).toEqual([]);
});

describe("a project with its own Claude Code setup", () => {
  it("runs with your settings, not the project's", () => {
    const args = claudeArgs({ resumeSessionId: "s1", checkCommand: "npm test" });
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("user");
    // Before the lists, which take everything that follows.
    expect(args.indexOf("--setting-sources")).toBeLessThan(args.indexOf("--disallowedTools"));
  });

  it("loads the project's settings once you turn that on for the table, and says so while it is off", async () => {
    expect(claudeArgs({ projectSettings: true })).not.toContain("--setting-sources");
    w = world({ files: { "CLAUDE.md": "Use tabs.\n", ".mcp.json": "{}\n" } });
    const [t, u] = [w.task("Footer"), w.task("Header")];
    const say = `put("seen.md", task + process.argv.includes("--setting-sources"));`;
    const seen = (id: number) => readFileSync(path.join(w?.folder(id) ?? "", "seen.md"), "utf8");
    await w.run(t.id, say);
    expect(seen(t.id)).toMatch(/true$/);
    expect(w.log(t.id)).toContain("This project has Claude Code settings of its own (.mcp.json).");
    updateTable(w.db, w.tableId, { claudeProject: true });
    await w.run(u.id, say);
    expect(seen(u.id)).toMatch(/false$/);
    expect(seen(u.id)).not.toContain("own instructions");
  });

  it("still has its instructions read, because TASK.md names them", async () => {
    w = world({ files: { "CLAUDE.md": "Use tabs.\n", ".claude/rules/css.md": "No ids.\n", ".claude/settings.json": "{}\n" } });
    const t = w.task("Footer");
    await w.run(t.id, `put("seen.md", task);`);
    const seen = readFileSync(path.join(w.folder(t.id), "seen.md"), "utf8");
    expect(seen).toContain("read the project's own instructions and follow them: `CLAUDE.md`, `.claude/rules/`.");
  });

  it("adds no such line to a project without them", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("seen.md", task);`);
    expect(readFileSync(path.join(w.folder(t.id), "seen.md"), "utf8")).not.toContain("own instructions");
  });
});
