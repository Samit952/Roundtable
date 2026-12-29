import { describe, expect, it } from "vitest";
import type { CheckInfo } from "../../../shared/types.ts";
import { callTitle } from "./calls.ts";

const table = { checker: "chair" as const, maxRounds: 3 };
const task = { round: 1, runId: 7, checker: null };
const check = (c: Partial<CheckInfo> = {}) => ({ source: "check", runId: 7, round: 1, checker: "chair", kind: "chair", pass: null, error: null, commandPassed: null, ...c }) as CheckInfo;

describe("callTitle", () => {
  it("says that the Chair wants your call only when the Chair judged the work", () => {
    expect(callTitle(task, table, [check({ pass: false })])).toBe("Round 1 of 3 is done. The Chair wants your call.");
    expect(callTitle(task, table, [])).toBe("Round 1 wasn't checked. Your call.");
    expect(callTitle({ ...task, round: 2, runId: 8 }, table, [check({ pass: false })])).toBe("Round 2 wasn't checked. Your call.");
    expect(callTitle(task, table, [check({ error: "Roundtable stopped while checking this." })])).toBe("The Chair couldn't check round 1. Your call.");
    expect(callTitle(task, table, undefined)).toBe("Round 1 of 3 is done. Your call.");
  });

  it("says when the work passed, but wasn't finished", () => {
    expect(callTitle(task, table, [check({ pass: true })])).toBe("Round 1 passed, but it isn't finished yet.");
    expect(callTitle(task, { ...table, checker: "me" }, [check({ pass: true, checker: "me" })])).toBe("You approved round 1, but it isn't finished yet.");
  });

  it("asks you to check when you are the Checker", () => {
    expect(callTitle(task, { ...table, checker: "me" }, [check({ checker: "me" })])).toBe("Round 1 is ready for you to check.");
  });
});
