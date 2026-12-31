// Which files count as a run's and a task's own after the base branch was merged into the branch. Real git.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { touchedFiles } from "../runs/context.js";
import { changedFiles, lineCounts } from "./worktrees.js";

let repo = "";
function git(...args: string[]): string {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Like git, for a merge that is meant to stop at a conflict. */
const tryGit = (...args: string[]) => spawnSync("git", args, { cwd: repo, encoding: "utf8" }).status;
const write = (file: string, text: string) => writeFileSync(path.join(repo, file), text);
const names = async (...args: Parameters<typeof changedFiles>) => (await changedFiles(...args)).files.map((f) => f.path);

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "rt own changes "));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "core.autocrlf", "false");
  write("a.txt", "one\ntwo\n");
  write("b.txt", "b\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  git("checkout", "-q", "-b", "rt/1-x");
  write("a.txt", "one\nMINE\n");
  git("commit", "-q", "-am", "round 1");
  // Meanwhile main moves on: the same line, another file, and new files.
  git("checkout", "-q", "main");
  write("a.txt", "one\nTHEIRS\n");
  write("b.txt", "b2\n");
  for (let i = 0; i < 12; i++) write(`shop ${i}.ts`, "x\n".repeat(50));
  git("add", "-A");
  git("commit", "-q", "-m", "someone else's work");
  git("checkout", "-q", "rt/1-x");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("after main was merged into the branch", () => {
  it("a run's files are its own commits and the conflicts it resolved", async () => {
    const start = git("rev-parse", "HEAD");
    expect(tryGit("merge", "-q", "main")).not.toBe(0);
    write("a.txt", "one\nBOTH\n");
    git("add", "-A");
    git("commit", "-q", "-m", "merge main");
    write("mine.txt", "1\n2\n");
    git("add", "-A");
    git("commit", "-q", "-m", "round 2");
    const head = git("rev-parse", "HEAD");
    expect(await names(repo, start, head, "main")).toEqual(["a.txt", "mine.txt"]);
    expect(await lineCounts(repo, start, head, "main")).toEqual({ added: 3, removed: 1 });
    expect(await touchedFiles(repo, "main")).toEqual(["a.txt", "mine.txt"]);
  });

  it("a merge without conflicts adds nothing to the run or the task", async () => {
    write("a.txt", "one\ntwo\n");
    write("c.txt", "c\n");
    git("add", "-A");
    git("commit", "-q", "-m", "round 1, again");
    const start = git("rev-parse", "HEAD");
    git("merge", "-q", "--no-edit", "main");
    const head = git("rev-parse", "HEAD");
    expect(await names(repo, start, head, "main")).toEqual([]);
    expect(await lineCounts(repo, start, head, "main")).toEqual({ added: 0, removed: 0 });
    expect(await touchedFiles(repo, "main")).toEqual(["c.txt"]);
  });

  it("while the merge is still open, only what differs from it counts", async () => {
    const start = git("rev-parse", "HEAD");
    expect(tryGit("merge", "-q", "main")).not.toBe(0);
    write("new.txt", "n\n");
    expect(await touchedFiles(repo, "main")).toEqual(["a.txt", "new.txt"]);
    // Resolved and staged, but git refused the commit.
    write("a.txt", "one\nBOTH\n");
    git("add", "-A");
    expect(await names(repo, start, null, "main")).toEqual(["a.txt", "new.txt"]);
    expect(await touchedFiles(repo, "main")).toEqual(["a.txt", "new.txt"]);
  });

  it("without a merge, everything between the two commits counts", async () => {
    const start = git("rev-parse", "HEAD");
    write("b.txt", "mine\n");
    git("commit", "-q", "-am", "round 2");
    expect(await names(repo, start, git("rev-parse", "HEAD"), "main")).toEqual(["b.txt"]);
    expect(await names(repo, start, git("rev-parse", "HEAD"), "no-such-branch")).toEqual(["b.txt"]);
    expect(await touchedFiles(repo, start)).toEqual(["b.txt"]);
  });
});

it("counts every file of a very big change, and lists only the first ones", async () => {
  const start = git("rev-parse", "HEAD");
  for (let i = 0; i < 12; i++) write(`f${i}.txt`, "x\n");
  git("add", "-A");
  git("commit", "-q", "-m", "many");
  const { files, more } = await changedFiles(repo, start, git("rev-parse", "HEAD"), "main~1", 10);
  expect([files.length, more]).toEqual([10, 2]);
});
