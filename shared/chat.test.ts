import { describe, expect, it } from "vitest";
import { parseChat, quickDraft, titleFrom } from "./chat.js";

describe("one-line tasks", () => {
  it("keeps a short request as the title", () => {
    expect(titleFrom("  Add an Instagram link  ")).toBe("Add an Instagram link");
  });

  it("cuts a long request to the first eight words", () => {
    expect(titleFrom("Add an Instagram link to the footer of every page, please")).toBe("Add an Instagram link to the footer of…");
    expect(titleFrom("one two three four five six seven eight,\nnine")).toBe("One two three four five six seven eight…");
  });

  it("keeps the full text as details only when the title shortened it", () => {
    expect(quickDraft("fix the footer", null)).toMatchObject({ title: "Fix the footer", details: "" });
    expect(quickDraft("Fix the footer", null)).toMatchObject({ title: "Fix the footer", details: "", chairFills: true, seat: null });
    const long = quickDraft("Write three caption ideas for tonight's reel about the new footer", "gemini-app");
    expect(long.details).toBe("Write three caption ideas for tonight's reel about the new footer");
    expect(long.seat).toBe("gemini-app");
    // "@seat ..." skips the Chair, so the task isn't tagged for it.
    expect(long.chairFills).toBe(false);
  });

  it("reads @seat at the start of a chat message", () => {
    expect(parseChat("@claude fix the footer")).toEqual({ ok: true, seat: "claude", text: "fix the footer" });
    expect(parseChat("@AGY make a reel")).toEqual({ ok: true, seat: "agy", text: "make a reel" });
    expect(parseChat("fix the footer")).toEqual({ ok: true, seat: null, text: "fix the footer" });
    expect(parseChat("email me@claude later")).toEqual({ ok: true, seat: null, text: "email me@claude later" });
  });

  it("explains a bad message instead of guessing", () => {
    expect(parseChat("   ").ok).toBe(false);
    expect(parseChat("@claude")).toEqual({ ok: false, error: "Say what @claude should do." });
    expect(parseChat("@codex do it")).toEqual({ ok: false, error: "No seat called @codex. Try @claude, @agy, @gemini or @chatgpt." });
  });
});
