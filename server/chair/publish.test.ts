// Pushing a finished task's branch and opening its pull request, when something on the way goes wrong.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCheck, listChecks } from "../db/checks.js";
import type { TaskInfo } from "../../shared/types.js";
import { tasksApi } from "../api/tasks.js";
import { createRun, endRun } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { updateTask } from "../db/tasks.js";
import { git, world } from "../world.kit.js";
import { CheckLoop, MAX_CONFLICT_FIXES, conflictFeedback } from "./check.js";

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("a task whose folder was deleted", () => {
  it("gets it back from its branch when you approve", async () => {
    w = world();
    w.answers.splice(0, 1, { pass: false, problems: ["No."], feedback_for_seat: "" });
    const t = w.task("Footer");
    w.db.prepare("UPDATE tables SET max_rounds = 1").run();
    expect((await w.run(t.id, `put("footer.html", "1");`)).state).toBe("needs_you");
    rmSync(w.folder(t.id), { recursive: true, force: true });
    const done = await w.checks.approve(t.id);
    expect(done).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/1" });
    expect(git(w.origin, "show", `${done.branch}:footer.html`)).toBe("1");
    expect(readFileSync(path.join(w.folder(t.id), "footer.html"), "utf8")).toBe("1");
    expect(w.log(t.id)).toMatch(/The task's folder was gone\. Roundtable made it again from rt\/1-footer/);
  });

  it("gets it back too when it is checked again", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": `import fs from "node:fs"; process.exit(fs.existsSync("ok.txt") && fs.existsSync("footer.html") ? 0 : 1);\n` } });
    const t = w.task("Footer");
    expect((await w.run(t.id, `put("footer.html", "1");`)).state).toBe("needs_you");
    writeFileSync(path.join(w.repo, "ok.txt"), "");
    git(w.repo, "add", "-A");
    git(w.repo, "commit", "-q", "-m", "fix the check");
    git(w.repo, "push", "-q", "origin", "main");
    rmSync(w.folder(t.id), { recursive: true, force: true });
    await w.checks.commitAndCheck(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(w.log(t.id)).toMatch(/Brought the latest main into the branch/);
  });

  it("says what is missing when its branch is gone too", async () => {
    w = world({ checkCommand: 'node -e "process.exit(1)"' });
    const t = w.task("Footer");
    const { branch } = await w.run(t.id, `put("footer.html", "1");`);
    const last = listChecks(w.db, t.id)[0]?.id;
    rmSync(w.folder(t.id), { recursive: true, force: true });
    git(w.repo, "worktree", "prune");
    git(w.repo, "branch", "-q", "-D", branch ?? "");
    await w.checks.commitAndCheck(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "needs_you", round: 1 });
    expect(w.asked).toHaveLength(0);
    expect(listChecks(w.db, t.id)[0]).toMatchObject({ id: last, pass: null });
    expect(w.log(t.id).split("\n").at(-1)).toBe(`The check can't run. The task's folder is gone, and so is its branch ${branch} in your project.`);
  });

  it("waits in Needs you when git can't read the folder", async () => {
    w = world();
    w.answers.splice(0, 1, { pass: false, problems: ["No."], feedback_for_seat: "" });
    const t = w.task("Footer");
    w.db.prepare("UPDATE tables SET max_rounds = 1").run();
    await w.run(t.id, `put("footer.html", "1");`);
    // Made anew: on Windows the one git made is hidden, and Node can't write over a hidden file.
    rmSync(path.join(w.folder(t.id), ".git"));
    writeFileSync(path.join(w.folder(t.id), ".git"), "gitdir: nowhere\n");
    await w.checks.approve(t.id).catch(() => undefined);
    expect(w.get(t.id)).toMatchObject({ state: "needs_you", prUrl: null });
    expect(w.log(t.id)).toMatch(/Nothing was pushed: |git can't read the task's folder/);
    expect(w.log(t.id)).not.toMatch(/nothing to merge/);
  });
});

