import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, makeRepo, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

const INIT = `const own = (dir, commit) => { const g = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, stdio: "ignore" }); g("init", "-q"); if (commit) { g("add", "."); g("commit", "-q", "-m", "x"); } };`;

describe("a folder with its own .git", () => {
  it.each([["with a commit", true], ["without a commit", false]])("goes back to the seat (%s), and its files are in the pull request once the .git is gone", async (_name, commit) => {
    w = world();
    const t = w.task("Scaffold the app");
    const done = await w.run(
      t.id,
      `${INIT}
       if (!fs.existsSync("my app")) { put("my app/index.js", "1"); put("other.js", "2"); own("my app", ${commit}); }
       else { put("told.md", task); fs.rmSync("my app/.git", { recursive: true }); }`,
    );
    expect(done).toMatchObject({ state: "review", round: 2, pushHold: null });
    expect(w.asked).toHaveLength(1);
    expect(git(w.origin, "ls-tree", "-r", "--name-only", done.branch ?? "").split("\n")).toEqual(["README.md", "my app/index.js", "other.js", "told.md"]);
    expect(git(w.origin, "show", `${done.branch}:told.md`)).toMatch(/- my app\n[\s\S]*rmSync\('my app\/\.git'/);
  });

  it("that the seat committed as a link is replaced by its files, or waits in Needs you after the last round", async () => {
    w = world({ maxRounds: 1 });
    const t = w.task("Clone a starter");
    const held = await w.run(t.id, `${INIT} put("app/index.js", "1"); own("app", true); sh("add", "app"); sh("commit", "-m", "app");`);
    expect(held.state).toBe("needs_you");
    expect(w.log(t.id)).toMatch(/app has its own \.git inside/);
    // Approve stops too, and says why.
    const again = await w.checks.approve(t.id);
    expect(again).toMatchObject({ state: "needs_you", pushHold: { items: [{ kind: "missing", file: "app" }] } });
    w.seat(`fs.rmSync("app/.git", { recursive: true });`);
    await w.checks.feedback(t.id, "Put the app in.");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(git(w.origin, "ls-tree", "-r", "--name-only", done.branch ?? "").split("\n")).toEqual(["README.md", "app/index.js"]);
  });

  it("pushed without it on your word keeps the task's folder after the merge", async () => {
    w = world({ maxRounds: 1 });
    const t = w.task("Clone a starter");
    await w.run(t.id, `${INIT} put("a.js", "1"); put("app/index.js", "1"); own("app", true);`);
    const held = await w.checks.approve(t.id);
    expect(await w.checks.approve(t.id, held.pushHold?.key)).toMatchObject({ state: "review" });
    w.prs[0]!.merged = true;
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("done");
    expect(existsSync(path.join(w.folder(t.id), "app", "index.js"))).toBe(true);
    expect(w.log(t.id)).toMatch(/Kept the task's folder/);
  });

  it("a submodule's own changes stop the push", async () => {
    w = world();
    mkdirSync(path.join(w.root, "lib"));
    const lib = makeRepo(path.join(w.root, "lib"));
    git(w.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib.origin, "vendor/lib");
    git(w.repo, "commit", "-q", "-m", "submodule");
    git(w.repo, "push", "-q", "origin", "main");
    const t = w.task("Change the library");
    const js = `sh("-c", "protocol.file.allow=always", "submodule", "update", "--init"); put("a.js", "1");`;
    const held = await w.run(t.id, `${js} put("vendor/lib/new.js", "1");`);
    expect(held).toMatchObject({ state: "needs_you", pushHold: { items: [{ kind: "missing", file: "vendor/lib" }] } });
    // Also when nothing else changed: git has nothing to commit then.
    const only = w.task("Change only the library");
    expect(await w.run(only.id, `sh("-c", "protocol.file.allow=always", "submodule", "update", "--init"); put("vendor/lib/new.js", "1"); put("b.js", "1"); sh("add", "b.js"); sh("commit", "-q", "-m", "b");`)).toMatchObject({ state: "needs_you", pushHold: { items: [{ kind: "missing", file: "vendor/lib" }] } });
    const fine = w.task("Only use it");
    expect(await w.run(fine.id, js)).toMatchObject({ state: "review" });
  });
});
