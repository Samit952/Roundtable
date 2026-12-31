// What stands in the way of a task's own branch and folder, and what doesn't.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, makeRepo, world } from "../world.kit.js";
import { pushRefused } from "./remote-branch.js";
import { GitError, cloneRepo, rtTaken } from "./repo.js";
import { writeRoundtableFile } from "./worktrees.js";

let w: ReturnType<typeof world> | null = null;
let root = "";
afterEach(() => {
  w?.close();
  w = null;
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
  vi.unstubAllEnvs();
});
const temp = () => (root = mkdtempSync(path.join(tmpdir(), "rt start ")));

describe("a project with a branch called rt", () => {
  it("is told how to rename it before anything starts", async () => {
    w = world();
    git(w.repo, "branch", "rt");
    const t = w.task("Work");
    expect((await w.run(t.id, "")).state).toBe("failed");
    expect(w.log(t.id)).toContain("git branch -m rt another-name. Then start again.");
    git(w.repo, "branch", "-m", "rt", "other");
    expect((await w.run(t.id, `put("a.js", "1");`)).state).toBe("review");
  });

  it("is found on GitHub too, and not once it is renamed there", async () => {
    const { repo, origin } = makeRepo(temp());
    git(origin, "branch", "rt", "main");
    expect(await rtTaken(repo)).toBeNull();
    expect(await rtTaken(repo, true)).toContain('a branch called "rt" on GitHub');
    git(repo, "fetch", "-q");
    expect(await rtTaken(repo)).toContain("Rename it there");
    git(origin, "branch", "-m", "rt", "other");
    expect(await rtTaken(repo)).toBeNull();
    expect(git(repo, "for-each-ref", "refs/remotes/origin/rt")).toBe("");
    expect(pushRefused({ code: 1, stdout: "", stderr: "remote: error: cannot lock ref 'refs/heads/rt/1-x': 'refs/heads/rt' exists; cannot create", timedOut: false })).toContain("Rename that branch on GitHub, then press Approve.");
  });
});

describe("a project with its own .roundtable folder", () => {
  it("starts no task, and says what to do", async () => {
    w = world({ files: { ".roundtable/TASK.md": "mine\n" } });
    const t = w.task("Work");
    expect((await w.run(t.id, "")).state).toBe("failed");
    expect(w.log(t.id)).toContain("Take it out of git (git rm -r --cached .roundtable), commit and push that, then start again.");
    expect(existsSync(w.folder(t.id))).toBe(false);
  });

  it("gets nothing written through a link", () => {
    const at = temp();
    mkdirSync(path.join(at, "elsewhere"));
    symlinkSync(path.join(at, "elsewhere"), path.join(at, ".roundtable"), "junction");
    writeRoundtableFile(at, "TASK.md", "x");
    expect(readdirSync(path.join(at, "elsewhere"))).toEqual([]);
    expect(lstatSync(path.join(at, ".roundtable")).isDirectory()).toBe(true);
  });
});

describe("a post-checkout hook that ends with an error", () => {
  it("stops no task when the copy is complete", async () => {
    w = world();
    writeFileSync(path.join(w.repo, ".git", "hooks", "post-checkout"), "#!/bin/sh\necho run npm install first >&2\nexit 1\n");
    chmodSync(path.join(w.repo, ".git", "hooks", "post-checkout"), 0o755);
    const t = w.task("Work");
    expect((await w.run(t.id, `put("a.js", "1");`)).state).toBe("review");
    expect(w.log(t.id)).toContain("The hook said: run npm install first");
    expect(git(w.folder(t.id), "ls-files")).toBe("README.md\na.js");
  });
});

describe("cloning a project", () => {
  const github = (origin: string) => {
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", `url.${origin.replace(/\\/g, "/")}.insteadOf`);
    vi.stubEnv("GIT_CONFIG_VALUE_0", "https://github.com/me/demo.git");
  };

  it("isn't stopped by a try that was cut off, and leaves nothing behind when it fails", async () => {
    const { origin } = makeRepo(temp());
    github(origin);
    mkdirSync(path.join(root, "demo.rt-partial", ".git"), { recursive: true });
    mkdirSync(path.join(root, "demo"));
    const both = await Promise.allSettled([cloneRepo("me/demo", root), cloneRepo("me/demo", root)]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    // With Git for Windows' own setting the file gets Windows line ends.
    expect(readFileSync(path.join(root, "demo", "README.md"), "utf8")).toMatch(/^# Demo\r?\n$/);
    rmSync(path.join(root, "demo"), { recursive: true, force: true });
    github(path.join(root, "nowhere.git"));
    await expect(cloneRepo("me/demo", root)).rejects.toThrow(GitError);
    expect(readdirSync(root).filter((f) => f.startsWith("demo"))).toEqual([]);
  });
});
