import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunInfo } from "../../../shared/types.ts";
import { CommitRefused } from "./ActionCard.tsx";

describe("CommitRefused", () => {
  it("shows what git said and where the files are", () => {
    const run = { commitError: "lint: README.md needs a title\nhusky - pre-commit script failed", worktreePath: "C:\\data\\worktrees\\1\\task-4" } as RunInfo;
    const html = renderToStaticMarkup(createElement(CommitRefused, { run }));
    expect(html).toContain("lint: README.md needs a title\nhusky - pre-commit script failed");
    expect(html).toContain("C:\\data\\worktrees\\1\\task-4");
    expect(html).toContain("Nothing was checked or pushed.");
  });
});
