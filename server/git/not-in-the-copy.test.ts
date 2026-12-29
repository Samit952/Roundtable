import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";
import { fetchBranch } from "./repo.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("work that is only in your own folder", () => {
  it("is named when a task's copy is made without it", async () => {
    w = world();
    const t = w.task("One");
    await w.run(t.id, `put("a.js", "1");`);
    expect(w.log(t.id)).not.toMatch(/the AI doesn't have/);
    for (const n of [1, 2]) git(w.repo, "commit", "-q", "--allow-empty", "-m", `mine ${n}`);
    writeFileSync(path.join(w.repo, "README.md"), "# Changed\n");
    const u = w.task("Two");
    await w.run(u.id, `put("b.js", "1");`);
    expect(w.log(u.id)).toContain("Your last 2 commits on main aren't pushed, so the AI doesn't have them.");
    expect(w.log(u.id)).toContain("You changed 1 file in your folder and haven't committed that, so the AI doesn't have it.");
    // Once, not at every round.
    await w.run(u.id, `put("c.js", "1");`);
    expect(w.log(u.id).split("aren't pushed")).toHaveLength(2);
  });
});

describe("the same branch fetched by two tasks at once", () => {
  it("is there for both", async () => {
    w = world();
    const lock = path.join(w.repo, ".git", "refs", "remotes", "origin", "main.lock");
    git(w.repo, "commit", "-q", "--allow-empty", "-m", "newer");
    git(w.repo, "push", "-q", w.origin, "HEAD:main");
    writeFileSync(lock, "");
    setTimeout(() => rmSync(lock, { force: true }), 250);
    expect((await fetchBranch(w.repo, "main")).code).toBe(0);
    expect(git(w.repo, "rev-parse", "origin/main")).toBe(git(w.repo, "rev-parse", "main"));
  });
});

describe("a second round when GitHub's list of pull requests isn't up to date", () => {
  it("still finds the task's own pull request", async () => {
    w = world();
    const t = w.task("Page");
    await w.run(t.id, `put("a.js", "1");`);
    for (const answer of [[], "gh: Server Error (HTTP 502)"]) {
      w.github.answer = (call) => (call.includes("state=open") ? answer : undefined);
      expect(await w.run(t.id, `put("b" + Math.random() + ".js", "1");`)).toMatchObject({ state: "review", result: "pr", prUrl: "https://github.com/me/demo/pull/1" });
      expect(w.log(t.id).split("\n").filter((l) => /pull request was open already/.test(l)).at(-1)).toContain("now has the new commits: https://github.com/me/demo/pull/1");
      expect(w.log(t.id)).not.toContain("Couldn't open the pull request");
    }
    expect(w.prs).toHaveLength(1);
  });
});