describe("an Approve that is still going", () => {
  it("is known to every page, until it is over", async () => {
    w = world();
    w.answers.splice(0, 1, { pass: false, problems: ["No."], feedback_for_seat: "" });
    const x = w;
    const t = x.task("Footer");
    x.db.prepare("UPDATE tables SET max_rounds = 1").run();
    await x.run(t.id, `put("footer.html", "1");`);
    const api = tasksApi(x.db, x.bus, { isRunning: () => false, start: () => ({ error: "" }), pressed: (id) => x.checks.pressed(id) });
    const listed = async () => ((await (await api.request(`/tasks?tableId=${x.tableId}`)).json()) as { tasks: TaskInfo[] }).tasks[0]?.pressed;
    const told: unknown[] = [];
    x.github.ask = async () => told.push(await listed());
    expect(await listed()).toBeUndefined();
    let events = 0;
    const off = x.bus.subscribe((e) => (e.type === "tasks" ? events++ : 0));
    const going = x.checks.approve(t.id);
    expect(events).toBeGreaterThan(0);
    await going;
    off();
    expect(told.length).toBeGreaterThan(0);
    expect(new Set(told)).toEqual(new Set(["approve"]));
    expect(await listed()).toBeUndefined();
  });
});

describe("a push that is refused", () => {
  const GITHUB = `#!/bin/sh
cat >&2 <<'X'
error: GH013: Repository rule violations found for refs/heads/rt/1-pay.

- GITHUB PUSH PROTECTION
  -----------------------------------------
    - Push cannot contain secrets
      -- Stripe API Key ------------
       locations:
         - commit: 5c71ce3
           path: src/pay.ts:3
X
exit 1
`;
  it.each([
    ["GitHub", (x: NonNullable<typeof w>) => path.join(x.origin, "hooks", "pre-receive"), GITHUB, ["pre-receive hook declined", "GH013", "Push cannot contain secrets", "path: src/pay.ts:3"]],
    ["your own hook", (x: NonNullable<typeof w>) => path.join(x.repo, ".git", "hooks", "pre-push"), "#!/bin/sh\necho 'Tests failed: 2 of 30 (login.test.ts)'\nexit 1\n", ["Tests failed: 2 of 30 (login.test.ts)"]],
  ])("by %s says why, in the log and as the answer to Approve", async (_n, hook, script, wanted) => {
    w = world();
    writeFileSync(hook(w), script, { mode: 0o755 });
    const t = w.task("Pay");
    expect((await w.run(t.id, `put("src/pay.ts", "x");`)).state).toBe("needs_you");
    for (const text of wanted) expect(w.log(t.id)).toContain(text);
    expect(w.log(t.id)).not.toMatch(/failed to push some refs/);
    // Approve tries again, and its answer is the reason.
    await expect(w.checks.approve(t.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining(wanted[0] ?? "") as string });
    expect(w.get(t.id).state).toBe("needs_you");
    rmSync(hook(w));
    expect((await w.checks.approve(t.id)).state).toBe("review");
  });
});

