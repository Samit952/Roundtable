import { describe, expect, it } from "vitest";
import type { CheckInfo, PrState, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { buildTaskFlow } from "../components/flow/buildFlow.ts";
import { doneText, finishedText, mergeCommand, prIsOpen, reviewText } from "./finished.ts";

const table = { baseBranch: "main", githubRepo: null } as TableInfo;
const task = (t: Partial<TaskInfo>) => ({ id: 2, title: "T", seat: "claude", state: "review", round: 1, dependsOn: [], planId: null, prUrl: null, branch: "rt/2-footer", result: "local", ...t }) as TaskInfo;
const chair = { pass: true, checker: "chair" } as const;

describe("the Review card of a task without a pull request", () => {
  it("says which branch to merge when the work is on one", () => {
    const local = finishedText(task({}), table, chair);
    expect(local.title).toBe("The Chair passed the work. Now merge its branch.");
    expect(local.text).toContain("The branch rt/2-footer has no pull request. Merge it into main, then mark the task done");
    expect(local).toMatchObject({ command: "git merge rt/2-footer", openPr: null, doneLabel: "It's merged, mark it done" });

    const pushed = finishedText(task({ result: "pushed" }), { ...table, githubRepo: "me/demo" }, { pass: true, checker: "me" });
    expect(pushed.title).toBe("You approved the work. Now merge its branch.");
    expect(pushed.openPr).toBe("https://github.com/me/demo/compare/main...rt%2F2-footer?expand=1");
    expect(finishedText(task({ result: "pushed" }), table, undefined)).toMatchObject({ title: "The work is ready. Now merge its branch.", openPr: null });
  });

  it("speaks of an answer only when no files changed", () => {
    const answer = finishedText(task({ result: "nothing" }), table, chair);
    expect(answer.title).toBe("The Chair passed the answer");
    expect(answer.text).toMatch(/^It changed no files/);
    expect(answer.command).toBeNull();
    expect(finishedText(task({ result: "nothing" }), table, { pass: false, checker: "chair" }).title).toBe("The answer is ready");
  });

  it("gives no command for a branch name a shell would read differently", () => {
    expect(mergeCommand("rt/1-a;echo")).toBeNull();
    expect(mergeCommand("--abort")).toBeNull();
  });
});

describe("the Review card of a task with a pull request", () => {
  const pr = { prUrl: "https://github.com/me/demo/pull/5", prState: null };
  const on = { autoMerge: true, baseBranch: "main" };

  it("says who let the work through, from its last check", () => {
    expect(reviewText(pr, on, { pass: true, checker: "chair", round: 2 })).toEqual({ ready: true, title: "Passed in round 2. PR #5 is ready to merge.", text: expect.stringMatching(/^Auto-merge is on/) as string });
    expect(reviewText(pr, on, { pass: true, checker: "me", round: 1 }).title).toBe("You approved round 1. PR #5 is ready to merge.");
    expect(reviewText(pr, on, undefined).title).toBe("PR #5 is ready to merge.");
  });

  it("names the branch it really goes into", () => {
    const moved = { ...pr, prBase: "develop" };
    expect(reviewText(moved, on, { pass: true, checker: "chair", round: 1 }).text).toBe("It goes into develop, not main, so merging it is up to you. The task moves to Done once its work is in main.");
    expect(reviewText({ ...moved, prState: "conflicts" }, on, undefined).title).toBe("PR #5 conflicts with develop.");
    expect(reviewText({ ...moved, prState: "merged" }, on, undefined)).toEqual({
      ready: false,
      title: "PR #5 was merged into develop, not main.",
      text: "Tasks that wait for this one start from main. It moves to Done by itself once develop is merged into main, or mark it done now.",
    });
    expect(doneText({ ...moved, prState: "merged" }, "main").title).toBe("Merged. PR #5 is in develop, not main.");
    expect(doneText({ ...pr, prState: "merged" }, "main").title).toBe("Merged. PR #5 is in main.");
  });

  it("says when the Chair couldn't see all of it", () => {
    const text = reviewText(pr, on, { pass: true, checker: "chair", round: 1, unseen: ["src/a.js", "package-lock.json"] });
    expect(text.title).toBe("Passed in round 1, but not all of it was seen. Look at PR #5 before you merge.");
    expect(text.text).toBe("The changes were too long to show the Chair all of src/a.js. Auto-merge leaves this one to you.");
    expect(reviewText(pr, on, { pass: true, checker: "chair", round: 1, unseen: ["package-lock.json"] }).title).toBe("Passed in round 1. PR #5 is ready to merge.");
  });

  it("doesn't call a failed check a pass, and promises no auto-merge for it", () => {
    const text = reviewText(pr, on, { pass: false, checker: "chair", round: 3 });
    expect(text.title).toBe("You approved round 3. PR #5 is ready to merge.");
    expect(text.text).toMatch(/^Auto-merge leaves this one to you, because its last check didn't pass/);
    const check = { id: 1, source: "check", round: 3, pass: false, checker: "chair", problems: ["a"] } as unknown as CheckInfo;
    const { nodes } = buildTaskFlow({ task: task(pr), all: [], maxRounds: 3, checks: [check], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false });
    expect(nodes.find((n) => n.id === "check")?.data).toMatchObject({ subtitle: "Round 3: not a pass, you went on", badge: "Not a pass" });
  });
});

describe("the state of a task's pull request", () => {
  const pr = (prState: PrState | null) => ({ prUrl: "https://github.com/me/demo/pull/5", prState });
  const last = { pass: true, checker: "chair", round: 1 } as const;
  const at = (prState: PrState | null) => reviewText(pr(prState), { autoMerge: true, baseBranch: "main" }, last);

  it("is ready to merge on the card only when nothing is known to be in the way", () => {
    for (const s of ["open", null] as const) expect(at(s)).toMatchObject({ ready: true, title: "Passed in round 1. PR #5 is ready to merge." });
    expect(at("checks_running")).toMatchObject({ ready: true, title: "Passed in round 1. GitHub's checks are running on PR #5." });
    expect(at("closed")).toMatchObject({ ready: false, title: "PR #5 was closed without merging." });
    expect(at("conflicts")).toMatchObject({ ready: false, title: "PR #5 conflicts with main." });
    expect(at("checks_failed")).toMatchObject({ ready: false, title: "GitHub's checks failed on PR #5." });
    expect(at("blocked").ready).toBe(false);
  });

  it("is called merged on a Done task only when GitHub said so", () => {
    expect(doneText(pr("merged"), "main").title).toBe("Merged. PR #5 is in main.");
    expect(doneText(pr("open"), "main")).toEqual({ title: "You marked it done. PR #5 isn't merged.", text: "Its changes aren't in main until you merge it on GitHub." });
    expect(doneText(pr("closed"), "main").title).toBe("Done. PR #5 was closed without merging.");
    expect(doneText(pr(null), "main").title).toBe("Done");
  });

  it("shows on the map", () => {
    const step = (t: Partial<TaskInfo>) => buildTaskFlow({ task: task({ result: "pr", ...t }), all: [], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false }).nodes.find((n) => n.id === "pr")?.data;
    expect(step(pr("closed"))).toMatchObject({ subtitle: "Closed on GitHub without merging", badge: "Closed" });
    expect(step(pr("conflicts"))).toMatchObject({ badge: "Conflicts" });
    expect(step(pr("open"))).toMatchObject({ badge: "Open" });
  });
});

describe("the task's map without a pull request", () => {
  const steps = (t: Partial<TaskInfo>) => {
    const { nodes } = buildTaskFlow({ task: task(t), all: [], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false });
    const at = (id: string) => nodes.find((n) => n.id === id)?.data;
    return { pr: at("pr"), merge: at("merge") };
  };

  it("shows the branch and that you merge it", () => {
    expect(steps({})).toMatchObject({ pr: { title: "Branch", subtitle: "rt/2-footer" }, merge: { title: "Merged by you", subtitle: "Merge the branch, then mark it done" } });
    expect(steps({ state: "done" })).toMatchObject({ pr: { title: "Branch", status: "done" }, merge: { status: "done" } });
  });

  it("says 'no code changed' only when that is so", () => {
    expect(steps({ result: "nothing" })).toMatchObject({ pr: { title: "Result", subtitle: "Saved as a note, no code changed" }, merge: { title: "Done" } });
    expect(steps({ result: "pr", prUrl: "https://github.com/me/demo/pull/5" })).toMatchObject({ pr: { title: "Pull request #5" }, merge: { title: "Merged on GitHub" } });
  });
});

describe("prIsOpen", () => {
  it("counts a pull request while its task is in another round, and no finished one", () => {
    const prUrl = "https://github.com/me/x/pull/5";
    expect(prIsOpen(task({ prUrl, prState: "open", state: "working" }))).toBe(true);
    expect(prIsOpen(task({ prUrl, prState: null }))).toBe(true);
    expect(prIsOpen(task({ prUrl, prState: "merged" }))).toBe(false);
    expect(prIsOpen(task({ prUrl, prState: "closed" }))).toBe(false);
    expect(prIsOpen(task({ prUrl, prState: null, state: "done" }))).toBe(false);
    expect(prIsOpen(task({}))).toBe(false);
  });
});
