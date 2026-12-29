import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { buildTaskFlow } from "../components/flow/buildFlow.ts";
import { finishedText, mergeCommand } from "./finished.ts";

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

describe("the task's map without a pull request", () => {
  const steps = (t: Partial<TaskInfo>) => {
    const { nodes } = buildTaskFlow({ task: task(t), all: [], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, vertical: false });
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
