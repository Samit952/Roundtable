import { describe, expect, it } from "vitest";
import { conflictFeedback, conflictFiles } from "./conflicts.js";

describe("conflict feedback", () => {
  it("spells out the steps and lists the files, so the seat edits the markers out", () => {
    const text = conflictFeedback("main", ["README.md", "src/app.ts"]);
    expect(text).toMatch(/^GitHub says this pull request conflicts with main/);
    expect(text).toMatch(/- README\.md\n- src\/app\.ts\n/);
    expect(text).toMatch(/Delete the three marker lines/);
    expect(text).not.toMatch(/Your last try/);
    expect(conflictFeedback("main", ["a.ts"], { left: { markers: ["a.ts"], undecided: ["b.png"] } })).toMatch(/Your last try finished with the markers still in a\.ts, and with no decision about b\.png/);
  });

  it("lists every file, or says how many more there are and how to see them", () => {
    const files = Array.from({ length: 301 }, (_, i) => `f${i}.ts`);
    expect(conflictFeedback("main", files.slice(0, 300))).toMatch(/- f299\.ts\n\nDo this/);
    expect(conflictFeedback("main", files)).toMatch(/- f299\.ts\nAnd 1 more\. This lists every one: git diff --name-only --diff-filter=U/);
    expect(conflictFiles(conflictFeedback("main", files))).toHaveLength(300);
  });

  it("reads the files back from the feedback, also after your own words", () => {
    expect(conflictFiles(conflictFeedback("main", ["README.md", "src/app.ts"]))).toEqual(["README.md", "src/app.ts"]);
    expect(conflictFiles(`Fix the merge conflict.\n\n${conflictFeedback("dev", ["x.css"])}`)).toEqual(["x.css"]);
    expect(conflictFiles("The check command failed.")).toEqual([]);
    expect(conflictFiles(null)).toEqual([]);
  });
});
