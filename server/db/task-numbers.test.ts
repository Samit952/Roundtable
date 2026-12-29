import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrationsDir } from "../paths.js";
import { prepareWorktree } from "../git/worktrees.js";
import { git, world } from "../world.kit.js";
import { loadMigrations, migrate } from "./migrate.js";
import { countTaskFolders, createTask, deleteTask } from "./tasks.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("task numbers", () => {
  it("are never used twice, so a new task starts from main in its own folder", async () => {
    w = world();
    const old = w.task("First idea");
    await w.run(old.id, `put("old.txt", "x");`);
    deleteTask(w.db, old.id);
    const next = w.task("Second idea");
    expect(next.id).toBe(old.id + 1);
    const done = await w.run(next.id, `put("new.txt", "x");`);
    expect(w.published(done.branch ?? "").sort()).toEqual(["README.md", "new.txt"]);
  });

  it("go on after the highest one an older database shows, and after the folders on disk", () => {
    const db = new BetterSqlite3(":memory:");
    const all = loadMigrations(migrationsDir);
    const at = all.findIndex((m) => m.name === "task_numbers");
    migrate(db, all.slice(0, at));
    db.prepare("INSERT INTO tables (id, name, path) VALUES (1, 'Site', 'C:/site')").run();
    db.prepare("INSERT INTO tasks (id, table_id, title) VALUES (3, 1, 'x')").run();
    db.prepare("INSERT INTO run_outcomes (run_id, task_id, table_id, seat, round, result) VALUES (9, 5, 1, 'claude', 1, 'pass')").run();
    migrate(db, all);
    const add = () => createTask(db, { tableId: 1, title: "t", details: "", seat: null, acceptance: [], dependsOn: [] }).id;
    expect(add()).toBe(6);
    w = world();
    mkdirSync(path.join(w.dataDir, "worktrees", "1", "task-11-2"), { recursive: true });
    countTaskFolders(db, w.dataDir);
    countTaskFolders(db, path.join(w.dataDir, "not there"));
    expect(add()).toBe(12);
    db.close();
  });

  it("a folder or branch another task left behind is not taken over", async () => {
    w = world();
    const o = { repoPath: w.repo, baseBranch: "main", dataDir: w.dataDir, tableId: 1, taskId: 7, title: "Same title" };
    const a = await prepareWorktree(o);
    writeFileSync(path.join(a.path, "old.txt"), "x");
    git(a.path, "add", "old.txt");
    git(a.path, "commit", "-q", "-m", "old");
    const b = await prepareWorktree(o);
    expect(b).toMatchObject({ branch: "rt/7-same-title-2", reused: false });
    expect(b.path).toBe(`${a.path}-2`);
    expect(git(b.path, "log", "--format=%s")).toBe("init");
    // The task's own folder and branch are used again.
    expect(await prepareWorktree({ ...o, existing: { path: a.path, branch: a.branch } })).toMatchObject({ path: a.path, branch: a.branch, reused: true });
    // A folder that was taken over in the past goes on under this task's own branch name.
    const c = await prepareWorktree({ ...o, existing: { path: a.path, branch: "rt/7-other-title" } });
    expect(c.path).toBe(a.path);
    expect(git(a.path, "symbolic-ref", "--short", "HEAD")).toBe("rt/7-other-title");
    expect(git(a.path, "log", "-1", "--format=%s")).toBe("old");
  });
});
