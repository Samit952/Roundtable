import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listChecks } from "../db/checks.js";
import { setFolderLeft } from "../db/runs.js";
import { updateTable } from "../db/tables.js";
import { git, world } from "../world.kit.js";
import { folderLeft } from "./hand-edits.js";

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("what you change in a task's folder before you press Approve", () => {
  const start = async () => {
    w = world();
    updateTable(w.db, w.tableId, { checker: "me", autoMerge: true });
    const t = w.task("Menu");
    expect((await w.run(t.id, `put("menu.md", "soup\\n"); put("old.md", "x\\n");`)).state).toBe("needs_you");
    // The disk's clock runs a few milliseconds behind.
    await new Promise((r) => setTimeout(r, 50));
    return { w, id: t.id, folder: w.folder(t.id) };
  };
  const names = (branch: string | null) => git(w!.origin, "ls-tree", "-r", "--name-only", branch ?? "").split("\n").sort();

  it("goes into the pull request, and counts as what you approved", async () => {
    const { w, id, folder } = await start();
    writeFileSync(path.join(folder, "menu.md"), "soup and bread\n");
    writeFileSync(path.join(folder, "new [1].md"), "mine\n");
    writeFileSync(path.join(folder, ".env"), "A=1\n");
    rmSync(path.join(folder, "old.md"));
    const done = await w.checks.approve(id);
    expect(done).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/1" });
    expect(git(w.origin, "show", `${done.branch}:menu.md`)).toBe("soup and bread");
    expect(names(done.branch)).toEqual(["README.md", "menu.md", "new [1].md"]);
    expect(w.log(id)).toMatch(/Committed what you changed in the task's folder \(\w+\): menu\.md, /);
    expect(listChecks(w.db, id)[0]).toMatchObject({ pass: true, checker: "me", commitSha: git(w.origin, "rev-parse", done.branch ?? "") });
  });

  /** As if this file of a tool lay in the folder when the last check was made. */
  const layThere = async (id: number, folder: string, file: string) => {
    writeFileSync(path.join(folder, file), "x");
    setFolderLeft(w!.db, id, await folderLeft(folder));
  };

  it("leaves out what lay there at the last check, and names it", async () => {
    const { w, id, folder } = await start();
    await layThere(id, folder, "report.txt");
    writeFileSync(path.join(folder, "mine.md"), "mine\n");
    const done = await w.checks.approve(id);
    expect(names(done.branch)).toEqual(["README.md", "menu.md", "mine.md", "old.md"]);
    expect(w.log(id)).toMatch(/Not committed, so not in the pull request: report\.txt\./);
    expect(readFileSync(path.join(folder, "report.txt"), "utf8")).toBe("x");
  });

  it("knows a file you put there by its being new, whatever its dates say", async () => {
    const { w, id, folder } = await start();
    await layThere(id, folder, "report.txt");
    const old = new Date("2020-01-01T00:00:00Z");
    // Files from elsewhere, with the dates they had there: one alone, one in the place of another, one in the place of a tool's, and a folder moved in whole.
    copyFileSync(path.join(w.repo, "README.md"), path.join(folder, "copied.md"));
    for (const f of ["menu.md", "report.txt"]) writeFileSync(path.join(folder, f), "from elsewhere\n");
    mkdirSync(path.join(w.root, "pictures"));
    writeFileSync(path.join(w.root, "pictures", "a.svg"), "<svg/>\n");
    renameSync(path.join(w.root, "pictures"), path.join(folder, "pictures"));
    for (const f of ["copied.md", "menu.md", "report.txt", "pictures/a.svg"]) utimesSync(path.join(folder, f), old, old);
    // The last check seems to be later than every date in the folder.
    w.db.prepare("UPDATE checks SET created_at = ? WHERE task_id = ?").run(new Date(Date.now() + 3_600_000).toISOString(), id);
    const done = await w.checks.approve(id);
    expect(names(done.branch)).toEqual(["README.md", "copied.md", "menu.md", "old.md", "pictures/a.svg", "report.txt"]);
    expect(git(w.origin, "show", `${done.branch}:menu.md`)).toBe("from elsewhere");
    expect(w.log(id)).not.toMatch(/Not committed/);
  });

  it("goes by the dates for a check from before Roundtable noted what lay there", async () => {
    const { w, id, folder } = await start();
    writeFileSync(path.join(folder, "report.txt"), "x");
    setFolderLeft(w.db, id, null);
    await new Promise((r) => setTimeout(r, 50));
    w.db.prepare("UPDATE checks SET created_at = ? WHERE task_id = ?").run(new Date().toISOString(), id);
    await new Promise((r) => setTimeout(r, 50));
    copyFileSync(path.join(w.repo, "README.md"), path.join(folder, "copied.md"));
    const done = await w.checks.approve(id);
    expect(names(done.branch)).toEqual(["README.md", "copied.md", "menu.md", "old.md"]);
  });

  it("stops with git's reason when a hook refuses the commit", async () => {
    const { w, id, folder } = await start();
    writeFileSync(path.join(w.repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'menu.md: too long'\nexit 1\n", { mode: 0o755 });
    writeFileSync(path.join(folder, "menu.md"), "soup and bread\n");
    await expect(w.checks.approve(id)).rejects.toThrow(/Git refused to commit what you changed .*menu\.md: too long/s);
    expect(w.get(id).state).toBe("needs_you");
    expect(git(w.origin, "branch", "--list", "rt/*")).toBe("");
  });

  it("names no issue of the project by accident in the commit message", async () => {
    const { w, id, folder } = await start();
    w.db.prepare("UPDATE tasks SET title = 'fix #2' WHERE id = ?").run(id);
    writeFileSync(path.join(folder, "menu.md"), "soup and bread\n");
    const done = await w.checks.approve(id);
    expect(git(w.origin, "log", "-1", "--format=%s", done.branch ?? "")).toBe("rt: fix # 2");
  });
});
