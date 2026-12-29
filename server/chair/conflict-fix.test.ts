// When an AI can't do what it is sent back for: it is out of usage, breaks off, or is
// turned off. Real git, a scripted seat, a scripted Chair and a made-up `gh`.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { conflictTries } from "../runs/conflicts.js";
import { updateTable } from "../db/tables.js";
import { listChecks } from "../db/checks.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());

const fails = (text: string) => `console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: ${JSON.stringify(text)}, num_turns: 1 })); process.exit(1);`;

/** A task in Review whose pull request conflicts with main. */
async function conflicting(): Promise<number> {
  const id = w.task("Conflict me").id;
  expect((await w.run(id, 'put("README.md", "mine\\n");')).state).toBe("review");
  writeFileSync(path.join(w.repo, "README.md"), "theirs\n");
  git(w.repo, "commit", "-q", "-am", "other work");
  git(w.repo, "push", "-q", "origin", "main");
  w.github.mergeable = "dirty";
  return id;
}

describe("feedback on a branch you merge by hand", () => {
  it.each([["pushed to a place that isn't GitHub", true], ["in a project without a remote", false]])("%s has your main in it", async (_n, remote) => {
    w = world({ github: null });
    if (!remote) git(w.repo, "remote", "remove", "origin");
    const id = w.task("Conflict me").id;
    expect(await w.run(id, 'put("README.md", "mine\\n");')).toMatchObject({ state: "review", result: remote ? "pushed" : "local" });
    writeFileSync(path.join(w.repo, "README.md"), "theirs\n");
    git(w.repo, "commit", "-q", "-am", "other work");
    if (remote) git(w.repo, "push", "-q", "origin", "main");
    w.seat('put("asked.md", task); put("README.md", "both\\n");');
    await w.checks.feedback(id, "It conflicts with main.");
    const done = await w.settle(id);
    expect(done).toMatchObject({ state: "review", round: 2 });
    expect(git(w.repo, "show", `${done.branch}:asked.md`)).toMatch(/It conflicts with main\.[\s\S]*These files have conflict markers[\s\S]*- README\.md/);
    expect(w.log(id)).toContain(`Merged ${remote ? "origin/" : ""}main into the branch first; these files conflict: README.md.`);
    git(w.repo, "merge", "-q", done.branch ?? "");
    expect(git(w.repo, "show", "main:README.md")).toBe("both");
  });
});

describe("a conflict with what was added to the branch on GitHub", () => {
  it("that the seat leaves open waits in Needs you, since GitHub sees no conflict", async () => {
    w = world({ maxRounds: 1 });
    w.answers.push({ pass: false, problems: ["Not yet"], feedback_for_seat: "More." });
    const id = w.task("Edited there").id;
    const branch = (await w.run(id, 'put("README.md", "one\\n");')).branch ?? "";
    w.seat('put("README.md", "two\\n");');
    await w.checks.feedback(id, "Change it.");
    expect((await w.settle(id)).state).toBe("needs_you");
    const web = path.join(w.root, "web");
    git(w.root, "clone", "-q", "-b", branch, w.origin, web);
    for (const [k, v] of [["user.name", "Web"], ["user.email", "web@example.com"]] as const) git(web, "config", k, v);
    writeFileSync(path.join(web, "README.md"), "web\n");
    git(web, "commit", "-q", "-am", "edited on the website");
    git(web, "push", "-q");

    w.seat("");
    await w.checks.feedback(id, "Now both.");
    expect(await w.settle(id)).toMatchObject({ state: "needs_you" });
    expect(w.log(id)).toMatch(/conflict markers are still in README\.md, so the merge isn't done/);
    expect(w.log(id)).not.toMatch(/at its next look at the pull request/);
    w.answers.push({ pass: true, problems: [], feedback_for_seat: "" });
    w.seat('put("README.md", "both\\n");');
    await w.checks.feedback(id, "Finish it.");
    expect(await w.settle(id)).toMatchObject({ state: "review" });
    expect(git(w.origin, "show", `${branch}:README.md`)).toBe("both");
  });
});

describe("a conflict fix that broke off", () => {
  it("at the usage limit waits for the reset, and is no try", async () => {
    w = world();
    const usage = new UsageService(w.db, w.bus, { readAgy: () => Promise.resolve(null), codexSessionsDir: null });
    const limits = new LimitService(w.db, w.bus, usage, { intervalMs: 0 });
    w.runs.setLimitHook((taskId, seat, text) => limits.runFailed(taskId, seat, text));
    const id = await conflicting();
    w.seat(fails("You've hit your session limit"));
    await w.checks.tick();
    expect(await w.settle(id)).toMatchObject({ state: "waiting_for_limit", queued: true });
    expect(w.log(id)).toMatch(/Claude Code hit its usage limit/);
    expect(w.log(id)).not.toMatch(/finished, but conflict markers/);
    expect(conflictTries(w.db, id)).toBe(0);

    // Back again: the same conflict is fixed, checked and pushed.
    limits.setOut("claude", null);
    expect(w.get(id).state).toBe("todo");
    const done = await w.run(id, 'put("asked.md", task); put("README.md", "both\\n");');
    expect(done.state).toBe("review");
    expect(git(w.folder(id), "show", "HEAD:asked.md")).toMatch(/These files have conflict markers[\s\S]*- README\.md/);
    expect(git(w.origin, "show", `${done.branch}:README.md`)).toBe("both");
    // It passed its check, so a next conflict starts from none.
    expect(conflictTries(w.db, id)).toBe(0);
  });

  it("with an error is a failed run", async () => {
    w = world();
    const id = await conflicting();
    w.seat(fails("Something broke"));
    await w.checks.tick();
    expect((await w.settle(id)).state).toBe("failed");
    expect(w.log(id)).toMatch(/reported an error/);
    expect(conflictTries(w.db, id)).toBe(0);
  });
});

describe("an AI that is turned off", () => {
  const seats = (on: boolean) => updateTable(w.db, w.tableId, { seats: [{ seat: "claude", role: "", enabled: on }] });

  it("costs a conflict no try, and is sent it once it is on again", async () => {
    w = world();
    const id = await conflicting();
    const before = w.get(id);
    seats(false);
    for (let i = 0; i < 3; i++) await w.checks.tick();
    expect(w.get(id)).toMatchObject({ state: "review", round: before.round });
    expect(conflictTries(w.db, id)).toBe(0);
    expect(w.log(id).match(/can't start on it: That seat is turned off/g)).toHaveLength(1);
    expect(git(w.folder(id), "status", "--porcelain")).toBe("");
    seats(true);
    w.seat('put("README.md", "both\\n");');
    await w.checks.tick();
    const done = await w.settle(id);
    expect(git(w.origin, "show", `${done.branch}:README.md`)).toBe("both");
  });

  it("leaves a task as it was when you send feedback", async () => {
    w = world();
    const id = w.task("Not now").id;
    const before = await w.run(id, 'put("a.txt", "a");');
    const checks = listChecks(w.db, id);
    seats(false);
    for (let i = 0; i < 3; i++) await expect(w.checks.feedback(id, "Make it blue")).rejects.toThrow(/turned off/);
    expect(w.get(id)).toMatchObject({ state: "review", round: before.round });
    expect(listChecks(w.db, id)).toEqual(checks);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM run_outcomes WHERE result = 'user_rejected'").get()).toEqual({ n: 0 });
  });
});
