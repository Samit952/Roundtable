import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../../shared/types.js";
import { claudeArgs } from "../seats/claude.js";
import { FIXED_PROMPT, contextMarkdown, taskMarkdown } from "../runs/task-files.js";
import { branchName, slugify, worktreeDir } from "./worktrees.js";

describe("branch and worktree names", () => {
  it("makes ref-safe slugs", () => {
    expect(slugify("Add an Instagram link to the footer!")).toBe("add-an-instagram-link-to-the-footer");
    expect(slugify("Café ..  déjà vu / ~^:?*[")).toBe("cafe-deja-vu");
    expect(slugify("💥💥")).toBe("task");
    expect(slugify("x".repeat(80))).toHaveLength(40);
    expect(branchName(12, "Fix the nav…")).toBe("rt/12-fix-the-nav");
  });

  it("puts worktrees under the data folder", () => {
    expect(worktreeDir("C:\\Users\\you\\AppData\\Local\\Roundtable", 3, 12)).toBe(
      path.join("C:\\Users\\you\\AppData\\Local\\Roundtable", "worktrees", "3", "task-12"),
    );
  });
});

describe("claude arguments", () => {
  it("puts the fixed prompt first and the allowed tools last", () => {
    const args = claudeArgs({ checkCommand: "npm.cmd run check" });
    expect(args.slice(0, 2)).toEqual(["-p", FIXED_PROMPT]);
    const tools = args.slice(args.indexOf("--allowedTools") + 1);
    expect(tools).toEqual(expect.arrayContaining(["Read(./**)", "Edit(./**)", "Bash(git:*)", "Bash(npm.cmd run check)"]));
    expect(tools.every((t) => !t.startsWith("--"))).toBe(true);
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("allows file tools only with a path inside the worktree, and denies push and stash", () => {
    const args = claudeArgs({ checkCommand: "npm test" });
    const allowed = args.slice(args.indexOf("--allowedTools") + 1);
    // A bare name allows every folder, and rules like Write(path) or Grep(path) match nothing.
    expect(allowed.filter((t) => !t.startsWith("Bash("))).toEqual(["Read(./**)", "Edit(./**)"]);
    const denied = args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--allowedTools"));
    expect(denied).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(git stash:*)"]));
  });

  it("allows each command of an && line, and only as it is set", () => {
    const tools = claudeArgs({ checkCommand: "pytest -q && ruff check ." });
    expect(tools.slice(-2)).toEqual(["Bash(pytest -q)", "Bash(ruff check .)"]);
  });

  it("leaves out a check command it can't allow safely", () => {
    for (const checkCommand of ['npm run "check" && rm -rf x', "npm test && rm -rf x", "npm test & rm -rf x", "npm test && $(rm -rf x)"]) expect(claudeArgs({ checkCommand }).join(" ")).not.toContain("rm -rf");
  });
});

describe("task files", () => {
  const task = {
    id: 7,
    title: "Add a footer link",
    details: "Link to Instagram.",
    acceptance: ["The link opens in a new tab"],
  } as TaskInfo;

  it("writes the task, its criteria and the For the team ask", () => {
    const md = taskMarkdown(task, { seat: "claude", branch: "rt/7-add-a-footer-link", round: 1, maxRounds: 3 });
    expect(md).toContain("# Task 7: Add a footer link");
    expect(md).toContain("- The link opens in a new tab");
    expect(md).toContain("`rt/7-add-a-footer-link`");
    expect(md).toContain("## For the team");
  });

  it("lists the seats, who is busy and the notes, without secrets", () => {
    const table = {
      name: "Site",
      chairSeat: "claude",
      seats: [
        { seat: "claude", role: "Code", enabled: true },
        { seat: "codex", role: "Odd jobs", enabled: false },
      ],
    } as TableInfo;
    const md = contextMarkdown({
      table,
      taskId: 7,
      busy: [{ id: 8, title: "Reel", seat: "agy", branch: "rt/8-reel" }, { id: 7, title: "Me", seat: "claude", branch: null }],
      notes: [{ seat: "claude", taskId: 3, text: "Set API_KEY=supersecret1 here", createdAt: "2026-12-09T10:00:00.000Z" }],
    });
    expect(md).toContain("- Claude Code (Chair): Code");
    expect(md).not.toContain("ChatGPT");
    expect(md).toContain('Antigravity CLI: task 8, "Reel" on `rt/8-reel`');
    expect(md).not.toContain('"Me"');
    expect(md).toContain("API_KEY=[hidden]");
  });
});
