// What stays of a task once its pull request is merged.
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectFolder } from "./repo.js";
import { findMoved } from "./moved.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => (vi.restoreAllMocks(), w.close()));

/** Merges a task's pull request on "GitHub" the way it usually does: squashed into one commit, and the branch deleted. */
function squash(id: number): void {
  const pr = w.prs.find((p) => p.head === w.get(id).branch);
  if (!pr) throw new Error("no pull request");
  pr.sha = git(w.origin, "rev-parse", pr.head);
  const base = git(w.origin, "rev-parse", "main");
  git(w.origin, "update-ref", "refs/heads/main", git(w.origin, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit-tree", `${pr.head}^{tree}`, "-p", base, "-m", pr.title));
  git(w.origin, "update-ref", "-d", `refs/heads/${pr.head}`);
  pr.merged = true;
  pr.state = "closed";
}
const branches = () => git(w.repo, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");

describe("a merged task's branch", () => {
  it("leaves your branch list, and comes back when the task starts again", async () => {
    w = world();
    const t = await w.run(w.task("Footer").id, `put("a.js", "1");`);
    const tip = git(w.repo, "rev-parse", t.branch ?? "");
    squash(t.id);
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("done");
    expect(branches()).toEqual(["main"]);
    // Nothing of it is lost.
    expect(git(w.repo, "rev-parse", `refs/roundtable/done/${t.branch ?? ""}`)).toBe(tip);

    w.db.prepare("UPDATE tasks SET state = 'todo' WHERE id = ?").run(t.id);
    const again = await w.run(t.id, `put("b.js", "2");`);
    expect(again.branch).toBe(t.branch);
    expect(git(w.folder(t.id), "ls-files").split("\n")).toEqual(["README.md", "a.js", "b.js"]);
    expect(git(w.repo, "for-each-ref", "refs/roundtable")).toBe("");
  });

  it("stays while it holds a commit the pull request doesn't, or is open in your folder", async () => {
    w = world();
    const more = await w.run(w.task("More").id, `put("a.js", "1");`);
    const open = await w.run(w.task("Open").id, `put("b.js", "1");`);
    git(w.folder(more.id), "commit", "-q", "--allow-empty", "-m", "not pushed");
    git(w.folder(open.id), "checkout", "-q", "--detach");
    git(w.repo, "checkout", "-q", open.branch ?? "");
    git(w.repo, "branch", "mine");
    squash(more.id);
    w.prs.forEach((p) => (p.merged = true));
    await w.checks.tick();
    expect([w.get(more.id).state, w.get(open.id).state]).toEqual(["done", "done"]);
    expect(branches()).toEqual(["main", "mine", more.branch, open.branch].sort());
  });

  it("still shows that a moved folder is this project", async () => {
    w = world();
    const t = await w.run(w.task("Footer").id, `put("a.js", "1");`);
    squash(t.id);
    await w.checks.tick();
    expect(branches()).toEqual(["main"]);
    renameSync(w.repo, `${w.repo} moved`);
    const found = await inspectFolder(`${w.repo} moved`);
    expect(found.kind === "repo" && (await findMoved(w.db, found.info))?.id).toBe(w.tableId);
  });
});

describe("a merged task's folder that couldn't be removed", () => {
  it("is removed at a later look, and work that isn't committed stays", async () => {
    w = world();
    const t = await w.run(w.task("Footer").id, `put("a.js", "1");`);
    const u = await w.run(w.task("Header").id, `put("b.js", "1");`);
    const [folder, mine] = [w.folder(t.id), w.folder(u.id)];
    git(w.repo, "worktree", "lock", folder);
    writeFileSync(path.join(mine, "notes.txt"), "only here");
    // Left by an earlier try.
    mkdirSync(path.join(path.dirname(folder), "task-9-gone-1", "node_modules"), { recursive: true });
    squash(t.id);
    squash(u.id);
    await w.checks.tick();
    expect(w.log(t.id)).toContain("Couldn't remove the worktree");
    git(w.repo, "worktree", "unlock", folder);
    await w.checks.tick();
    expect(existsSync(folder)).toBe(true);

    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 2 * 60 * 60_000);
    await w.checks.tick();
    expect(readdirSync(path.dirname(folder))).toEqual([path.basename(mine)]);
    expect(w.log(t.id)).toContain("Removed the task's folder, which couldn't be removed before.");
    expect(w.log(u.id).split("never committed")).toHaveLength(2);
    expect(branches()).toEqual(["main", u.branch]);
  });
});
