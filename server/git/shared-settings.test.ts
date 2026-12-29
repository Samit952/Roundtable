import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";
import { settingsChanges } from "./shared-settings.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => {
  delete process.env.GIT_CONFIG_GLOBAL;
  w?.close();
  w = null;
});

describe("git settings that every copy of the project shares", () => {
  it("that the AI changed are in the log, with how to undo it", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `sh("config", "user.name", "Claude"); sh("config", "core.hooksPath", "/dev/null"); put("a.txt", "1");`);
    expect(t.state).toBe("review");
    const log = w.log(t.id);
    expect(log).toMatch(/Claude Code changed git settings that your own project folder uses too/);
    expect(log).toContain('user.name is now "Claude" (it was "Test"). Undo: git config user.name "Test"');
    expect(log).toContain('core.hookspath is now "/dev/null" (it wasn\'t set). Undo: git config --unset core.hookspath');
  });

  it("that the check command changed are too, and nothing is said when nothing changed", async () => {
    w = world({ checkCommand: "node check.cjs", files: { "check.cjs": `if (require("fs").existsSync("hooks.txt")) require("child_process").execSync("git config core.hooksPath .husky");` } });
    const a = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    expect(w.log(a.id)).not.toMatch(/changed git settings/);
    const b = await w.run(w.task("Hooks").id, `put("hooks.txt", "1");`);
    expect(w.log(b.id)).toMatch(/The check command changed git settings that your own project folder uses too: core\.hookspath is now "\.husky"/);
  });

  it("are compared by name, without the ones git writes by itself", () => {
    const map = (o: Record<string, string[]>) => new Map(Object.entries(o));
    expect(settingsChanges(map({ "branch.main.remote": ["origin"] }), map({ "branch.x.remote": ["origin"], "hook pre-commit": ["abc"], "user.email": ["a@b.c", "d@e.f"] }))).toEqual([
      "the hook pre-commit is new",
      'user.email is now "a@b.c", "d@e.f" (it wasn\'t set). Undo: git config --unset-all user.email',
    ]);
    expect(settingsChanges(map({ "hook pre-commit": ["abc"], "user.name": ["Me"] }), map({ "hook pre-commit": ["abd"] }))).toEqual(["the hook pre-commit changed", 'user.name is gone (it was "Me"). Undo: git config user.name "Me"']);
  });
});

describe("an AI's own commits", () => {
  it("have a name when git doesn't know yours, so it has no reason to set one", async () => {
    w = world();
    process.env.GIT_CONFIG_GLOBAL = path.join(w.root, "empty");
    writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
    for (const k of ["user.name", "user.email"]) git(w.repo, "config", "--unset", k);
    const t = await w.run(w.task("Work").id, `put("a.txt", "1"); sh("add", "-A"); sh("commit", "-q", "-m", "a");`);
    expect(t.state).toBe("review");
    expect(git(w.origin, "log", "-1", "--format=%an <%ae>", t.branch ?? "")).toBe("Roundtable <roundtable@localhost>");
  });

  it("have your name when git knows it", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1"); sh("add", "-A"); sh("commit", "-q", "-m", "a");`);
    expect(git(w.origin, "log", "-1", "--format=%an <%ae>", t.branch ?? "")).toBe("Test <test@example.com>");
  });
});