describe("a pull request that couldn't be opened", () => {
  const failOnce = (x: NonNullable<typeof w>, what: RegExp) => {
    let left = 1;
    x.github.fail = (call) => what.test(call) && left-- > 0;
  };

  it("is opened at a later look", async () => {
    w = world();
    failOnce(w, /^POST .*\/pulls$/);
    const t = w.task("Footer");
    expect(await w.run(t.id, `put("footer.html", "1");`)).toMatchObject({ state: "review", prUrl: null, result: "pushed" });
    expect(w.log(t.id)).toMatch(/Couldn't open the pull request: gh: Server Error \(HTTP 502\)\. Roundtable tries again by itself\./);
    await w.checks.tick();
    expect(w.get(t.id)).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/1", prState: "open", result: "pr" });
    expect(w.prs).toHaveLength(1);
    await w.checks.tick();
    expect(w.prs).toHaveLength(1);
  });

  it("is never opened twice: not when GitHub can't say what is there, and one you opened yourself is found", async () => {
    w = world();
    failOnce(w, /state=open/);
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1");`);
    expect(first).toMatchObject({ state: "review", prUrl: null });
    expect(w.prs).toHaveLength(0);
    w.prs.push({ number: 1, title: "Mine", head: first.branch ?? "", base: "main", html_url: "https://github.com/me/demo/pull/1", state: "closed", merged: true });
    await w.checks.tick();
    expect(w.prs).toHaveLength(1);
    expect(w.get(t.id)).toMatchObject({ state: "done", prUrl: "https://github.com/me/demo/pull/1", prState: "merged" });
  });

  it("doesn't leave newer work on a pull request that was merged before", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    const pr = w.prs[0]!;
    // Merged on GitHub, before Roundtable noticed and with one more change on the way.
    w.seat(`put("footer.html", "2");`);
    await w.checks.feedback(t.id, "Make it 2.");
    w.github.ask = () => {
      if (pr.merged) return;
      git(w!.origin, "update-ref", "refs/heads/main", `refs/heads/${pr.head}`);
      Object.assign(pr, { state: "closed", merged: true, sha: git(w!.origin, "rev-parse", pr.head) });
    };
    w.github.fail = (call) => /pulls\/1$|^POST/.test(call);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", prUrl: null });
    delete w.github.fail;
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("review");
    expect(w.prs.map((p) => p.state)).toEqual(["closed", "open"]);
    expect(w.get(t.id).prUrl).toBe("https://github.com/me/demo/pull/2");
  });
});

describe("the pull request's text", () => {
  it("has the check of the round it holds, or says that there is none", async () => {
    w = world({ checkCommand: 'node -e "process.exit(1)"', maxRounds: 1 });
    const t = w.task("Footer");
    expect((await w.run(t.id, `put("footer.html", "1");`)).state).toBe("needs_you");
    // Roundtable was closed while it checked the next round.
    endRun(w.db, createRun(w.db, { taskId: t.id, seat: "claude", round: 2 }).id, { status: "finished" });
    w.db.prepare("UPDATE tasks SET round = 2 WHERE id = ?").run(t.id);
    await w.checks.approve(t.id);
    const body = w.prs[0]?.body ?? "";
    expect(body).toContain('- Check command `node -e "process.exit(1)"`: no result for this work.');
    expect(body).toContain("round 2");
    expect(body).not.toMatch(/failed|No check command/);
  });

  it("ticks what the Chair passed, and names what it found when you approve anyway", async () => {
    w = world({ maxRounds: 1 });
    w.answers.splice(0, 1, { pass: false, problems: ["The link is dead."], feedback_for_seat: "Fix it." }, { pass: true, problems: [], feedback_for_seat: "" });
    const [a, b] = [w.task("Footer"), w.task("Header")];
    w.db.prepare("UPDATE tasks SET acceptance = ?").run(JSON.stringify(["The link works"]));
    await w.run(a.id, `put("footer.html", "1");`);
    await w.checks.approve(a.id);
    expect(w.prs[0]?.body).toContain("- [ ] The link works");
    expect(w.prs[0]?.body).toContain("- The Chair's check found:\n  - The link is dead.\n- Approved by you in Roundtable.");
    await w.run(b.id, `put("header.html", "1");`);
    expect(w.prs[1]?.body).toContain("- [x] The link works");
  });

  it("follows later rounds, and keeps what you wrote on GitHub", async () => {
    w = world();
    const t = w.task("Footer");
    updateTask(w.db, t.id, { details: "As in the last one: <!-- roundtable:start text=1 title=2 -->Old<!-- roundtable:end -->" });
    await w.run(t.id, `put("footer.html", "1");`);
    const pr = w.prs[0]!;
    expect(pr.body).toContain("round 1 of 3");
    const again = async (n: number) => {
      w!.seat(`put("footer.html", "${n}");`);
      await w!.checks.feedback(t.id, "Again.");
      await w!.settle(t.id);
    };
    // GitHub's own editor saves other line ends.
    pr.body = `Look at the colours first.\n\n${pr.body}\n\nSee also the design.`.replace(/\n/g, "\r\n");
    updateTask(w.db, t.id, { title: "New footer" });
    await again(2);
    expect(pr.title).toBe("New footer");
    expect(pr.body).toMatch(/^Look at the colours first\.[\s\S]*round 2 of 3[\s\S]*See also the design\.$/);
    expect(pr.body).not.toContain("round 1 of 3");

    // Your words inside Roundtable's own part, and a title of yours, stay as they are.
    const mine = pr.body.replace("## Done when", "## Done when (I tried it on my phone)");
    Object.assign(pr, { body: mine, title: "My title" });
    updateTask(w.db, t.id, { title: "Newer footer" });
    await again(3);
    expect(pr).toMatchObject({ body: mine, title: "My title" });
    expect(w.log(t.id)).toMatch(/text was changed on GitHub, so Roundtable left it as it is/);

    // One that somebody else wrote is theirs.
    Object.assign(pr, { body: "All mine.", title: "My title" });
    await again(4);
    expect(pr).toMatchObject({ body: "All mine.", title: "My title" });
  });
});

