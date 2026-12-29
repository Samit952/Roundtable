import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../../shared/types.ts";
import { buildTaskFlow } from "./flow/buildFlow.ts";
import { subline } from "./TaskList.tsx";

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
