import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { git, world } from "../world.kit.js";
import { fetchBase, resetTracked } from "./base.js";
import { mergeOwnBranch, pushRefused } from "./remote-branch.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

/** A commit made on the website: from another clone, straight to the task's branch. */
function onGitHub(world_: NonNullable<typeof w>, branch: string, file: string, text: string): string {
  const other = path.join(world_.root, `other ${Date.now()}`);
  spawnSync("git", ["clone", "-q", "-b", branch, world_.origin, other]);
  git(other, "config", "user.name", "Web");
  git(other, "config", "user.email", "web@example.com");
  writeFileSync(path.join(other, file), text);
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "edited on GitHub");
  git(other, "push", "-q", "origin", branch);
  return git(other, "rev-parse", "HEAD");
}
const holds = (world_: NonNullable<typeof w>, t: TaskInfo, sha: string) => spawnSync("git", ["merge-base", "--is-ancestor", sha, t.branch ?? ""], { cwd: world_.origin }).status === 0;

describe("a task's branch that changed on GitHub", () => {
  it.each([["with a pull request", "me/demo"], ["without one", null]])("is merged in before the next round (%s), and the round is pushed", async (_n, github) => {
    w = world({ github });
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    const sha = onGitHub(w, first.branch ?? "", "edit.txt", "x\n");
    w.seat(`put("seen.txt", String(fs.existsSync("edit.txt"))); put("footer.html", "2\\n");`);
    await w.checks.feedback(t.id, "Again.");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(git(w.origin, "show", `${done.branch}:seen.txt`)).toBe("true");
    expect(git(w.origin, "show", `${done.branch}:footer.html`)).toBe("2");
    expect(holds(w, done, sha)).toBe(true);
  });

  it("while the seat works is merged in at the push", async () => {
    w = world();
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    w.seat(`put("footer.html", "2\\n"); fs.writeFileSync(${JSON.stringify(path.join(w.root, "started"))}, ""); while (!fs.existsSync(${JSON.stringify(path.join(w.root, "go"))})) await new Promise((r) => setTimeout(r, 20));`);
    await w.checks.feedback(t.id, "Again.");
    await vi.waitFor(() => readFileSync(path.join(w!.root, "started")), { timeout: 20_000 });
    const sha = onGitHub(w, first.branch ?? "", "edit.txt", "x\n");
    writeFileSync(path.join(w.root, "go"), "");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(holds(w, done, sha)).toBe(true);
    expect(w.log(t.id)).toMatch(/Merged the commits that were added to rt\/1-footer on GitHub/);
  });

  it("on the same lines waits in Needs you, and feedback gives the seat the conflict to fix", async () => {
    w = world({ maxRounds: 9 });
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    const sha = onGitHub(w, first.branch ?? "", "footer.html", "from GitHub\n");
    // As an earlier version left it: the round's work is committed here, not pushed.
    writeFileSync(path.join(w.folder(t.id), "footer.html"), "from the seat\n");
    git(w.folder(t.id), "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-am", "round 2");
    w.db.prepare("UPDATE tasks SET state = 'needs_you' WHERE id = ?").run(t.id);
    await expect(w.checks.approve(t.id)).rejects.toThrow(/that change the same lines \(footer\.html\)/);
    expect(w.get(t.id).state).toBe("needs_you");
    expect(w.log(t.id)).toMatch(/Couldn't push rt\/1-footer: commits were added to it on GitHub that change the same lines \(footer\.html\)\. Send feedback/);
    expect(w.log(t.id)).toMatch(/waits in Needs you for your feedback\.$/);
    expect(git(w.folder(t.id), "status", "--porcelain")).toBe("");

    w.seat(`put("footer.html", "both\\n"); put("task.md", task);`);
    await w.checks.feedback(t.id, "Keep both.");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(git(w.origin, "show", `${done.branch}:footer.html`)).toBe("both");
    expect(git(w.origin, "show", `${done.branch}:task.md`)).toMatch(/Keep both\.[\s\S]*merging origin\/rt\/1-footer into this branch[\s\S]*- footer\.html/);
    expect(holds(w, done, sha)).toBe(true);
  });

  it("with GitHub's \"Update with rebase\" is merged in too", async () => {
    w = world();
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    const other = path.join(w.root, "other");
    spawnSync("git", ["clone", "-q", w.origin, other]);
    git(other, "config", "user.name", "Web");
    git(other, "config", "user.email", "web@example.com");
    writeFileSync(path.join(other, "news.txt"), "x\n");
    git(other, "add", "-A");
    git(other, "commit", "-q", "-m", "main moved");
    git(other, "push", "-q", "origin", "main");
    git(other, "checkout", "-q", first.branch ?? "");
    git(other, "rebase", "-q", "main");
    git(other, "push", "-q", "-f", "origin", first.branch ?? "");
    const sha = git(other, "rev-parse", "HEAD");
    w.seat(`put("footer.html", "2\\n");`);
    await w.checks.feedback(t.id, "Again.");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(holds(w, done, sha)).toBe(true);
    expect(git(w.origin, "show", `${done.branch}:footer.html`)).toBe("2");
  });

  it("is known as pushed in a clone that keeps only its own branch", async () => {
    w = world();
    git(w.repo, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
    const key = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    const pushed = git(w.origin, "rev-parse", first.branch ?? "");
    w.seat(`put("k.js", "const k = '${key}';\\n");`);
    await w.checks.feedback(t.id, "Again.");
    expect((await w.settle(t.id)).state).toBe("needs_you");
    w.seat(`put("k.js", "const k = process.env.K;\\n");`);
    await w.checks.feedback(t.id, "Take it out.");
    const done = await w.settle(t.id);
    expect(done.state).toBe("review");
    expect(holds(w, done, pushed)).toBe(true);
    expect(git(w.origin, "log", "-p", done.branch ?? "")).not.toContain(key);
  });

  it("is merged in again after Roundtable took a merge of it back", async () => {
    w = world();
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    const [folder, branch] = [w.folder(t.id), first.branch ?? ""];
    const before = git(folder, "rev-parse", "HEAD");
    onGitHub(w, branch, "edit.txt", "x\n");
    // As when the check command fails with the latest base: the folder goes back to where it was.
    expect((await mergeOwnBranch(folder, branch, "origin/main")).outcome).toBe("merged");
    await resetTracked(folder, before);
    expect((await mergeOwnBranch(folder, branch, "origin/main")).outcome).toBe("merged");
    expect(git(folder, "ls-tree", "--name-only", "HEAD").split("\n")).toContain("edit.txt");
  });

  it("says why GitHub can't be reached, not git's advice below it", async () => {
    w = world();
    const t = w.task("Footer");
    const first = await w.run(t.id, `put("footer.html", "1\\n");`);
    git(w.repo, "remote", "set-url", "origin", path.join(w.root, "gone.git"));
    const { message } = await mergeOwnBranch(w.folder(t.id), first.branch ?? "", "origin/main");
    expect(message).toMatch(/^couldn't read rt\/1-footer on GitHub: .*gone\.git' does not appear to be a git repository$/);
    expect(await fetchBase(w.folder(t.id), "main")).toEqual({ error: expect.stringMatching(/does not appear to be a git repository$/) });
  });

  it("another branch of the same name is not merged in, and is left alone", async () => {
    w = world();
    git(w.origin, "branch", "rt/1-footer", "main");
    const sha = onGitHub(w, "rt/1-footer", "someone.txt", "x\n");
    const t = w.task("Footer");
    const held = await w.run(t.id, `put("footer.html", "1\\n");`);
    expect(held.state).toBe("needs_you");
    expect(w.log(t.id)).toMatch(/holds other commits that don't build on this task's work/);
    expect(git(w.origin, "rev-parse", "rt/1-footer")).toBe(sha);
  });
});

describe("the reason a push was refused", () => {
  const r = (stdout: string, stderr = "") => ({ code: 1, stdout, stderr, timedOut: false });
  it("is git's reason, with what GitHub said", () => {
    expect(pushRefused(r("To x\n!\tHEAD:refs/heads/rt/1-x\t[rejected] (fetch first)\nDone\n", "hint: Updates were rejected\nhint: see the note"))).toMatch(/^commits were added to it on GitHub just now/);
    expect(pushRefused(r("To x\n!\tHEAD:refs/heads/rt/1-x\t[remote rejected] (push declined due to repository rule violations)\n", "remote: error: GH013: Repository rule violations found\nremote: \nremote: - Commits must be signed\nerror: failed to push"))).toBe(
      "[remote rejected] (push declined due to repository rule violations)\nerror: GH013: Repository rule violations found\n- Commits must be signed",
    );
    expect(pushRefused(r("", "fatal: unable to access"))).toBe("unable to access");
  });
});