describe("a pull request Roundtable was closed on", () => {
  it("is saved with the task as soon as GitHub has it", async () => {
    w = world();
    const t = w.task("Footer");
    let link: string | null = null;
    w.github.ask = (args) => {
      if (args[1] === "user") link = w!.get(t.id).prUrl;
    };
    await w.run(t.id, `put("footer.html", "1");`);
    expect(link).toBe("https://github.com/me/demo/pull/1");
  });

  it("is found when it was merged and the task has no link to it: the task is Done, with no second one", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    const pr = w.prs[0]!;
    git(w.origin, "update-ref", "refs/heads/main", `refs/heads/${pr.head}`);
    Object.assign(pr, { state: "closed", merged: true, sha: git(w.origin, "rev-parse", pr.head) });
    w.db.prepare("UPDATE tasks SET pr_url = NULL, pr_state = NULL, result = NULL, state = 'needs_you' WHERE id = ?").run(t.id);
    expect(await w.checks.approve(t.id)).toMatchObject({ state: "done", prUrl: pr.html_url, prState: "merged" });
    expect(w.prs).toHaveLength(1);
  });
});

describe("news about a pull request", () => {
  it("comes once, also after a restart, and again when it is closed a second time", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    for (let i = 0; i < MAX_CONFLICT_FIXES; i++) createCheck(w.db, { taskId: t.id, runId: w.get(t.id).runId, round: 1, checker: "chair", pass: false, feedback: conflictFeedback("main", ["footer.html"]) });
    w.db.prepare("UPDATE checks SET told_run_id = 0 WHERE pass = 0").run();
    w.github.mergeable = "dirty";
    const alerts: string[] = [];
    w.bus.subscribe((e) => void (e.type === "waits" && alerts.push(e.text)));
    let loop = w.checks;
    const restart = () => {
      loop = new CheckLoop(w!.db, w!.bus, w!.runs, { dataDir: w!.dataDir, call: w!.call, gh: w!.gh, ciWaitMs: 0 });
      loop.attach(w!.starter);
      return loop.tick();
    };
    await loop.tick();
    await restart();
    await restart();
    expect(alerts).toHaveLength(1);

    const closed = () => w!.log(t.id).split("closed without merging").length - 1;
    const pr = w.prs[0]!;
    pr.state = "closed";
    await loop.tick();
    await restart();
    expect(closed()).toBe(1);
    pr.state = "open";
    await loop.tick();
    pr.state = "closed";
    await loop.tick();
    expect(closed()).toBe(2);
  });
});

describe("when GitHub can't be read", () => {
  it("says so on the page after a few looks, until it can be again", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    const said = () => getTable(w!.db, w!.tableId)?.githubError ?? null;
    w.github.answer = (call) => (/pulls\/1$/.test(call) ? "To get started with GitHub CLI, please run:  gh auth login" : undefined);
    await w.checks.tick();
    await w.checks.tick();
    expect(said()).toBeNull();
    let told = 0;
    w.bus.subscribe((e) => void (e.type === "table" && told++));
    await w.checks.tick();
    await w.checks.tick();
    expect(said()).toBe("The GitHub CLI is signed out. Run gh auth login in a terminal.");
    expect(told).toBe(1);
    delete w.github.answer;
    await w.checks.tick();
    expect(said()).toBeNull();

    // With nothing left to look at, the line goes too.
    w.github.fail = (call) => /pulls\/1$/.test(call);
    for (let i = 0; i < 3; i++) await w.checks.tick();
    expect(said()).toMatch(/HTTP 502/);
    w.db.prepare("DELETE FROM tasks").run();
    await w.checks.tick();
    expect(said()).toBeNull();
  });
});

