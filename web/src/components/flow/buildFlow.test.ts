import { describe, expect, it } from "vitest";
import type { CheckInfo, RunInfo, TaskInfo } from "../../../../shared/types.ts";
import { buildTaskFlow, type TaskFlowInput } from "./buildFlow.ts";

const task = { id: 4, title: "T", seat: "claude", state: "todo", round: 1, runId: 7, dependsOn: [], planId: null, prUrl: null, prState: null, branch: null, result: null, whyThisSeat: null, fromIssue: false } as unknown as TaskInfo;
const check = (c: Partial<CheckInfo> = {}) => ({ source: "check", kind: "chair", runId: 7, round: 1, checker: "chair", pass: null, problems: [], unseen: [], error: null, ...c }) as CheckInfo;
const flow = (t: Partial<TaskInfo>, more: Partial<TaskFlowInput> = {}) => {
  const { nodes, edges } = buildTaskFlow({ task: { ...task, ...t }, all: [], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false, ...more });
  return { step: (id: string) => nodes.find((n) => n.id === id)?.data, loop: edges.find((e) => e.id === "loop")?.label };
};

describe("the map of a task", () => {
  it("says that you stopped the check or the run", () => {
    const stopped = flow({ state: "failed" }, { lastRun: { status: "finished", error: null } as RunInfo });
    expect(stopped.step("run")).toMatchObject({ status: "done" });
    expect(stopped.step("check")).toMatchObject({ status: "failed", subtitle: "You stopped the check." });
    expect(flow({ state: "failed" }, { lastRun: { status: "stopped", error: null } as RunInfo }).step("run")).toMatchObject({ status: "failed", subtitle: "You stopped the run." });
    expect(flow({ state: "failed" }, { lastRun: { status: "failed", error: "Out of memory" } as RunInfo }).step("run")?.subtitle).toBe("Out of memory");
  });

  it("speaks to you when you are the Checker", () => {
    expect(flow({}).step("check")?.subtitle).toBe("The Chair reviews the work");
    expect(flow({}, { mine: true }).step("check")?.subtitle).toBe("You check the work");
    expect(flow({}, { mine: true, checkCommand: "npm test" }).step("check")?.subtitle).toBe("Check command, then you look at it");
    expect(flow({}, { mine: true }).step("pr")?.subtitle).toBe("Opened when you approve");
  });

  it("says when the check command is done and the Chair is at work", () => {
    expect(flow({ state: "checking" }, { checkCommand: "npm test" }).step("check")?.subtitle).toBe("Running npm test");
    expect(flow({ state: "checking" }, { checkCommand: "npm test", checks: [check()] }).step("check")?.subtitle).toBe("The Chair is reviewing");
  });

  it("counts no rounds past the table's limit", () => {
    expect(flow({ state: "working", round: 1 }, { maxRounds: 1 }).step("run")?.subtitle).toBe("Round 1 of 1, running");
    expect(flow({ state: "working", round: 2 }, { maxRounds: 1 }).step("run")?.subtitle).toBe("Round 2, running");
    expect(flow({ state: "needs_you", round: 2 }, { maxRounds: 1 }).step("check")?.badge).toBe("Round 2");
  });

  it("draws a feedback round only for feedback that started one", () => {
    const failed = check({ pass: false, feedback: "Fix it" });
    expect(flow({ state: "needs_you", round: 1 }, { checks: [failed] }).loop).toBeUndefined();
    expect(flow({ state: "working", round: 2 }, { checks: [check({ source: "user", pass: false }), failed] }).loop).toBe("feedback, 1 round");
    // It set files aside in round 1 and goes on in round 2.
    expect(flow({ state: "working", round: 2 }, { checks: [check({ kind: "wait", pass: false })] }).loop).toBeUndefined();
  });

  it("says who merges, and what Roundtable merges by itself", () => {
    expect(flow({}).step("merge")?.subtitle).toBe("You merge it on GitHub");
    expect(flow({}, { autoMerge: true }).step("merge")?.subtitle).toBe("Auto-merge is on, so Roundtable merges it");
    const review = { state: "review", prUrl: "https://github.com/me/x/pull/5", prState: "open", result: "pr" } as const;
    expect(flow(review, { autoMerge: true, checks: [check({ pass: true })] }).step("merge")).toMatchObject({ status: "active", badge: "Auto-merge" });
    expect(flow(review, { autoMerge: true, checks: [check({ pass: false })] }).step("merge")).toMatchObject({ subtitle: "Auto-merge leaves this one to you", badge: "Your move" });
    expect(flow({ ...review, prState: "closed" }).step("merge")).toMatchObject({ subtitle: "Ask for changes, or mark it done", badge: "Your move" });
    expect(flow({}, { github: false }).step("merge")).toMatchObject({ title: "Merged by you", subtitle: "Merge the branch, then mark it done" });
  });

  it("says where the task came from", () => {
    expect(flow({}).step("chair")?.subtitle).toBe("Made by you, seat picked by you");
    expect(flow({ seat: null }).step("chair")?.subtitle).toBe("Made by you, no seat picked yet");
    expect(flow({ planId: 2, whyThisSeat: "Website code" }).step("chair")?.subtitle).toBe("Planned it and picked the seat");
    expect(flow({ planId: 2 }).step("chair")?.subtitle).toBe("Planned it");
    expect(flow({ fromIssue: true }).step("chair")?.subtitle).toBe("Made from a GitHub issue");
  });

  it("calls a pull request open only while it is", () => {
    const pr = { prUrl: "https://github.com/me/x/pull/5", result: "pr" } as const;
    expect(flow({ ...pr, state: "done" }).step("pr")?.subtitle).toBe("On GitHub");
    expect(flow({ ...pr, state: "done", prState: "merged" }).step("pr")?.subtitle).toBe("Merged on GitHub");
    expect(flow({ ...pr, state: "working", prState: "open" }).step("pr")?.subtitle).toBe("Open on GitHub");
  });
});
