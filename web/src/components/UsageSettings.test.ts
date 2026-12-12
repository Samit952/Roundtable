import { describe, expect, it } from "vitest";
import { parseLevels } from "./UsageSettings.tsx";

describe("alert levels typed in Settings", () => {
  it("reads lists in any spacing, sorted, without repeats", () => {
    expect(parseLevels("75, 90")).toEqual([75, 90]);
    expect(parseLevels("90 75% 75")).toEqual([75, 90]);
    expect(parseLevels("")).toEqual([]);
  });
  it("refuses what isn't a whole % from 1 to 100", () => {
    expect(parseLevels("75, 101")).toBeNull();
    expect(parseLevels("0")).toBeNull();
    expect(parseLevels("7.5")).toBeNull();
    expect(parseLevels("high")).toBeNull();
  });
});
