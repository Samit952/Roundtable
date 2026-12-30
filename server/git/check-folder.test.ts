import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { git, makeRepo } from "../world.kit.js";
import { inCleanFolder, removeNew } from "./check-folder.js";

vi.setConfig({ testTimeout: 60_000 });

let root: string;
let repo: string;
/** A task's folder: a worktree of its own, on its own branch. */
let folder: string;
const put = (at: string, text: string) => {
  mkdirSync(path.dirname(path.join(folder, at)), { recursive: true });
  writeFileSync(path.join(folder, at), text);
};
const has = (at: string) => existsSync(path.join(folder, at));
const text = (at: string) => readFileSync(path.join(folder, at), "utf8");
const check = (work: () => void) => inCleanFolder(folder, () => Promise.resolve(work()));

function start(files: Record<string, string> = {}): void {
  ({ repo } = makeRepo(root, files));
  folder = path.join(root, "copy");
  git(repo, "worktree", "add", "-q", "-b", "rt/1-task", folder);
}
beforeEach(() => void (root = mkdtempSync(path.join(tmpdir(), "rt folder "))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a task's folder after a check", () => {
  it("keeps the packages a project has in git when a tool leaves a cache between them", async () => {
    start({ "node_modules/a/index.js": "a\n", "node_modules/b/index.js": "b\n" });
    const r = await check(() => put("node_modules/.cache/tool/x.json", "{}"));
    expect(git(folder, "status", "--porcelain")).toBe("");
    expect(r.removed).toEqual(["node_modules/.cache/tool/x.json"]);
  });

  it.each([
    ["adds everything to git", () => git(folder, "add", "-A")],
    ["commits everything", () => git(folder, "commit", "-q", "-am", "by the check", "--allow-empty")],
    ["adds and commits everything", () => (git(folder, "add", "-A"), git(folder, "commit", "-q", "-m", "by the check"))],
    ["opens another branch", () => git(folder, "checkout", "-q", "-b", "elsewhere")],
  ])("still has files that weren't committed before it, when the check %s", async (_n, does) => {
    start({ "a.txt": "a\n" });
    const at = git(folder, "rev-parse", "HEAD");
    put("notes.txt", "mine");
    put(".env", "A=1");
    await check(() => {
      put("made.txt", "by the check");
      appendFileSync(path.join(folder, "a.txt"), "more\n");
      does();
    });
    expect(text("notes.txt")).toBe("mine");
    expect(text(".env")).toBe("A=1");
    expect(git(folder, "status", "--porcelain").split("\n").sort()).toEqual(["?? .env", "?? notes.txt"]);
    expect([git(folder, "rev-parse", "HEAD"), git(folder, "symbolic-ref", "--short", "HEAD")]).toEqual([at, "rt/1-task"]);
  });

  it.each([
    ["adds and commits everything", () => (git(folder, "add", "-A"), git(folder, "commit", "-q", "-m", "by the check"))],
    ["opens another branch", () => git(folder, "checkout", "-q", "-b", "elsewhere")],
    ["adds everything to git", () => git(folder, "add", "-A")],
  ])("still has changes to a file from before it, when the check %s", async (_n, does) => {
    start({ "a.txt": "a\n", "b.txt": "b\n" });
    put("a.txt", "changed by hand");
    await check(() => {
      put("made.txt", "by the check");
      put("b.txt", "by the check");
      does();
    });
    expect([text("a.txt"), text("b.txt"), has("made.txt")]).toEqual(["changed by hand", "b\n", false]);
    expect(git(folder, "symbolic-ref", "--short", "HEAD")).toBe("rt/1-task");
  });

  it("without a branch moves no branch that the check opened", async () => {
    start({ "a.txt": "a\n" });
    git(folder, "commit", "-q", "--allow-empty", "-m", "newer");
    git(repo, "branch", "yours", "rt/1-task");
    const yours = git(repo, "rev-parse", "yours");
    const at = git(repo, "rev-parse", "main");
    git(folder, "checkout", "-q", "--detach", at);
    await check(() => void git(folder, "checkout", "-q", "yours"));
    expect(git(repo, "rev-parse", "yours")).toBe(yours);
    expect(git(folder, "rev-parse", "HEAD")).toBe(at);
    expect(git(folder, "status", "--porcelain")).toBe("");
  });

  it("has its submodules as they were too", async () => {
    start({ "a.txt": "a\n" });
    const lib = makeRepo(path.join(root, "lib"), { "lib.txt": "lib\n" }).repo;
    git(folder, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", lib, "libs/one");
    git(folder, "commit", "-q", "-m", "with a library");
    const r = await check(() => {
      put("libs/one/dist/out.js", "x");
      put("libs/one/lib.txt", "formatted");
      put("report.xml", "x");
    });
    expect(git(folder, "status", "--porcelain")).toBe("");
    expect(git(path.join(folder, "libs/one"), "status", "--porcelain")).toBe("");
    expect(r).toMatchObject({ restored: ["libs/one/lib.txt"], removed: ["libs/one/dist/out.js", "report.xml"] });
  });

  it("is put back also when the check left git's lock behind", async () => {
    start({ "a.txt": "a\n" });
    await check(() => {
      put("a.txt", "formatted");
      writeFileSync(path.join(repo, ".git", "worktrees", path.basename(folder), "index.lock"), "");
    });
    expect(git(folder, "status", "--porcelain")).toBe("");
  });

  it("keeps files from before in a folder that the check made a repo of", async () => {
    start();
    put("tool/notes.txt", "mine");
    const r = await check(() => {
      git(path.join(folder, "tool"), "init", "-q");
      put("new/a.txt", "x");
      git(path.join(folder, "new"), "init", "-q");
    });
    expect([has("tool/notes.txt"), has("new")]).toEqual([true, false]);
    expect(r.removed).toEqual(["new"]);
  });

  // Git for Windows looks through a junction, so it names files behind one.
  it("deletes a new link, and never what is behind it", async () => {
    start();
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "yours.txt"), "yours");
    symlinkSync(outside, path.join(folder, "link"), "junction");
    symlinkSync(outside, path.join(folder, "old"), "junction");
    await removeNew(folder, "old/yours.txt", (f) => f === "old");
    await removeNew(folder, "link/yours.txt", () => false);
    expect([has("link"), has("old"), existsSync(path.join(outside, "yours.txt"))]).toEqual([false, true, true]);
  });
});
