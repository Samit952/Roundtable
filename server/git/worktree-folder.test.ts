import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { git, world } from "../world.kit.js";
import { seatGitEnv } from "../seats/git-env.js";
import { copySettings, git as run, gitSaid } from "./repo.js";
import { prepareWorktree, reservedOnWindows } from "./worktrees.js";

let w: ReturnType<typeof world>;
afterEach(() => {
  delete process.env.GIT_ALLOW_PROTOCOL;
  w?.close();
});
/** The folder git keeps for a task's copy, inside the project's .git. */
const gitDir = (dir: string) => git(dir, "rev-parse", "--absolute-git-dir");
const again = async (id: number, js: string) => {
  w.seat(js);
  w.db.prepare("UPDATE tasks SET state = 'todo' WHERE id = ?").run(id);
  w.starter.start(id);
  return w.settle(id);
};

describe("a task's folder", () => {
  it("that git can't read stops the start with git's reason, and stays as it is", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    const dir = w.folder(t.id);
    git(w.repo, "config", "extensions.worktreeConfig", "true");
    writeFileSync(path.join(gitDir(dir), "config.worktree"), "[broken\n");
    expect(await again(t.id, `put("b.txt", "2");`)).toMatchObject({ state: "failed" });
    expect(w.log(t.id)).toMatch(/Git can't read this task's folder .*task-1.*bad config line/);
    expect(w.log(t.id)).not.toMatch(/Delete/);
    expect(existsSync(path.join(dir, "a.txt"))).toBe(true);
  });

  it("that isn't a copy of the project anymore is never thrown away", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    const dir = w.folder(t.id);
    rmSync(path.join(dir, ".git"));
    expect(await again(t.id, `put("b.txt", "2");`)).toMatchObject({ state: "failed" });
    expect(w.log(t.id)).toMatch(/isn't connected to the project's git anymore\. .*Move or rename it to keep what is in it/);
    expect(w.log(t.id)).not.toMatch(/Delete/);
    renameSync(dir, `${dir}-old`);
    expect(await again(t.id, `put("b.txt", "2");`)).toMatchObject({ state: "review" });
  });

  it("is found again when the data folder is a link", async () => {
    w = world();
    const real = path.join(w.root, "real data");
    mkdirSync(real);
    symlinkSync(real, w.dataDir, "junction");
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    w.seat(`put("b.txt", "2");`);
    await w.checks.feedback(t.id, "More.");
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 2 });
    expect(w.log(t.id)).toMatch(/Reusing this task's worktree/);
  });

  it("that git didn't finish copying is made again, and the old one is kept beside it", async () => {
    const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`src/f${i}.txt`, `${i}\n`]));
    w = world({ files });
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    const dir = w.folder(t.id);
    const own = gitDir(dir);
    for (const i of [1, 2, 3]) rmSync(path.join(dir, `src/f${i}.txt`));
    renameSync(path.join(own, "index"), path.join(own, "index.lock"));
    writeFileSync(path.join(own, "locked"), "initializing");
    expect(await again(t.id, `put("b.txt", String(fs.readdirSync("src").length));`)).toMatchObject({ state: "review" });
    expect(readFileSync(path.join(dir, "b.txt"), "utf8")).toBe("10");
    expect(git(dir, "diff", "--diff-filter=D", "--name-only", "origin/main", "HEAD")).toBe("");
    expect(w.log(t.id)).toMatch(/wasn't copied completely, so it is made again\. The old one is in .*task-1-incomplete/);
    expect(readdirSync(path.join(`${dir}-incomplete`, "src"))).toHaveLength(7);
  });

  it("leaves a worktree of your own alone, also while its drive isn't there", async () => {
    w = world();
    const mine = path.join(w.root, "usb");
    git(w.repo, "worktree", "add", "-q", "-b", "mine", mine);
    writeFileSync(path.join(mine, "staged.txt"), "x");
    git(mine, "add", "-A");
    renameSync(mine, `${mine} unplugged`);
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    rmSync(w.folder(t.id), { recursive: true, force: true });
    expect(await again(t.id, `put("b.txt", "2");`)).toMatchObject({ state: "review" });
    rmSync(w.folder(t.id), { recursive: true, force: true });
    git(w.origin, "update-ref", "refs/heads/main", t.branch ?? "");
    w.prs.forEach((p) => (p.merged = true));
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("done");
    expect(git(w.repo, "worktree", "list", "--porcelain")).not.toContain("task-1");
    renameSync(`${mine} unplugged`, mine);
    expect(git(mine, "status", "--porcelain")).toBe("A  staged.txt");
  });
});

