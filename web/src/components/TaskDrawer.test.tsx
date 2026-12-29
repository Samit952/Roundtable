import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TaskChanges } from "../../../shared/types.ts";
import { ChangeList } from "./TaskDrawer.tsx";

const files = [{ status: "M", path: "README.md" }, { status: "A", path: "two.txt" }];
const text = (c: Partial<TaskChanges>, running = false) =>
  renderToStaticMarkup(<ChangeList changes={{ files, more: 0, compared: true, branch: "rt/1-footer", ...c }} baseBranch="main" running={running} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the Changes tab", () => {
  it("says what the files are compared with", () => {
    expect(text({})).toContain("2 files on rt/1-footer , against main");
    expect(text({ compared: false })).toContain("2 files on rt/1-footer , over all its runs");
    expect(text({ more: 3 })).toMatch(/5 files .* and 3 more/);
  });

  it("says that a running round counts later", () => {
    expect(text({}, true)).toContain("What the run is changing now is counted when it ends.");
    expect(text({ files: [] })).toContain("No files changed.");
  });
});
