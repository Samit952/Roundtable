// Round text (A8): "round 4, one more than the 3 set" instead of "round 4 of 3" past the limit.
import { describe, expect, it } from "vitest";
import { roundAtStart, roundOf } from "./task-files.js";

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