describe("a lock that a stopped git left behind", () => {
  it("is cleared before the next round, so its work is saved", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    const own = gitDir(w.folder(t.id));
    for (const f of ["index.lock", "HEAD.lock"]) {
      writeFileSync(path.join(own, f), "");
      utimesSync(path.join(own, f), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    }
    const done = await again(t.id, `put("b.txt", "2");`);
    expect(git(w.origin, "show", `${done.branch ?? ""}:b.txt`)).toBe("2");
    expect(w.log(t.id)).toMatch(/Removed index\.lock and HEAD\.lock/);
  });

  it("is waited for only for moments, whatever its date says", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1"); const lock = path.join(sh("rev-parse", "--absolute-git-dir"), "index.lock"); fs.writeFileSync(lock, ""); fs.utimesSync(lock, 4e9, 4e9);`);
    expect(git(w.origin, "show", `${t.branch ?? ""}:a.txt`)).toBe("1");
  });

  it("made during the run is cleared before the commit", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1"); const lock = path.join(sh("rev-parse", "--absolute-git-dir"), "index.lock"); fs.writeFileSync(lock, ""); fs.utimesSync(lock, 1, 1);`);
    expect(git(w.origin, "show", `${t.branch ?? ""}:a.txt`)).toBe("1");
  });

  it("git's reason is its fatal line, with the file's name", () => {
    const stderr = "fatal: Unable to create '/p/.git/worktrees/task-1/index.lock': File exists.\n\nAnother git process seems to be running in this repository, e.g.\nan editor opened by 'git commit'. Please make sure all processes\nare terminated then try again. If it still fails, a git process\nmay have crashed in this repository earlier:\nremove the file manually to continue.\n";
    expect(gitSaid({ stdout: "", stderr, timedOut: false })).toBe("Unable to create '/p/.git/worktrees/task-1/index.lock': File exists.");
    expect(gitSaid({ stdout: "", stderr: "one\ntwo\nthree\n", timedOut: false })).toBe("two three");
  });
});

describe("new files", () => {
  it("are committed when your git settings hide untracked files", async () => {
    w = world();
    git(w.repo, "config", "status.showUntrackedFiles", "no");
    const t = await w.run(w.task("Work").id, `put("new/page.html", "1");`);
    expect(t.state).toBe("review");
    expect(git(w.origin, "show", `${t.branch ?? ""}:new/page.html`)).toBe("1");
  });

  it("with a name Windows reserves are told apart", () => {
    expect(reservedOnWindows(["nul", "src/NUL", "a/con.txt", "aux.c", "com1", "nullable.ts", "src/console.ts", "com10", "con/x.ts", "lpt9.log"], "win32")).toEqual(["nul", "src/NUL", "a/con.txt", "aux.c", "com1", "con/x.ts", "lpt9.log"]);
    expect(reservedOnWindows(["nul", "aux.c"], "linux")).toEqual([]);
  });
});

describe("a project with long paths", () => {
  it("fits in a task's folder on Windows, for every git there", async () => {
    w = world();
    expect(copySettings(w.repo, "win32")).toEqual(["core.longpaths=true"]);
    expect(copySettings(w.repo, "linux")).toEqual([]);
    // Longer than Windows' 260 characters: the AI makes it, and the next task gets it in its own copy.
    const file = `${"a folder with a long name/".repeat(9)}page.txt`;
    const t = await w.run(w.task("Work").id, `fs.mkdirSync(path.resolve(path.dirname(${JSON.stringify(file)})), { recursive: true }); fs.writeFileSync(path.resolve(${JSON.stringify(file)}), "1");`);
    expect(w.published(t.branch ?? "")).toContain(file);
    git(w.repo, "push", "-q", "origin", `origin/${t.branch}:refs/heads/main`);
    const next = await w.run(w.task("More").id, `put("b.txt", "b");`);
    expect(next.state).toBe("review");
    expect(existsSync(path.join(w.folder(next.id), file))).toBe(true);
  });
});

describe("a project on a drive that doesn't know who owns a file", () => {
  it("git trusts the task's own folder, and only that one", async () => {
    w = world();
    const t = await w.run(w.task("Work").id, `put("a.txt", spawnSync("git", ["config", "--get-all", "safe.directory"], { encoding: "utf8" }).stdout);`);
    const dir = w.folder(t.id);
    const trusted = async (cwd: string) => (await run(["config", "--get-all", "safe.directory"], { cwd })).stdout.split("\n");
    expect(await trusted(dir)).toContain(dir.replaceAll("\\", "/"));
    expect(await trusted(w.repo)).toEqual([""]);
    expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toContain(dir.replaceAll("\\", "/"));
    expect((await seatGitEnv(dir)).GIT_CONFIG_PARAMETERS).toContain("safe.directory");
  });
});

