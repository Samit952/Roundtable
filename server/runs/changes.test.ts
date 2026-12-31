// The "Changes" tab: what the whole branch changes. Real git, paths with spaces.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChangedFile, TableInfo } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { createRun, setRunChanges, setTaskWorktree } from "../db/runs.js";
import { createTable, getTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import { taskChanges } from "./changes.js";

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt changes "));
const repo = path.join(root, "My Site");
const wt = path.join(root, "work", "task-1");
const db = openDb(":memory:");
let table: TableInfo;
let taskId = 0;

/** One round: writes the files, commits them and saves what that run changed. */
function round(n: number, files: Record<string, string>, changed: ChangedFile[]): void {
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(wt, name), text);
  git(wt, "add", "-A");
  git(wt, "commit", "-q", "-m", `round ${n}`);
  setRunChanges(db, createRun(db, { taskId, seat: "claude", round: n }).id, { headSha: git(wt, "rev-parse", "HEAD"), files: changed });
}

beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Site\n");
  writeFileSync(path.join(repo, "other.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  table = getTable(db, createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "My Site").table.id) as TableInfo;
  taskId = createTask(db, { tableId: table.id, title: "Footer", details: "", seat: "claude", acceptance: [], dependsOn: [] }).id;
  mkdirSync(path.dirname(wt));
  git(repo, "worktree", "add", "-q", "-b", "rt/1-footer", wt);
  setTaskWorktree(db, taskId, wt, "rt/1-footer");
});
afterAll(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the changes of a task", () => {
  it("holds the files of every round, and not what came in from the base branch", async () => {
    round(1, { "one.txt": "1\n", "README.md": "# Site\nmore\n" }, [{ status: "M", path: "README.md" }, { status: "A", path: "one.txt" }]);
    writeFileSync(path.join(repo, "other.txt"), "two\n");
    git(repo, "commit", "-qam", "someone else's work");
    git(wt, "merge", "-q", "--no-edit", "main");
    round(2, { "two.txt": "2\n" }, [{ status: "A", path: "two.txt" }]);
    expect(await taskChanges(db, table, taskId)).toEqual({
      files: [{ status: "M", path: "README.md" }, { status: "A", path: "one.txt" }, { status: "A", path: "two.txt" }],
      more: 0,
      compared: true,
      branch: "rt/1-footer",
    });
  });

  it("leaves out a file that a later round changed back", async () => {
    round(3, { "README.md": "# Site\n" }, [{ status: "M", path: "README.md" }]);
    expect((await taskChanges(db, table, taskId)).files.map((f) => f.path)).toEqual(["one.txt", "two.txt"]);
  });

  it("still knows them after the folder is gone, whichever way it was merged", async () => {
    git(repo, "worktree", "remove", "--force", wt);
    expect(await taskChanges(db, table, taskId)).toMatchObject({ files: [{ path: "one.txt" }, { path: "two.txt" }], compared: true });
    git(repo, "merge", "-q", "--no-ff", "--no-edit", "rt/1-footer");
    expect(await taskChanges(db, table, taskId)).toMatchObject({ files: [{ path: "README.md" }, { path: "one.txt" }, { path: "two.txt" }], compared: false });
  });
});
