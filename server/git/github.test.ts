import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { git, makeRepo } from "../world.kit.js";
import { ciState, followRenamed, publishBranch, summarizeCi, type GhRunner } from "./github.js";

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

  it("only knows how they went when both answers arrived whole", async () => {
    const said = (v: unknown) => ({ code: 0, stdout: typeof v === "string" ? v : JSON.stringify(v), stderr: "", timedOut: false });
    const down = { code: 1, stdout: "", stderr: "gh: Server Error (HTTP 502)", timedOut: false };
    const ask = (runs: (page: number) => ReturnType<typeof said>, status = said({ total_count: 0, statuses: [] })) =>
      ciState((args) => Promise.resolve(args[1]?.includes("/check-runs") ? runs(Number(/[?&]page=(\d+)/.exec(args[1])?.[1] ?? 1)) : status), "me/demo", "abc1234", ".");
    const none = said({ total_count: 0, check_runs: [] });

    expect(await ask(() => none)).toEqual({ state: "none", failing: [] });
    expect(await ask(() => down)).toBeNull();
    expect(await ask(() => none, down)).toBeNull();
    expect(await ask(() => said('{"total_count":1,"check_runs":[{"name":"te'))).toBeNull();

    // The one that failed is on the second page.
    const many = Array.from({ length: 101 }, (_, i) => run(`t${i}`, "completed", i === 100 ? "failure" : "success"));
    expect(await ask((page) => said({ total_count: 101, check_runs: many.slice((page - 1) * 100, page * 100) }))).toEqual({ state: "failed", failing: ["t100"] });
    expect(await ask((page) => (page === 1 ? said({ total_count: 101, check_runs: many.slice(0, 100) }) : down))).toBeNull();
  });
});

describe("pushing a branch whose pull request is open already", () => {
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

  it("pushes the commit that was looked through and nothing else, whatever your git settings add", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "rt-push-"));
    try {
      const { repo, origin } = makeRepo(root);
      git(repo, "checkout", "-q", "-b", "rt/7-demo");
      git(repo, "commit", "-q", "--allow-empty", "-m", "work");
      git(repo, "tag", "-a", "v1", "-m", "mine");
      git(repo, "config", "push.followTags", "true");
      const looked = git(repo, "rev-parse", "HEAD");
      const gh: GhRunner = () => Promise.resolve({ code: 0, stdout: "[]", stderr: "", timedOut: false });
      // Something still writes in the folder between the look and the push.
      const tooLate = () => void git(repo, "commit", "-q", "--allow-empty", "-m", "later");
      const r = await publishBranch({ worktree: repo, branch: "rt/7-demo", baseBranch: "main", githubRepo: "me/demo", title: "Demo", body: "", gh, pushOnly: true, pr: "https://github.com/me/demo/pull/7", tooLate });
      expect(r.outcome).toBe("pushed");
      expect(git(origin, "for-each-ref", "--format=%(refname) %(objectname)").split("\n")).toEqual([expect.stringContaining("refs/heads/main "), `refs/heads/rt/7-demo ${looked}`]);
      expect(git(repo, "rev-parse", "refs/remotes/origin/rt/7-demo")).toBe(looked);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a project that got a new name on GitHub", () => {
  it("gets what is sent to its old address, once", async () => {
    const calls: string[] = [];
    const gh = followRenamed((args) => {
      const at = args.find((a) => a.startsWith("repos/")) ?? "";
      calls.push(at);
      const answer = (code: number, stdout: object, stderr = "") => Promise.resolve({ code, stdout: JSON.stringify(stdout), stderr, timedOut: false });
      if (at === "repos/me/old") return answer(0, { full_name: "me/new" });
      return at.startsWith("repos/me/old") && args.includes("--input") ? answer(1, { message: "Moved Permanently" }, "gh: Moved Permanently (HTTP 307)") : answer(0, { number: 7 });
    });
    expect(JSON.parse((await gh(["api", "-X", "POST", "repos/me/old/pulls", "--input", "PR.json"], ".")).stdout)).toEqual({ number: 7 });
    expect(calls).toEqual(["repos/me/old/pulls", "repos/me/old", "repos/me/new/pulls"]);
    await gh(["api", "repos/me/old/pulls/7"], ".");
    expect(calls).toHaveLength(4);
  });
});
