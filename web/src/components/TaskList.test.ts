import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../../shared/types.ts";
import { buildTaskFlow } from "./flow/buildFlow.ts";
import { subline, taskGroups } from "./TaskList.tsx";

const task = { id: 2, title: "T", seat: "claude", state: "needs_you", round: 1, dependsOn: [], planId: null, prUrl: null, pushHold: null } as unknown as TaskInfo;

describe("a task whose work git refused to commit", () => {
  const refused = { ...task, uncommitted: true };

  it("says so in the list, not that the Chair wants something", () => {
    expect(subline(refused, [])?.text).toBe("Git refused to commit the work");
    expect(subline(task, [])?.text).toBe("Waiting for your call on round 1");
  });

  it("asks you to check when you are the Checker", () => {
    expect(subline(task, [], null, true)?.text).toBe("Round 1 is ready for you to check");
  });

  it("isn't shown as checked", () => {
    const { nodes } = buildTaskFlow({ task: refused, all: [refused], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false });
    expect(nodes.find((n) => n.id === "check")?.data.subtitle).toBe("Not checked yet");
  });
});

describe("the groups of the list", () => {
  it("put the last finished task on top of Done, and leave the others in order", () => {
    const at = (id: number, state: TaskInfo["state"], updatedAt: string) => ({ id, state, updatedAt }) as TaskInfo;
    const groups = taskGroups([at(1, "done", "2026-12-01"), at(2, "todo", "2026-12-09"), at(3, "done", "2026-12-03"), at(4, "todo", "2026-12-02"), at(5, "done", "2026-12-02")]);
    expect(groups.map((g) => [g.state, g.tasks.map((t) => t.id)])).toEqual([["todo", [2, 4]], ["done", [3, 5, 1]]]);
  });
});
