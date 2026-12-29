import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

/** A base branch with one commit more than main, in the project and on "GitHub". */
function onBranch(name: string, o: { remote: boolean }) {
  w = world({ github: o.remote ? "me/demo" : null });
  writeFileSync(path.join(w.repo, "newer.txt"), "x\n");
  git(w.repo, "add", "-A");
  git(w.repo, "commit", "-q", "-m", "newer");
  git(w.repo, "update-ref", `refs/heads/${name}`, "HEAD");
  if (o.remote) git(w.repo, "push", "-q", "origin", `refs/heads/${name}:refs/heads/${name}`);
  else git(w.repo, "remote", "remove", "origin");
  git(w.repo, "reset", "-q", "--hard", "HEAD~1");
  w.db.prepare("UPDATE tables SET base_branch = ?").run(name);
  return w;
}

describe("a base branch whose name means something else to git too", () => {
  for (const remote of [true, false]) {
    it(`starts tasks from the branch, not from a tag of that name${remote ? "" : ", without a remote"}`, async () => {
      const w = onBranch("v2", { remote });
      git(w.repo, "tag", "v2", "main");
      if (remote) git(w.repo, "push", "-q", "origin", "refs/tags/v2");
      const t = w.task("Footer");
      expect(await w.run(t.id, `put("a.js", "1");`)).toMatchObject({ state: "review", result: remote ? "pr" : "local" });
      expect(git(w.folder(t.id), "ls-files").split("\n")).toEqual(["README.md", "a.js", "newer.txt"]);
      expect(w.log(t.id)).toContain(`Made branch rt/1-footer from ${remote ? "origin/" : ""}v2.`);
      expect(w.log(t.id)).toContain("has 1 new commit.");
      expect(w.asked[0]).not.toContain("newer.txt");
    });

    it(`never takes the name for an option${remote ? "" : ", without a remote"}`, async () => {
      const w = onBranch("--lock", { remote });
      const t = w.task("Footer");
      await w.run(t.id, `put("a.js", "1");`);
      expect(git(w.folder(t.id), "ls-files").split("\n")).toEqual(["README.md", "a.js", "newer.txt"]);
    });
  }
});
