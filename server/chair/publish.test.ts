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

describe("a push that is refused", () => {
  const GITHUB = `#!/bin/sh
cat >&2 <<'X'
error: GH013: Repository rule violations found for refs/heads/rt/1-pay.

- GITHUB PUSH PROTECTION
  -----------------------------------------
    - Push cannot contain secrets
      -- Stripe API Key ------------
       locations:
         - commit: 5c71ce3
           path: src/pay.ts:3
X
exit 1
`;
  it.each([
    ["GitHub", (x: NonNullable<typeof w>) => path.join(x.origin, "hooks", "pre-receive"), GITHUB, ["pre-receive hook declined", "GH013", "Push cannot contain secrets", "path: src/pay.ts:3"]],
    ["your own hook", (x: NonNullable<typeof w>) => path.join(x.repo, ".git", "hooks", "pre-push"), "#!/bin/sh\necho 'Tests failed: 2 of 30 (login.test.ts)'\nexit 1\n", ["Tests failed: 2 of 30 (login.test.ts)"]],
  ])("by %s says why, in the log and as the answer to Approve", async (_n, hook, script, wanted) => {
    w = world();
    writeFileSync(hook(w), script, { mode: 0o755 });
    const t = w.task("Pay");
    expect((await w.run(t.id, `put("src/pay.ts", "x");`)).state).toBe("needs_you");
    for (const text of wanted) expect(w.log(t.id)).toContain(text);
    expect(w.log(t.id)).not.toMatch(/failed to push some refs/);
    // Approve tries again, and its answer is the reason.
    await expect(w.checks.approve(t.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining(wanted[0] ?? "") as string });
    expect(w.get(t.id).state).toBe("needs_you");
    rmSync(hook(w));
    expect((await w.checks.approve(t.id)).state).toBe("review");
  });
});
