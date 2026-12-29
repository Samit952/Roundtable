import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunInfo } from "../../../shared/types.ts";
import { CommitRefused, queuedText } from "./ActionCard.tsx";

describe("CommitRefused", () => {
  it("shows what git said and where the files are", () => {
    const run = { commitError: "lint: README.md needs a title\nhusky - pre-commit script failed", worktreePath: "C:\\data\\worktrees\\1\\task-4" } as RunInfo;
    const html = renderToStaticMarkup(createElement(CommitRefused, { run }));
    expect(html).toContain("lint: README.md needs a title\nhusky - pre-commit script failed");
    expect(html).toContain("C:\\data\\worktrees\\1\\task-4");
    expect(html).toContain("Nothing was checked or pushed.");
  });
});

describe("queuedText", () => {
  it("says when the task it waits for needs you first", () => {
    const tasks = [{ id: 3, state: "failed" as const }, { id: 4, state: "working" as const }];
    expect(queuedText([4], tasks, true, "Claude Code")).toBe("It starts by itself once that one is done and Claude Code is free.");
    expect(queuedText([3, 4], tasks, false, "Claude Code")).toBe("#3 stopped before it was finished. Start that one again, or this task doesn't go on.");
  });

  it("says that a task waiting for files goes on by itself", () => {
    const tasks = [{ id: 4, state: "working" as const }];
    expect(queuedText([4], tasks, false, "Claude Code")).toBe("It can start once that one is done.");
    expect(queuedText([4], tasks, false, "Claude Code", true)).toBe("It set files aside that another task is changing. It goes on by itself once that one is done.");
  });
});
