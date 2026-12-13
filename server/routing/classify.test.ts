import { describe, expect, it } from "vitest";
import { classifyTask, guessDifficulty, guessKind } from "./classify.js";

describe("guessing a task's kind", () => {
  it.each([
    ["Add unit tests for the date parser", "tests"],
    ["Update the README with setup steps", "docs"],
    ["Write captions for tonight's reel", "media"],
    ["Compare three charting libraries", "research"],
    ["Fix the crash when the list is empty", "bugfix"],
    ["Refactor the settings module", "refactor"],
    ["Turn on the ESLint rule for unused imports", "config"],
    ["Make the header button responsive", "ui"],
    ["Add export to CSV", "feature"],
    ["Wake-word tuning", "other"],
  ])("%s → %s", (text, kind) => {
    expect(guessKind(text)).toBe(kind);
  });
});

describe("guessing difficulty", () => {
  it("calls security, migrations and concurrency hard", () => {
    expect(guessDifficulty("Add authentication to the API", 2, "feature")).toBe("hard");
    expect(guessDifficulty("Write the database migration for users", 1, "feature")).toBe("hard");
  });

  it("calls typos and short docs, config or tests easy", () => {
    expect(guessDifficulty("Fix a typo on the about page", 1, "bugfix")).toBe("easy");
    expect(guessDifficulty("Add a test for parseDate", 1, "tests")).toBe("easy");
  });

  it("calls a long task with many checks hard, and the rest medium", () => {
    expect(guessDifficulty("Add a settings page", 7, "ui")).toBe("hard");
    expect(guessDifficulty("x".repeat(2000), 1, "feature")).toBe("hard");
    expect(guessDifficulty("Add a settings page with a dark-mode switch", 3, "ui")).toBe("medium");
  });

  it("reads title, details and done-when together", () => {
    expect(classifyTask({ title: "Footer", details: "Fix the broken Instagram link", acceptance: ["Opens in a new tab"] })).toEqual({ kind: "bugfix", difficulty: "medium" });
  });
});
