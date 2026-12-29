// Round text (A8): "round 4, one more than the 3 set" instead of "round 4 of 3" past the limit.
import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { extractWaitingOnFiles, roundAtStart, roundOf, taskMarkdown } from "./task-files.js";

describe("roundOf", () => {
  it("counts rounds within the table's limit", () => {
    expect(roundOf(2, 3)).toBe("round 2 of 3");
    expect(roundOf(3, 3)).toBe("round 3 of 3");
  });

  it("does not say 'round 4 of 3' once feedback goes past the limit", () => {
    expect(roundOf(4, 3)).toBe("round 4, one more than the 3 set for this table");
    expect(roundOf(4, 3)).not.toContain("4 of 3");
  });

  it("has a capitalised form for the start of a sentence", () => {
    expect(roundAtStart(1, 3)).toBe("Round 1 of 3");
    expect(roundAtStart(5, 3)).toBe("Round 5, one more than the 3 set for this table");
  });
});

describe("taskMarkdown", () => {
  const task = { id: 1, title: "Add tests", details: "", acceptance: [] } as unknown as TaskInfo;
  const write = (seat: "codex" | "claude", platform: NodeJS.Platform) => taskMarkdown(task, { seat, branch: "rt/1-add-tests", round: 1, maxRounds: 3, platform });

  it("tells Codex to use npm.cmd on Windows only", () => {
    expect(write("codex", "win32")).toContain("npm.cmd test");
    expect(write("codex", "linux")).not.toContain("npm.cmd");
    expect(write("claude", "win32")).not.toContain("npm.cmd");
  });
});

describe("extractWaitingOnFiles", () => {
  const task = "C:\\Users\\me\\AppData\\Local\\Roundtable\\worktrees\\1\\task-2";
  const read = (item: string, roots: string[] = []) => extractWaitingOnFiles(`Did my part.\n\n## Waiting on files\n${item}\n\n## For the team\n- src/other.ts: changed`, roots);
  const menu = [{ path: "src/user-menu.ts", need: "add a Log out link" }];

  it.each([
    "- src/user-menu.ts: add a Log out link",
    "- `src/user-menu.ts`: add a Log out link",
    "- **src/user-menu.ts**: add a Log out link",
    "- **`src/user-menu.ts`**: add a Log out link",
    "- **`src/user-menu.ts`:** add a Log out link",
    "- src/user-menu.ts - add a Log out link",
    "- src/user-menu.ts \u2013 add a Log out link",
    "- src/user-menu.ts\u2014add a Log out link",
    "- `src/user-menu.ts` \u2014 add a Log out link",
    "* src/user-menu.ts: add a Log out link",
    "1. src/user-menu.ts: add a Log out link",
    "2) `src/user-menu.ts`: add a Log out link",
    "- [ ] src/user-menu.ts: add a Log out link",
    "- [src/user-menu.ts](src/user-menu.ts): add a Log out link",
    "- src/user-menu.ts (the header): add a Log out link",
    "- src/user-menu.ts:12: add a Log out link",
    "- src\\user-menu.ts: add a Log out link",
    "- .\\src\\user-menu.ts: add a Log out link",
    "- ./src/user-menu.ts: add a Log out link",
    `- ${task}\\src\\user-menu.ts: add a Log out link`,
    `- ${task.replaceAll("\\", "/")}/src/user-menu.ts: add a Log out link`,
    `- \`${task}\\src\\user-menu.ts\`: add a Log out link`,
    "- C:\\data\\worktrees\\1\\task-2-3\\src\\user-menu.ts: add a Log out link",
    "- /c/Users/me/AppData/Local/Roundtable/worktrees/1/task-2/src/user-menu.ts: add a Log out link",
  ])("reads %s", (item) => expect(read(item)).toEqual(menu));

  it("reads names with spaces, dashes, colons in the words after, and several on a line", () => {
    expect(read("- docs/2026-12-28 release notes.md - say: it's out")).toEqual([{ path: "docs/2026-12-28 release notes.md", need: "say: it's out" }]);
    expect(read("- `my-app/pages/[id] - copy.tsx`: rename it")).toEqual([{ path: "my-app/pages/[id] - copy.tsx", need: "rename it" }]);
    expect(read("- app/(shop)/page.tsx: add the cart")).toEqual([{ path: "app/(shop)/page.tsx", need: "add the cart" }]);
    expect(read("- `src/a.ts` and `src/b-c.ts`: import the helper").map((w) => w.path)).toEqual(["src/a.ts", "src/b-c.ts"]);
    expect(read("- src/__init__.py: export it")).toEqual([{ path: "src/__init__.py", need: "export it" }]);
    expect(read("- src/user-menu.ts")).toEqual([{ path: "src/user-menu.ts", need: "finish your part there" }]);
  });

  it("cuts off the project's own folder, whatever its capitals", () => {
    const root = "D:\\Code\\My Site";
    expect(read("- d:\\code\\My Site\\src\\user-menu.ts: add a Log out link", [root])).toEqual(menu);
    expect(read("- /home/me/data/worktrees/task/src/user-menu.ts: add a Log out link", ["/home/me/data/worktrees/task/"])).toEqual(menu);
  });

  it("reads the block under a bold heading", () => {
    expect(extractWaitingOnFiles("Done.\n\n**Waiting on files**\n- src/user-menu.ts: add a Log out link\n\n**For the team**\n- src/x.ts: y")).toEqual(menu);
    expect(extractWaitingOnFiles("Done.\n\n## Waiting on files:\n- src/user-menu.ts: add a Log out link")).toEqual(menu);
  });

  it.each(["- None: nothing", "- none", "None.", "- Nothing", "- N/A", "- ../other-project/a.ts: change it", "- D:\\elsewhere\\a.ts: change it", "- I waited for nobody"])("finds no file in %s", (item) => expect(read(item)).toEqual([]));

  it("finds nothing in a reply without the block", () => {
    expect(extractWaitingOnFiles("I was waiting on files from the server.\n- src/a.ts: changed")).toEqual([]);
  });
});
