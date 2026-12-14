import { describe, expect, it } from "vitest";
import type { SeatUsage } from "../../shared/types.js";
import { usableModels } from "./context.js";

const reading = (models?: string[]): SeatUsage => ({ fiveHour: null, weekly: null, readAt: "", source: "agy usage", ...(models ? { models } : {}) });

describe("the models each account can use", () => {
  it("takes the models agy usage lists, minus any the CLI refused", () => {
    expect(usableModels({ agy: reading(["gemini-4-hydrogen"]) })).toEqual({ agy: ["gemini-4-hydrogen"] });
    expect(usableModels({ agy: reading() }, { agy: new Set(["gemini-4-neon"]) })).toEqual({ agy: ["gemini-4-hydrogen", "gemini-4-carbon"] });
    expect(usableModels({ agy: reading(["gemini-4-hydrogen", "gemini-4-carbon"]) }, { agy: new Set(["gemini-4-carbon"]) })).toEqual({ agy: ["gemini-4-hydrogen"] });
  });

  it("knows nothing (every model stays in) without a list or a refusal, or when nothing would be left", () => {
    expect(usableModels({ agy: reading(), claude: null })).toEqual({});
    expect(usableModels(null)).toEqual({});
    expect(usableModels({ agy: reading(["gemini-4-hydrogen"]) }, { agy: new Set(["gemini-4-hydrogen"]) })).toEqual({});
  });
});
