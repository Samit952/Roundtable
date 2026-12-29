import { describe, expect, it } from "vitest";
import { moveIn } from "./focus.ts";

describe("moving in a list with the keyboard", () => {
  it("goes one on or back, around the ends of a menu", () => {
    expect(moveIn("ArrowDown", 0, 3, true)).toBe(1);
    expect(moveIn("ArrowDown", 2, 3, true)).toBe(0);
    expect(moveIn("ArrowUp", 0, 3, true)).toBe(2);
    expect(moveIn("ArrowRight", 0, 2, true)).toBe(1);
    expect(moveIn("End", 0, 3, true)).toBe(2);
    expect(moveIn("Home", 2, 3, true)).toBe(0);
  });

  it("stops at the ends of the task list", () => {
    expect(moveIn("ArrowDown", 2, 3, false)).toBe(2);
    expect(moveIn("ArrowUp", 0, 3, false)).toBe(0);
  });

  it("starts at an end when nothing has the focus, and leaves other keys alone", () => {
    expect(moveIn("ArrowDown", -1, 3, true)).toBe(0);
    expect(moveIn("ArrowUp", -1, 3, true)).toBe(2);
    expect(moveIn("a", 0, 3, true)).toBeNull();
    expect(moveIn("ArrowDown", -1, 0, true)).toBeNull();
  });
});
