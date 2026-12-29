import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";
import { currentGithubRepo, inspectFolder, remoteAddress } from "./repo.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("a project whose only remote isn't called origin", () => {
  it("gets its pull request, a second round and its base branch from that remote", async () => {
    w = world();
    git(w.repo, "remote", "rename", "origin", "git.hub");
    const settings = git(w.repo, "config", "--local", "--list");
    // main moves on "GitHub" only.
    git(w.repo, "checkout", "-q", "-b", "next");
    git(w.repo, "commit", "-q", "--allow-empty", "-m", "newer");
    git(w.repo, "push", "-q", "git.hub", "next:main");
    git(w.repo, "checkout", "-q", "main");
    expect((await inspectFolder(w.repo)).kind === "repo" && (await inspectFolder(w.repo))).toMatchObject({ info: { baseBranch: "main", baseFromRemote: true } });

    const t = w.task("Footer");
    expect(await w.run(t.id, `put("a.js", "1");`)).toMatchObject({ state: "review", result: "pr" });
    expect(git(w.folder(t.id), "log", "--format=%s")).toContain("newer");
    const done = await w.run(t.id, `put("b.js", "2");`);
    expect(w.published(done.branch ?? "")).toEqual(expect.arrayContaining(["a.js", "b.js"]));
    // The project's own settings are as they were.
    expect(git(w.repo, "config", "--local", "--list")).toBe(settings);
  });

  it("reads its GitHub address", async () => {
    w = world();
    git(w.repo, "remote", "rename", "origin", "hub");
    git(w.repo, "remote", "set-url", "hub", "https://you@github.com/me/demo.git");
    expect(await currentGithubRepo(w.repo)).toBe("me/demo");
  });

  it("with several of them pushes nothing, and says why", async () => {
    w = world();
    git(w.repo, "remote", "rename", "origin", "one");
    git(w.repo, "remote", "add", "two", w.origin);
    expect(await remoteAddress(w.repo)).toEqual({ url: null, several: true });
    const t = w.task("Footer");
    expect((await w.run(t.id, `put("a.js", "1");`)).result).toBe("local");
    expect(w.log(t.id)).toContain("several remotes and none of them is called origin");
  });
});
