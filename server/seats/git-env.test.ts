import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareWorktree } from "../git/worktrees.js";
import { seatGitEnv, seatGitSettings } from "./git-env.js";

const root = mkdtempSync(path.join(tmpdir(), "rt seat git "));
const origin = path.join(root, "origin.git");
const repo = path.join(root, "Demo Site");
const home = path.join(root, "home.gitconfig");
let worktree = "";
let env: NodeJS.ProcessEnv = {};

/** git with a clean environment plus `extra`: what a person or a seat would get. */
function git(cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}): { code: number | null; out: string } {
  const base: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_GLOBAL: home };
  delete base.GIT_CONFIG_PARAMETERS;
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...base, ...extra } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const main = () => git(origin, ["rev-parse", "main"]).out.trim();

beforeAll(async () => {
  writeFileSync(home, "[user]\n\tname = Test\n\temail = test@example.com\n[push]\n\tdefault = upstream\n");
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["init", "-q", "-b", "main", repo]);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "init"]);
  git(repo, ["remote", "add", "origin", origin]);
  git(repo, ["push", "-q", "origin", "main"]);
  const wt = await prepareWorktree({ repoPath: repo, baseBranch: "main", dataDir: path.join(root, "data"), tableId: 1, taskId: 1, title: "Work" });
  worktree = wt.path;
  env = await seatGitEnv(worktree);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("a task's branch", () => {
  it("doesn't follow the base branch", () => {
    expect(git(worktree, ["rev-parse", "--abbrev-ref", "@{upstream}"]).code).not.toBe(0);
  });
});

describe("a seat's git", () => {
  it("commits, diffs and fetches as always", () => {
    writeFileSync(path.join(worktree, "a.txt"), "a\n");
    expect(git(worktree, ["add", "-A"], env).code).toBe(0);
    expect(git(worktree, ["commit", "-q", "-m", "work"], env).code).toBe(0);
    expect(git(worktree, ["diff", "--stat", "HEAD~1"], env).out).toContain("a.txt");
    expect(git(worktree, ["fetch", "origin"], env).code).toBe(0);
  });

  it.each([
    [["push", "origin", "HEAD:main"]],
    [["push"]],
    [["push", origin, "HEAD:main"]],
    [["-c", "alias.up=push origin HEAD:main", "up"]],
    [["-C", ".", "push", "origin", "HEAD:refs/heads/other"]],
  ])("doesn't push: %j", (args) => {
    const before = git(origin, ["for-each-ref"]).out;
    const r = git(worktree, args, env);
    expect(r.code).not.toBe(0);
    expect(git(origin, ["for-each-ref"]).out).toBe(before);
  });

  it("doesn't push to a push address of its own, or past a rule in your own git settings", async () => {
    const bare = path.join(root, "second.git");
    git(root, ["init", "-q", "--bare", "-b", "main", bare]);
    git(repo, ["remote", "add", "two", origin]);
    git(repo, ["remote", "set-url", "--push", "two", bare]);
    git(repo, ["remote", "add", "hub", "https://example.com/me/demo.git"]);
    appendFileSync(home, `[url "${bare}"]\n\tpushInsteadOf = https://example.com/\n`);
    const now = await seatGitEnv(worktree);
    for (const to of ["two", "hub", "https://example.com/me/demo", "git@example.com:me/demo.git"]) {
      expect(git(worktree, ["push", to, "HEAD:main"], now).out).toContain("roundtable-seats-dont-push");
    }
    expect(git(bare, ["for-each-ref"]).out).toBe("");
  });

  it("stays short enough to start a program with, however many remotes there are", () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ url: `https://github.com/person-${i}/a-project-with-a-name.git`, push: false }));
    const settings = seatGitSettings([...many, { url: origin, push: false }]);
    expect(settings.join(" ").length).toBeLessThan(12_000);
    expect(settings.some((s) => s.endsWith(`pushInsteadOf=${origin}`))).toBe(true);
    expect(settings.some((s) => s.endsWith("pushInsteadOf=https://github.com/person-0/a-project-with-a-name.git"))).toBe(true);
  });

  it("can push to a folder made by the project's own tests", () => {
    const bare = path.join(root, "made by a test.git");
    git(root, ["init", "-q", "--bare", "-b", "main", bare]);
    expect(git(worktree, ["push", "-q", bare, "HEAD:main"], env).code).toBe(0);
  });

  it("leaves the shared stash alone", () => {
    writeFileSync(path.join(repo, "mine.txt"), "mine\n");
    expect(git(repo, ["stash", "push", "-u", "-q"]).code).toBe(0);
    for (const args of [["stash"], ["stash", "pop"], ["stash", "apply"], ["-C", ".", "stash", "drop"]]) {
      const r = git(worktree, args, env);
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("shared stash");
    }
    expect(git(repo, ["stash", "list"]).out.trim().split("\n")).toHaveLength(1);
  });

  it("doesn't change what Roundtable itself pushes", () => {
    const before = main();
    expect(git(worktree, ["push", "origin", "HEAD:refs/heads/rt/1-work"]).code).toBe(0);
    expect(main()).toBe(before);
  });
});