describe("bringing the base branch into an open pull request", () => {
  /** A pull request that is behind main. */
  const behind = async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    writeFileSync(path.join(w.repo, "news.txt"), "x\n");
    git(w.repo, "add", "-A");
    git(w.repo, "commit", "-q", "-m", "news");
    git(w.repo, "push", "-q", "origin", "main");
    w.github.mergeable = "behind";
    return { w, id: t.id, pr: w.prs[0]! };
  };

  it("opens no other one when you close it meanwhile", async () => {
    const { w, id, pr } = await behind();
    let looks = 0;
    w.github.ask = (args) => {
      if (args[1]?.endsWith("/pulls/1") && ++looks === 2) Object.assign(pr, { state: "closed" });
    };
    const before = git(w.origin, "rev-parse", pr.head);
    await w.checks.tick();
    await w.settle(id);
    expect(git(w.origin, "rev-parse", pr.head)).toBe(before);
    await w.checks.tick();
    expect(w.prs).toHaveLength(1);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "closed" });
  });

  it("only pushes, also when you close it at the last moment", async () => {
    const { w, id, pr } = await behind();
    w.github.ask = (args) => {
      if (args[1]?.includes("state=open")) Object.assign(pr, { state: "closed" });
    };
    await w.checks.tick();
    await w.settle(id);
    expect(git(w.origin, "ls-tree", "--name-only", pr.head)).toContain("news.txt");
    expect(w.prs).toHaveLength(1);
  });

  it("says once that the push was refused, tells you, and stops trying", async () => {
    const { w, id } = await behind();
    writeFileSync(path.join(w.repo, ".git", "hooks", "pre-push"), "#!/bin/sh\necho 'No pushes today.'\nexit 1\n", { mode: 0o755 });
    const told: string[] = [];
    w.bus.subscribe((e) => void (e.type === "waits" && told.push(e.text)));
    await w.checks.tick();
    await w.settle(id);
    const lines = w.log(id).split("\n").length;
    expect(w.log(id)).toMatch(/couldn't push it, so the pull request is as it was\. [\s\S]*No pushes today\./);
    for (let i = 0; i < 3; i++) {
      await w.checks.tick();
      await w.settle(id);
    }
    expect(w.log(id).split("\n")).toHaveLength(lines);
    expect(told).toHaveLength(1);
  });

  it("says once, and tells you, when GitHub still isn't satisfied after it has everything", async () => {
    const { w, id } = await behind();
    const told: string[] = [];
    w.bus.subscribe((e) => void (e.type === "waits" && told.push(e.text)));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (let i = 0; i < 5; i++) {
        await w.checks.tick();
        await w.settle(id);
        vi.setSystemTime(Date.now() + 5 * 60_000);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(w.log(id).match(/GitHub may need a moment to notice/g)).toHaveLength(1);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/GitHub still wants the pull request updated with main first, although it has the latest main/);
    expect(w.log(id)).toMatch(/GitHub said the pull request has to be updated with main first\./);
  });
});

