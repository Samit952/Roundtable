import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());
const files = (cwd: string, ref: string) => git(cwd, "ls-tree", "-r", "--name-only", ref).split("\n");
/** Your own folder has another branch open, so a seat can open main in its copy. */
const onDev = () => git(w.repo, "checkout", "-q", "-b", "dev");

describe("a seat that leaves the task's branch", () => {
  it("for a new one: the work is on the task's branch, in a project without GitHub too", async () => {
    w = world({ github: null });
    git(w.repo, "remote", "remove", "origin");
    const t = await w.run(w.task("Contact page").id, `sh("checkout", "-q", "-b", "feature/contact"); put("contact.html", "1"); sh("add", "-A"); sh("commit", "-q", "-m", "contact"); put("more.html", "2");`);
    expect(t).toMatchObject({ state: "review", branch: "rt/1-contact-page" });
    expect(w.log(t.id)).toMatch(/worked on feature\/contact\. That work is on rt\/1-contact-page now/);
    git(w.repo, "merge", "-q", "rt/1-contact-page");
    expect(files(w.repo, "HEAD")).toEqual(["README.md", "contact.html", "more.html"]);
    expect(git(w.folder(t.id), "symbolic-ref", "--short", "HEAD")).toBe("rt/1-contact-page");
  });

  it.each([["leaving its work uncommitted", ""], ["committing there", `sh("add", "-A"); sh("commit", "-q", "-m", "page");`]])("for your main, %s: your commits stay out of the pull request", async (_n, commit) => {
    w = world();
    writeFileSync(path.join(w.repo, "private.txt"), "not pushed yet");
    git(w.repo, "add", "-A");
    git(w.repo, "commit", "-q", "-m", "only here");
    const main = git(w.repo, "rev-parse", "main");
    onDev();
    const t = await w.run(w.task("Work").id, `sh("checkout", "-q", "main"); put("page.html", "1"); ${commit}`);
    expect(t.state).toBe("review");
    expect(files(w.origin, t.branch ?? "")).toEqual(["README.md", "page.html"]);
    if (!commit) expect(git(w.repo, "rev-parse", "main")).toBe(main);
  });

  it("keeps its work when the project's post-checkout hook fails", async () => {
    w = world();
    onDev();
    const t = await w.run(w.task("Work").id, `put("one.txt", "1");`);
    writeFileSync(path.join(w.repo, ".git/hooks/post-checkout"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
    w.seat(`spawnSync("git", ["checkout", "-q", "main"]); put("two.txt", "2");`);
    await w.checks.feedback(t.id, "More.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(files(w.origin, t.branch ?? "")).toEqual(["README.md", "one.txt", "two.txt"]);
  });

  it.each([["", "true"], [", also when your git only takes a fast-forward", "only"]])("keeps what earlier rounds did%s", async (_n, ff) => {
    w = world();
    git(w.repo, "config", "merge.ff", ff);
    onDev();
    const t = await w.run(w.task("Work").id, `put("one.txt", "1");`);
    w.seat(`sh("checkout", "-q", "main"); put("two.txt", "2");`);
    await w.checks.feedback(t.id, "More.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(files(w.origin, t.branch ?? "")).toEqual(["README.md", "one.txt", "two.txt"]);
  });

  it.each([["with no branch at all", `sh("checkout", "-q", "--detach"); put("a.txt", "1"); sh("add", "-A"); sh("commit", "-q", "-m", "a");`], ["by renaming it", `put("a.txt", "1"); sh("branch", "-m", "better-name");`]])("%s", async (_n, js) => {
    w = world();
    const t = await w.run(w.task("Work").id, js);
    expect(t.state).toBe("review");
    expect(files(w.repo, "rt/1-work")).toEqual(["README.md", "a.txt"]);
    expect(files(w.origin, "rt/1-work")).toEqual(["README.md", "a.txt"]);
  });

  it("waits for you when that work doesn't go together with the branch, and goes on once it does", async () => {
    w = world();
    onDev();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n");`);
    w.seat(`sh("checkout", "-q", "main"); put("a.txt", "2\\n");`);
    await w.checks.feedback(t.id, "Change it.");
    expect(await w.settle(t.id)).toMatchObject({ state: "needs_you" });
    expect(w.log(t.id)).toMatch(/was done on main, and it changes the same lines as rt\/1-work \(a\.txt\)\. It is in commit [0-9a-f]{7}/);
    await expect(w.checks.approve(t.id)).rejects.toThrow(/changes the same lines/);
    expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe("1");
    w.seat(`const at = sh("rev-parse", "HEAD"); sh("checkout", "-q", "rt/1-work"); spawnSync("git", ["merge", at]); put("a.txt", "both\\n"); sh("add", "-A"); sh("commit", "-q", "-m", "both");`);
    await w.checks.feedback(t.id, "Bring it in.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe("both");
  });

  it.each([["amended", `put("a.txt", "1"); sh("add", "-A"); sh("commit", "-q", "--amend", "-m", "all in one");`], ["replaced by a new start", `put("a.txt", "1"); sh("add", "-A"); sh("reset", "-q", "--soft", sh("commit-tree", "HEAD^{tree}", "-m", "new")); `]])("still has a pull request when the project's first commit was %s", async (_n, js) => {
    w = world();
    const t = await w.run(w.task("Work").id, js);
    expect(t).toMatchObject({ state: "review", prUrl: expect.stringContaining("/pull/1") as string });
    expect(w.log(t.id)).toMatch(/The seat rewrote the project's first commit/);
    expect(git(w.repo, "merge-base", "main", "rt/1-work")).toBe(git(w.repo, "rev-parse", "main"));
    expect(git(w.repo, "diff", "--name-only", "main", "rt/1-work")).toBe("a.txt");
    // Known as the task's own when the seat rewrites it later.
    w.seat(`put("a.txt", "2"); sh("commit", "-q", "-a", "--amend", "-m", "better");`);
    await w.checks.feedback(t.id, "Again.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe("2");
  });

  it("with a rebase that isn't finished is asked to finish it, and nothing is committed", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n");`);
    writeFileSync(path.join(w.repo, "a.txt"), "main\n");
    git(w.repo, "add", "-A");
    git(w.repo, "commit", "-q", "-m", "main");
    w.db.prepare("UPDATE tasks SET pr_url = NULL WHERE id = ?").run(t.id);
    w.seat(`spawnSync("git", ["rebase", "main"]); put("b.txt", "2");`);
    await w.checks.feedback(t.id, "Tidy up.");
    expect(await w.settle(t.id)).toMatchObject({ state: "needs_you" });
    expect(w.log(t.id)).toMatch(/a rebase isn't finished in the task's folder/);
    expect(existsSync(path.join(w.folder(t.id), "b.txt"))).toBe(true);
  });
});
