// What a seat's git commands can reach, end to end: real git, a local bare repo
// as origin, and a fake seat that runs the commands it is given.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb } from "../db/index.js";
import { getRun, listRunEvents } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { RunManager } from "./manager.js";

vi.setConfig({ testTimeout: 30_000 });

const root = mkdtempSync(path.join(tmpdir(), "rt seat work "));
const repo = path.join(root, "Demo Site");
const origin = path.join(root, "origin.git");
const seat = path.join(root, "seat.mjs");
const db = openDb(":memory:");
let work: string[] = [];
const runs = new RunManager(db, new EventBus(), {
  dataDir: path.join(root, "data"),
  findClaude: () => ({ file: process.execPath, prefixArgs: [seat, JSON.stringify(work)] }),
  findAgy: () => null,
  findCodex: () => null,
  publishDelayMs: 5,
});
let tableId = 0;

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  delete env.GIT_CONFIG_PARAMETERS;
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

beforeAll(() => {
  // Each line is a git command, or "write <file> <text>". "old git" acts like a git that takes no settings from Roundtable.
  writeFileSync(
    seat,
    `import { spawnSync } from "node:child_process"; import { writeFileSync } from "node:fs";
for (const line of JSON.parse(process.argv[2])) {
  if (line === "old git") delete process.env.GIT_CONFIG_PARAMETERS;
  else if (line.startsWith("write ")) writeFileSync(line.split(" ")[1], line.split(" ").slice(2).join(" ").replaceAll("\\\\n", "\\n") + "\\n");
  else spawnSync("git", line.split(" "), { stdio: "inherit" });
}
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.", num_turns: 1 }));`,
  );
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "init", "-q", "-b", "main", repo);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["core.autocrlf", "false"], ["push.default", "upstream"]] as const) git(repo, "config", k, v);
  writeFileSync(path.join(repo, "app.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
});
afterAll(() => {
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

async function run(commands: string[], taskId?: number) {
  work = commands;
  const id = taskId ?? createTask(db, { tableId, title: "Work", details: "", seat: "claude", acceptance: [], dependsOn: [] }).id;
  const started = runs.start(id);
  await runs.whenDone(id);
  const log = listRunEvents(db, started.run.id).map((e) => ("text" in e ? e.text : "")).join("\n");
  return { task: getTask(db, id), run: getRun(db, started.run.id), log, id, worktree: path.join(root, "data", "worktrees", String(tableId), `task-${id}`) };
}
const ahead = (dir: string) => git(dir, "log", "--name-only", "--format=", "origin/main..HEAD");

/** Half-finished work, put aside in the project's own folder. */
function putAside(): string {
  writeFileSync(path.join(repo, "app.txt"), "half finished\n");
  writeFileSync(path.join(repo, "draft.txt"), "a new file\n");
  git(repo, "stash", "push", "-q", "-u", "-m", "my draft");
  return git(repo, "rev-parse", "refs/stash");
}

describe("a seat that pushes", () => {
  it("reaches no branch on the remote", async () => {
    const before = git(origin, "for-each-ref");
    const { task, worktree } = await run(["write new.txt x", "add -A", "commit -qm work", "push origin HEAD:main", "push"]);
    expect(git(origin, "for-each-ref")).toBe(before);
    expect(task?.state).toBe("needs_you");
    expect(ahead(worktree)).toBe("new.txt");
  });
});

describe("a seat that uses git stash", () => {
  it("doesn't touch the stash of your own folder", async () => {
    const sha = putAside();
    const { log, worktree } = await run(["stash", "stash pop"]);
    expect(git(repo, "rev-parse", "refs/stash")).toBe(sha);
    expect(readFileSync(path.join(worktree, "app.txt"), "utf8")).toBe("one\n");
    expect(log).toContain("shared stash");
    git(repo, "stash", "drop", "-q");
  });

  it("with a git that lets it: nothing is committed, the entry goes back, and later runs still hold it", async () => {
    const sha = putAside();
    const first = await run(["old git", "stash pop"]);
    expect(first.task?.state).toBe("needs_you");
    expect(first.log).toMatch(/Nothing was committed, checked or pushed\. The entry "On main: my draft" left/);
    expect(first.log).toContain("Roundtable put the entry back");
    expect(ahead(first.worktree)).toBe("");
    expect(git(repo, "rev-parse", "refs/stash")).toBe(sha);
    expect(git(repo, "status", "--porcelain")).toBe("");
    // Approve and "Commit and check" don't commit it either.
    await expect(runs.commitHeldBack(first.id)).rejects.toThrow("app.txt");

    const again = await run(["write more.txt x"], first.id);
    expect(again.task?.state).toBe("needs_you");
    expect(ahead(first.worktree)).toBe("");
    expect(readFileSync(path.join(first.worktree, ".roundtable", "TASK.md"), "utf8")).toContain("draft.txt");

    const undone = await run(["checkout -- app.txt", "clean -fq draft.txt"], first.id);
    expect(undone.run?.status).toBe("finished");
    expect(ahead(first.worktree)).toBe("more.txt");
    expect(existsSync(path.join(first.worktree, ".roundtable", "stash.json"))).toBe(false);
    git(repo, "stash", "drop", "-q");
  });

  it("goes on when you emptied your stash yourself", async () => {
    putAside();
    const { worktree } = await run(["write other.txt x", "old git", "stash drop"]);
    expect(ahead(worktree)).toBe("other.txt");
  });

  it("goes on when you took your entry back yourself, while the seat changed the same file", async () => {
    putAside();
    const { task, worktree } = await run(["write app.txt the seat's own work", "old git", "add -A", "commit -qm mine", "stash drop"]);
    expect(task?.state).toBe("needs_you");
    expect(ahead(worktree)).toBe("app.txt");
    expect(existsSync(path.join(worktree, ".roundtable", "stash.json"))).toBe(false);
  });

  it("notices the entry's lines among the seat's own", async () => {
    putAside();
    const { log, worktree } = await run(["old git", "stash drop", "write app.txt half finished\\nand more"]);
    expect(log).toContain("Nothing was committed, checked or pushed.");
    expect(ahead(worktree)).toBe("");
  });

  it("gives the command to get the entry back when the files were changed further", async () => {
    const sha = putAside();
    const { task, log, worktree } = await run(["old git", "stash pop", "write app.txt mixed"]);
    expect(task?.state).toBe("needs_you");
    expect(log).toContain(`git stash store -m "back from Roundtable" ${sha}`);
    expect(ahead(worktree)).toBe("");
  });
});
