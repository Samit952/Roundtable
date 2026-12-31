import { describe, expect, it } from "vitest";
import { parseChat, quickDraft, titleFrom } from "./chat.js";

describe("one-line tasks", () => {
  it("keeps a short request as the title", () => {
    expect(titleFrom(`${"a".repeat(198)}\u{1F680}`)).toBe(`A${"a".repeat(197)}…`);
    expect(titleFrom("  Add an Instagram link  ")).toBe("Add an Instagram link");
  });

  it("cuts a long request to the first eight words", () => {
    expect(titleFrom("Add an Instagram link to the footer of every page, please")).toBe("Add an Instagram link to the footer of…");
    expect(titleFrom("one two three four five six seven eight,\nnine")).toBe("One two three four five six seven eight…");
  });

  it("keeps the full text as details only when the title shortened it", () => {
    expect(quickDraft("fix the footer", null)).toMatchObject({ title: "Fix the footer", details: "" });
    expect(quickDraft("Fix the footer", null)).toMatchObject({ title: "Fix the footer", details: "", chairFills: true, seat: null });
    const long = quickDraft("Write three caption ideas for tonight's reel about the new footer", "agy");
    expect(long.details).toBe("Write three caption ideas for tonight's reel about the new footer");
    expect(long.seat).toBe("agy");
    // "@seat ..." skips the Chair, so the task isn't tagged for it.
    expect(long.chairFills).toBe(false);
  });

  it("hides a key before the title is cut, and keeps what you typed in the details", () => {
    const key = `eyJ${"FaKe0123456789".repeat(20)}.eyJ${"FaKe0123456789".repeat(3)}.${"FaKe0123456789".repeat(3)}`;
    const draft = quickDraft(`use ${key} for the weather call`, "claude");
    expect(draft.title).toBe("Use [hidden] for the weather call");
    expect(draft.details).toContain(key);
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
    expect(parseChat("@bard do it")).toEqual({ ok: false, error: "No seat called @bard. Try @claude, @agy or @codex." });
    // The retired seats' names still reach a seat that does their job.
    expect(parseChat("@gemini find sources")).toMatchObject({ ok: true, seat: "agy" });
    expect(parseChat("@chatgpt fix it")).toMatchObject({ ok: true, seat: "codex" });
  });

  it("takes a comma or a colon after the name", () => {
    for (const line of ["@claude, fix the footer", "@claude: fix the footer", "@claude ,fix the footer", "@Claude. fix the footer", "@claude:\nfix the footer"]) {
      expect(parseChat(line), line).toEqual({ ok: true, seat: "claude", text: "fix the footer" });
    }
    expect(parseChat("@claude,")).toEqual({ ok: false, error: "Say what @claude should do." });
    // Not a name on its own: a package, a file.
    for (const line of ["@types/node needs an update", "@media.css is too wide"]) expect(parseChat(line)).toEqual({ ok: true, seat: null, text: line });
  });

  it("knows only the seats' names", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(parseChat(`@${name} do it`)).toMatchObject({ ok: false, error: expect.stringContaining("No seat called") });
  });

  it("leaves a name from the code as you typed it", () => {
    for (const line of ["useCart loses items", "index.html needs a title", "my_file is unused", "iPhone layout is off", "src/app.ts throws", "getUser() is slow", "npm.cmd fails"]) {
      expect(quickDraft(line, "claude")).toMatchObject({ title: line, details: "" });
    }
    for (const [line, title] of [["fix: the footer", "Fix: the footer"], ["don't cut names", "Don't cut names"], ["re-add the link", "Re-add the link"], ["a useCart test", "A useCart test"]]) expect(titleFrom(line ?? "")).toBe(title);
  });
});
