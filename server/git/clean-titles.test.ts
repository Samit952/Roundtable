import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../db/index.js";
import { createPlan, getPlan } from "../db/plans.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { cleanOldTitles } from "./clean-titles.js";
import { branchName } from "./worktrees.js";

const key = `ghp_${"fake0123456789".repeat(3)}`;
const root = mkdtempSync(path.join(tmpdir(), "rt titles "));
const repo = path.join(root, "Demo Site");
const db = openDb(":memory:");
let tableId = 0;

function git(...args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}
const inRepo = (...args: string[]) => git("-C", repo, ...args);

describe("a title typed in the task's settings", () => {
  it("is kept in the details on this computer when the title can't hold it", () => {
    const task = createTask(db, { tableId, title: "Maps", details: "", seat: null, acceptance: [], dependsOn: [] });
    const typed = `Use ${key} for the map`;
    expect(updateTask(db, task.id, { title: typed })).toMatchObject({ title: "Use [hidden] for the map", details: typed });
    expect(updateTask(db, task.id, { title: `Now ${key}`, details: "Only this" })).toMatchObject({ title: "Now [hidden]", details: "Only this" });
  });
});

beforeAll(() => {
  git("init", "-q", "-b", "main", repo);
  inRepo("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
});
afterAll(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const base = { seat: null, acceptance: [], dependsOn: [] };

describe("titles that are saved", () => {
  it("hold no key: a new task, an edited one, and a plan's goal", () => {
    const made = createTask(db, { tableId, title: `Use ${key} here`, details: "", ...base });
    expect(made.title).toBe("Use [hidden] here");
    // What was typed stays in the task on this computer.
    expect(made.details).toBe(`Use ${key} here`);
    expect(updateTask(db, made.id, { title: `Now ${key}` })?.title).toBe("Now [hidden]");
    const plan = createPlan(db, { tableId, kind: "goal", goal: `Use ${key} here`, seat: "claude", model: "opus" });
    expect(getPlan(db, plan.id)?.goal).toBe("Use [hidden] here");
  });
});

describe("cleanOldTitles", () => {
  /** A task written straight into the database. */
  function old(title: string, extra: { pushed?: boolean } = {}): { id: number; branch: string } {
    const { id } = createTask(db, { tableId, title: "x", details: "d", ...base });
    const branch = branchName(id, title);
    inRepo("worktree", "add", "-q", "-b", branch, path.join(root, `task-${id}`), "main");
    if (extra.pushed) inRepo("update-ref", `refs/remotes/origin/${branch}`, "main");
    db.prepare("UPDATE tasks SET title = ?, branch = ?, worktree_path = ? WHERE id = ?").run(title, branch, path.join(root, `task-${id}`), id);
    return { id, branch };
  }

  it("cleans the title and renames a branch that never left this computer", async () => {
    const a = old(`Use ${key} here`);
    const fine = old("Fix the footer");
    const pushed = old(`Use ${key} there`, { pushed: true });
    expect(a.branch).toContain("ghp-fake");
    expect(await cleanOldTitles(db)).toBe(2);
    const now = `rt/${a.id}-use-hidden-here`;
    expect(getTask(db, a.id)).toMatchObject({ title: "Use [hidden] here", branch: now });
    expect(git("-C", path.join(root, `task-${a.id}`), "symbolic-ref", "--short", "HEAD")).toBe(now);
    expect(getTask(db, fine.id)).toMatchObject({ title: "Fix the footer", branch: fine.branch });
    expect(getTask(db, pushed.id)).toMatchObject({ title: "Use [hidden] there", branch: pushed.branch });
    expect(await cleanOldTitles(db)).toBe(0);
  });
});
