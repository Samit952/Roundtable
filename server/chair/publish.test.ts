// Pushing a finished task's branch and opening its pull request, when something on the way goes wrong.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("a task whose folder was deleted", () => {
  it("gets it back from its branch when you approve", async () => {
    w = world();
    w.answers.splice(0, 1, { pass: false, problems: ["No."], feedback_for_seat: "" });
    const t = w.task("Footer");
    w.db.prepare("UPDATE tables SET max_rounds = 1").run();
    expect((await w.run(t.id, `put("footer.html", "1");`)).state).toBe("needs_you");
    rmSync(w.folder(t.id), { recursive: true, force: true });
    const done = await w.checks.approve(t.id);
    expect(done).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/1" });
    expect(git(w.origin, "show", `${done.branch}:footer.html`)).toBe("1");
    expect(readFileSync(path.join(w.folder(t.id), "footer.html"), "utf8")).toBe("1");
    expect(w.log(t.id)).toMatch(/The task's folder was gone\. Roundtable made it again from rt\/1-footer/);
  });

  it("waits in Needs you when git can't read the folder", async () => {
    w = world();
    w.answers.splice(0, 1, { pass: false, problems: ["No."], feedback_for_seat: "" });
    const t = w.task("Footer");
    w.db.prepare("UPDATE tables SET max_rounds = 1").run();
    await w.run(t.id, `put("footer.html", "1");`);
    writeFileSync(path.join(w.folder(t.id), ".git"), "gitdir: nowhere\n");
    await w.checks.approve(t.id).catch(() => undefined);
    expect(w.get(t.id)).toMatchObject({ state: "needs_you", prUrl: null });
    expect(w.log(t.id)).toMatch(/Nothing was pushed: |git can't read the task's folder/);
    expect(w.log(t.id)).not.toMatch(/nothing to merge/);
  });
});