describe("a project with a submodule", () => {
  const withLib = () => {
    const lib = path.join(w.root, "lib");
    spawnSync("git", ["init", "-q", "-b", "main", lib]);
    writeFileSync(path.join(lib, "lib.js"), "1");
    git(lib, "add", "-A");
    git(lib, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "lib");
    git(w.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "vendor/lib");
    git(w.repo, "commit", "-q", "-m", "add lib");
    git(w.repo, "push", "-q", "origin", "main");
    return lib;
  };

  it("has the submodule's files in the task's copy, and your settings stay as they are", async () => {
    process.env.GIT_ALLOW_PROTOCOL = "file";
    w = world({ checkCommand: "node vendor/lib/lib.js" });
    withLib();
    const settings = readFileSync(path.join(w.repo, ".git", "config"), "utf8");
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    expect(t.state).toBe("review");
    expect(w.log(t.id)).toMatch(/Fetched the submodule vendor\/lib\./);
    expect(readFileSync(path.join(w.repo, ".git", "config"), "utf8")).toBe(settings);
    expect(git(w.origin, "diff", "--name-only", "main", t.branch ?? "")).toBe("a.txt");
  });

  it("follows the submodule when main moves it on", async () => {
    process.env.GIT_ALLOW_PROTOCOL = "file";
    w = world();
    const lib = withLib();
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    writeFileSync(path.join(lib, "lib.js"), "2");
    git(lib, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-am", "two");
    git(path.join(w.repo, "vendor/lib"), "-c", "protocol.file.allow=always", "pull", "-q", "origin", "main");
    git(w.repo, "commit", "-q", "-am", "newer lib");
    git(w.repo, "push", "-q", "origin", "main");
    w.seat(`put("seen.txt", fs.readFileSync("vendor/lib/lib.js", "utf8"));`);
    await w.checks.feedback(t.id, "Go on.");
    const done = await w.settle(t.id);
    expect(git(w.origin, "show", `${done.branch ?? ""}:seen.txt`)).toBe("2");
    expect(git(w.origin, "diff", "--name-only", "main", done.branch ?? "")).toBe("a.txt\nseen.txt");
  });

  it("says so before the seat starts when it can't be fetched", async () => {
    w = world();
    const lib = withLib();
    renameSync(lib, `${lib} gone`);
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    expect(w.log(t.id)).toMatch(/Couldn't fetch the submodule vendor\/lib \(.+\), so its folder is empty in this task's copy/);
  });
});

describe("a GitHub project that is still empty", () => {
  it("gets main from you before any task's branch", async () => {
    w = world();
    git(w.origin, "update-ref", "-d", "refs/heads/main");
    git(w.repo, "update-ref", "-d", "refs/remotes/origin/main");
    const t = await w.run(w.task("Work").id, `put("a.txt", "1");`);
    expect(t).toMatchObject({ state: "needs_you", prUrl: null });
    expect(w.log(t.id)).toMatch(/GitHub doesn't have main yet.*git push -u origin main/);
    expect(git(w.origin, "for-each-ref")).toBe("");
    git(w.repo, "push", "-q", "-u", "origin", "main");
    expect(await w.checks.approve(t.id)).toMatchObject({ state: "review", prUrl: expect.any(String) as string });
  });
});

describe("a copy that can't be made", () => {
  it("leaves nothing half made behind", async () => {
    w = world({ files: { ".gitattributes": "*.x filter=broken\n", "a.x": "1\n" } });
    git(w.repo, "config", "filter.broken.smudge", "exit 1");
    git(w.repo, "config", "filter.broken.required", "true");
    const o = { repoPath: w.repo, baseBranch: "main", dataDir: w.dataDir, tableId: 1, taskId: 7, title: "Work" };
    await expect(prepareWorktree(o)).rejects.toThrow(/git worktree failed/);
    expect(existsSync(path.join(w.dataDir, "worktrees/1/task-7"))).toBe(false);
    expect(git(w.repo, "branch", "--list", "rt/*")).toBe("");
    git(w.repo, "config", "filter.broken.smudge", "cat");
    expect(await prepareWorktree(o)).toMatchObject({ branch: "rt/7-work", reused: false });
  });
});
