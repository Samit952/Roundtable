// Round text (A8): "round 4, one more than the 3 set" instead of "round 4 of 3" past the limit.
import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { roundAtStart, roundOf, taskMarkdown } from "./task-files.js";

describe("roundOf", () => {
  it("counts rounds within the table's limit", () => {
    expect(roundOf(2, 3)).toBe("round 2 of 3");
    expect(roundOf(3, 3)).toBe("round 3 of 3");
  });

  it("does not say 'round 4 of 3' once feedback goes past the limit", () => {
    expect(roundOf(4, 3)).toBe("round 4, one more than the 3 set for this table");
    expect(roundOf(4, 3)).not.toContain("4 of 3");
  });

  it("has a capitalised form for the start of a sentence", () => {
    expect(roundAtStart(1, 3)).toBe("Round 1 of 3");
    expect(roundAtStart(5, 3)).toBe("Round 5, one more than the 3 set for this table");
  });
});

describe("taskMarkdown", () => {
  const task = { id: 1, title: "Add tests", details: "", acceptance: [] } as unknown as TaskInfo;
  const write = (seat: "codex" | "claude", platform: NodeJS.Platform) => taskMarkdown(task, { seat, branch: "rt/1-add-tests", round: 1, maxRounds: 3, platform });

  it("tells Codex to use npm.cmd on Windows only", () => {
    expect(write("codex", "win32")).toContain("npm.cmd test");
    expect(write("codex", "linux")).not.toContain("npm.cmd");
    expect(write("claude", "win32")).not.toContain("npm.cmd");
  });
});
