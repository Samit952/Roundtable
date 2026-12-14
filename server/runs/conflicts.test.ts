import { describe, expect, it } from "vitest";
import { conflictFeedback, conflictFiles } from "./conflicts.js";

describe("conflict feedback", () => {
  it("spells out the steps and lists the files, so the seat edits the markers out", () => {
    const text = conflictFeedback("main", ["README.md", "src/app.ts"]);
    expect(text).toMatch(/^GitHub says this pull request conflicts with main/);
    expect(text).toMatch(/- README\.md\n- src\/app\.ts\n/);
    expect(text).toMatch(/Delete the three marker lines/);
    expect(text).not.toMatch(/Your last try/);
    expect(conflictFeedback("main", ["a.ts"], { lastTryLeft: ["a.ts"] })).toMatch(/Your last try finished with the markers still in a\.ts/);
  });

  it("reads the files back from the feedback, also after your own words", () => {
    expect(conflictFiles(conflictFeedback("main", ["README.md", "src/app.ts"]))).toEqual(["README.md", "src/app.ts"]);
    expect(conflictFiles(`Fix the merge conflict.\n\n${conflictFeedback("dev", ["x.css"])}`)).toEqual(["x.css"]);
    expect(conflictFiles("The check command failed.")).toEqual([]);
    expect(conflictFiles(null)).toEqual([]);
  });
});
