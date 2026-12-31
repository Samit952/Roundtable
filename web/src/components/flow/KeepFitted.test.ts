import { describe, expect, it } from "vitest";
import { needsFit } from "./KeepFitted.tsx";

const size = (width: number, height = 300) => ({ width, height });

describe("fitting a map to its frame", () => {
  it("fits again when the window gets another width", () => {
    expect(needsFit(size(900), size(500), false)).toBe(true);
    expect(needsFit(size(900), size(900), true)).toBe(false);
  });

  it("skips a hidden map and fits it when it's back", () => {
    expect(needsFit(size(500), size(0, 0), true)).toBe(false);
    expect(needsFit(size(0, 0), size(500), false)).toBe(true);
  });

  it("leaves a map you moved as it is when only the height changes", () => {
    expect(needsFit(size(500, 400), size(500, 300), true)).toBe(true);
    expect(needsFit(size(500, 400), size(500, 300), false)).toBe(false);
  });

  it("does nothing the first time: the map fits itself", () => {
    expect(needsFit(null, size(500), true)).toBe(false);
  });
});
