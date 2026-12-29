import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { publishBranch, summarizeCi, type GhRunner } from "./github.js";

describe("GitHub's checks on a commit", () => {
  const run = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });

  it("passes only when every check finished well", () => {
    expect(summarizeCi({ check_runs: [run("test", "completed", "success"), run("lint", "completed", "skipped")] }, { statuses: [] })).toEqual({ state: "passed", failing: [] });
    expect(summarizeCi({ check_runs: [run("test", "in_progress")] }, null).state).toBe("pending");
    expect(summarizeCi({ check_runs: [] }, { statuses: [{ context: "vercel", state: "pending" }] }).state).toBe("pending");
  });

  it("a failure wins over pending, and names what failed", () => {
    expect(summarizeCi({ check_runs: [run("test", "completed", "failure"), run("build", "queued")] }, { statuses: [{ context: "vercel", state: "error" }] })).toEqual({
      state: "failed",
      failing: ["test", "vercel"],
    });
  });

  it("no checks at all is 'none'", () => {
    expect(summarizeCi({ check_runs: [] }, { statuses: [] }).state).toBe("none");
    expect(summarizeCi(null, null).state).toBe("none");
  });
});

// Runs real git many times, which can pass 5 s on Windows when the whole suite is running.
describe("pushing a branch whose pull request is open already", { timeout: 30_000 }, () => {
  it("says the pull request is unchanged when GitHub already had every commit, and only says 'new commits' when some were pushed", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "rt-push-"));
    const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const origin = path.join(root, "origin.git");
    const work = path.join(root, "work");
    run(root, "init", "-q", "--bare", "-b", "main", origin);
    run(root, "clone", "-q", origin, work);
    run(work, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "base");
    run(work, "push", "-q", "origin", "HEAD:refs/heads/main");
    run(work, "fetch", "-q", "origin");
    run(work, "checkout", "-q", "-b", "rt/7-demo");
    run(work, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "work");
    const gh: GhRunner = async (args) => {
      const open = args.some((a) => a.includes("pulls?state=open"));
      return { code: 0, stdout: open ? JSON.stringify([{ html_url: "https://github.com/me/demo/pull/7" }]) : "[]", stderr: "", timedOut: false };
    };
    const opts = { worktree: work, branch: "rt/7-demo", baseBranch: "main", githubRepo: "me/demo", title: "Demo", body: "", gh };
    try {
      const first = await publishBranch(opts);
      expect(first.messages).toEqual(["Pushed rt/7-demo.", "The pull request was open already, and now has the new commits: https://github.com/me/demo/pull/7"]);
      const again = await publishBranch(opts);
      expect(again.outcome).toBe("pr");
      expect(again.messages).toEqual([
        "rt/7-demo on GitHub already had these commits, so nothing new was pushed.",
        "The pull request was open already, and is unchanged: https://github.com/me/demo/pull/7",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
