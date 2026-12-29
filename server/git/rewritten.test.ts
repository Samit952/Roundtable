import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());

describe("a seat that rewrites commits which are on GitHub already", () => {
  const rewrite = async (js: string, before: () => void = () => undefined) => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n"); sh("add", "-A"); sh("commit", "-q", "-m", "one");`);
    const old = git(w.origin, "rev-parse", t.branch ?? "");
    before();
    w.seat(js);
    await w.checks.feedback(t.id, "Again.");
    const done = await w.settle(t.id);
    return { done, old, show: (f: string) => git(w.origin, "show", `rt/1-work:${f}`), kept: git(w.origin, "rev-list", "rt/1-work").includes(old) };
  };

  it.each([
    ["with an amend", `put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`],
    ["with a rebase", `sh("reset", "-q", "--soft", "origin/main"); put("a.txt", "2\\n"); sh("add", "-A"); sh("commit", "-q", "-m", "one commit");`],
  ])("%s: its version is pushed, on top of what is there", async (_n, js) => {
    const r = await rewrite(js);
    expect(r.done).toMatchObject({ state: "review" });
    expect(r.show("a.txt")).toBe("2");
    expect(r.kept).toBe(true);
  });

  it("does so too in a folder that was made again", async () => {
    const r = await rewrite(`put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`, () => rmSync(w.folder(1), { recursive: true }));
    expect(r.done).toMatchObject({ state: "review" });
    expect(r.show("a.txt")).toBe("2");
    expect(r.kept).toBe(true);
  });

  it.each([
    ["put its own version in", `put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`, "2"],
    ["took it back", `sh("reset", "-q", "--hard", "HEAD~1"); put("b.txt", "2\\n");`, null],
  ])("does so too when you updated the pull request with a rebase meanwhile, and it %s", async (_n, js, a) => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n"); sh("add", "-A"); sh("commit", "-q", "-m", "one");`);
    writeFileSync(path.join(w.repo, "news.txt"), "x");
    git(w.repo, "add", "-A");
    git(w.repo, "commit", "-q", "-m", "news");
    git(w.repo, "push", "-q", "origin", "main");
    const other = path.join(w.root, "other");
    git(w.root, "clone", "-q", "-b", "rt/1-work", w.origin, other);
    git(other, "-c", "user.name=Web", "-c", "user.email=web@example.com", "rebase", "-q", "origin/main");
    // The seat is at work while you press the button.
    w.seat(`${js} delete process.env.GIT_CONFIG_PARAMETERS; spawnSync("git", ["push", "-q", "-f", "origin", "rt/1-work"], { cwd: ${JSON.stringify(other)} });`);
    w.starter.start(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    const files = git(w.origin, "ls-tree", "--name-only", "rt/1-work").split("\n");
    expect(files).toEqual(["README.md", ...(a ? ["a.txt"] : ["b.txt"]), "news.txt"]);
    if (a) expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe(a);
  });

  it("does so too with commits that Roundtable had made into one", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n"); put(".env", "A=1"); sh("add", "-A", "-f"); sh("commit", "-q", "-m", "one"); sh("rm", "-q", "--cached", ".env"); fs.rmSync(".env"); sh("commit", "-q", "-m", "two");`);
    expect(w.log(t.id)).toMatch(/made the unpushed commits into one/);
    w.seat(`put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`);
    await w.checks.feedback(t.id, "Again.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe("2");
  });

  it("keeps what was added on GitHub in the meantime", async () => {
    const flag = `put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`;
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1\\n"); sh("add", "-A"); sh("commit", "-q", "-m", "one");`);
    const other = path.join(w.root, "other");
    git(w.root, "clone", "-q", "-b", "rt/1-work", w.origin, other);
    w.seat(`${flag} fs.writeFileSync(${JSON.stringify(path.join(w.root, "ready"))}, ""); while (!fs.existsSync(${JSON.stringify(path.join(w.root, "go"))})) await new Promise((r) => setTimeout(r, 20));`);
    await w.checks.feedback(t.id, "Again.");
    await vi.waitFor(() => expect(existsSync(path.join(w.root, "ready"))).toBe(true), { timeout: 20_000 });
    writeFileSync(path.join(other, "web.txt"), "x");
    git(other, "add", "-A");
    git(other, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "on the website");
    git(other, "push", "-q");
    writeFileSync(path.join(w.root, "go"), "");
    expect(await w.settle(t.id)).toMatchObject({ state: "review" });
    expect(git(w.origin, "ls-tree", "-r", "--name-only", "rt/1-work").split("\n")).toEqual(["README.md", "a.txt", "web.txt"]);
    expect(git(w.origin, "show", "rt/1-work:a.txt")).toBe("2");
  });

  it("never takes main's newer work back out", async () => {
    // Round 2 has main merged in; the seat drops that merge again.
    const r = await rewrite(`sh("reset", "-q", "--hard", "HEAD~1"); put("a.txt", "2\\n"); sh("commit", "-q", "-a", "--amend", "-m", "better");`, () => {
      writeFileSync(path.join(w.repo, "new.txt"), "from main");
      git(w.repo, "add", "-A");
      git(w.repo, "commit", "-q", "-m", "main moves");
      git(w.repo, "push", "-q", "origin", "main");
      git(w.folder(1), "fetch", "-q", "origin");
      git(w.folder(1), "merge", "-q", "--no-edit", "origin/main");
      git(w.folder(1), "push", "-q", "origin", "HEAD:rt/1-work");
    });
    expect(git(w.origin, "diff", "--diff-filter=D", "--name-only", "main", "rt/1-work")).toBe("");
    if (r.done.state === "review") expect(r.show("a.txt")).toBe("2");
  });
});