describe("auto-merge in a repo with its own rules", () => {
  const ready = async () => {
    w = world();
    w.db.prepare("UPDATE tables SET auto_merge = 1").run();
    const t = w.task("Footer");
    await w.run(t.id, `put("footer.html", "1");`);
    const told: string[] = [];
    w.bus.subscribe((e) => void (e.type === "waits" && told.push(e.text)));
    return { w, id: t.id, told };
  };

  it.each([
    [{ allow_squash_merge: true, allow_merge_commit: true }, "squash", "squash"],
    [{ allow_squash_merge: false, allow_merge_commit: true, allow_rebase_merge: true }, "merge", "merge commit"],
    [{ allow_squash_merge: false, allow_merge_commit: false, allow_rebase_merge: true }, "rebase", "rebase"],
  ])("merges the way it allows (%o)", async (repo, method, words) => {
    const { w, id } = await ready();
    const asked: string[] = [];
    w.github.answer = (call, args) => (call === "GET repos/me/demo" ? repo : call.endsWith("/merge") ? (asked.push(args.find((a) => a.startsWith("merge_method=")) ?? ""), { merged: true }) : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    await w.checks.tick();
    expect(asked).toEqual([`merge_method=${method}`]);
    expect(w.get(id).state).toBe("done");
    expect(w.log(id)).toContain(`Merged the pull request (${words}).`);
  });

  it("names your own commits in the task's folder that it didn't merge", async () => {
    const { w, id } = await ready();
    writeFileSync(path.join(w.folder(id), "yours.html"), "1");
    git(w.folder(id), "add", "-A");
    git(w.folder(id), "commit", "-q", "-m", "yours");
    w.github.answer = (call) => (call.endsWith("/merge") ? { merged: true } : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    await w.checks.tick();
    expect(w.get(id).state).toBe("done");
    expect(w.log(id)).toContain("1 newer commit isn't in the pull request. The branch rt/1-footer in your project keeps it.");
    expect(git(w.repo, "show", "rt/1-footer:yours.html")).toBe("1");
  });

  it("goes on trying while GitHub has a problem of its own", async () => {
    const { w, id, told } = await ready();
    let left = 7;
    w.github.answer = (call) => (call.endsWith("/merge") ? (left-- > 0 ? "gh: Bad Gateway (HTTP 502)" : { merged: true }) : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    for (let i = 0; i < 8; i++) await w.checks.tick();
    expect(w.get(id).state).toBe("done");
    expect(told).toEqual([]);
    expect(w.log(id).match(/Auto-merge failed\..*Roundtable tries again\./g)).toHaveLength(1);
  });

  it("goes on trying while GitHub asks for a break", async () => {
    const { w, id, told } = await ready();
    let left = 7;
    w.github.answer = (call) => (call.endsWith("/merge") ? (left-- > 0 ? "gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)" : { merged: true }) : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    for (let i = 0; i < 8; i++) await w.checks.tick();
    expect(w.get(id).state).toBe("done");
    expect(told).toEqual([]);
  });

  it("leaves a pull request to you while somebody with a say in the project asks for changes", async () => {
    const { w, id, told } = await ready();
    const said = (login: string, state: string, who = "COLLABORATOR") => ({ user: { login }, state, author_association: who });
    let reviews: object[] | string = "gh: Bad Gateway (HTTP 502)";
    let merges = 0;
    w.github.answer = (call) => (call.includes("/reviews") ? reviews : call.endsWith("/merge") ? (merges++, { merged: true }) : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    await w.checks.tick();
    reviews = [said("ann", "APPROVED"), said("bob", "CHANGES_REQUESTED"), said("bob", "COMMENTED")];
    for (let i = 0; i < 2; i++) await w.checks.tick();
    expect(merges).toBe(0);
    expect(told).toEqual([expect.stringContaining("bob asks for changes on GitHub")]);
    expect(w.log(id).match(/bob asks for changes/g)).toHaveLength(1);
    reviews = [said("bob", "CHANGES_REQUESTED"), said("stranger", "CHANGES_REQUESTED", "NONE"), said("bob", "DISMISSED")];
    await w.checks.tick();
    expect(merges).toBe(1);
    expect(w.get(id).state).toBe("done");
  });

  it("asks once when GitHub says no for good, tells you, and stops for that commit", async () => {
    const { w, id, told } = await ready();
    let asked = 0;
    w.github.answer = (call) => (call.endsWith("/merge") ? (asked++, "gh: Merges must go through the merge queue (HTTP 405)") : call.includes("/commits/") ? { check_runs: [], statuses: [] } : undefined);
    for (let i = 0; i < 10; i++) await w.checks.tick();
    expect(asked).toBe(1);
    expect(told).toEqual([expect.stringMatching(/waits for you to merge\. GitHub didn't merge it: gh: Merges must go through the merge queue/)]);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "blocked" });
  });
});
