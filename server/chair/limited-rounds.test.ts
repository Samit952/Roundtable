// Later rounds of a task whose AI is out of usage: they wait like a first round does,
// and start with their feedback, session and round number once the AI is back.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listChecks } from "../db/checks.js";
import { listRuns } from "../db/runs.js";
import { updateTable } from "../db/tables.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
/** The seat notes the session it resumes and changes a file; its TASK.md stays in the folder. */
const WORK = 'put("work-" + Date.now() + ".txt", "x"); put("resumed.txt", process.argv.includes("--resume") ? "yes" : "no");';
const taskFile = (id: number) => readFileSync(path.join(w.folder(id), ".roundtable", "TASK.md"), "utf8");
const resumed = (id: number) => readFileSync(path.join(w.folder(id), "resumed.txt"), "utf8");
const LIMITED = 'console.log(JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "You\'ve hit your session limit", session_id: "s1" })); process.exit(1);';
const FAIL = { pass: false, problems: ["The title is wrong"], feedback_for_seat: "Fix the title." };
const PASS = { pass: true, problems: [], feedback_for_seat: "" };

describe("the next round of an AI that is out of usage", () => {
  it("after a failed check waits, and goes on where it was once the AI is back", async () => {
    w = world();
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Footer");
    w.seat(WORK);
    w.starter.start(t.id);
    // You save the rest for yourself while the first round is still going.
    w.limits.setOut("claude", inHours(3));
    expect(await w.settle(t.id)).toMatchObject({ state: "waiting_for_limit", queued: true, round: 2, seat: "claude" });
    expect(listRuns(w.db, t.id)).toHaveLength(1);
    expect(w.log(t.id)).toMatch(/Claude Code is out of usage until .* The task waits in Waiting for limit\./);

    w.limits.setOut("claude", null);
    expect(w.get(t.id)).toMatchObject({ state: "todo", queued: true });
    w.starter.start(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 2 });
    expect(taskFile(t.id)).toContain("Fix the title.");
    expect(resumed(t.id)).toBe("yes");
    const [second, first] = listRuns(w.db, t.id);
    expect(second?.round).toBe(2);
    expect(second?.routeWhy).toContain("The check failed last round");
    expect([first?.model, first?.effort]).not.toEqual([second?.model, second?.effort]);
  });

  it("keeps your feedback", async () => {
    w = world();
    const t = w.task("Footer");
    expect(await w.run(t.id, WORK)).toMatchObject({ state: "review" });
    w.limits.setOut("claude", inHours(3));
    expect(await w.checks.feedback(t.id, "Make it blue")).toMatchObject({ state: "waiting_for_limit", round: 2 });
    expect(listRuns(w.db, t.id)).toHaveLength(1);
    w.limits.setOut("claude", null);
    w.starter.start(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 2 });
    expect(taskFile(t.id)).toContain("Make it blue");
    expect(resumed(t.id)).toBe("yes");
    expect(listRuns(w.db, t.id)[0]?.routeWhy).toBe("The same model and effort as the last run, with your feedback.");
  });

  it("a raised round keeps its effort after a limit, and so does the conflict fix after it", async () => {
    w = world({ files: { "app.txt": "one\n" } });
    w.answers.splice(0, 1, FAIL, FAIL, PASS, PASS);
    w.runs.setLimitHook((taskId, s, text) => w.limits.runFailed(taskId, s, text));
    const t = w.task("Footer");
    w.seat(`put("app.txt", "two\\n"); if (process.argv.includes("--resume")) { ${LIMITED} }`);
    w.starter.start(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "waiting_for_limit", round: 2 });
    w.limits.setOut("claude", null);
    expect(await w.run(t.id, `put("app.txt", "again" + Date.now());`)).toMatchObject({ state: "review", round: 3 });

    writeFileSync(path.join(w.repo, "app.txt"), "three\n");
    git(w.repo, "commit", "-qam", "three");
    git(w.repo, "push", "-q", "origin", "main");
    w.github.mergeable = "dirty";
    w.seat(`put("app.txt", "both\\n");`);
    await w.checks.tick();
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 4 });
    const picks = listRuns(w.db, t.id).reverse().map((r) => `${r.model} ${r.effort}`);
    expect(picks).toEqual(["sonnet low", "sonnet medium", "sonnet medium", "sonnet high", "sonnet high"]);
  });

  it("asks again the next time, after you chose Wait for this one", async () => {
    w = world();
    const t = w.task("Footer");
    w.limits.setOut("claude", inHours(3));
    expect(() => w.starter.start(t.id)).toThrow(/out of usage/);
    w.limits.chooseWait(t.id);
    expect(w.get(t.id).limitFallback).toBe("wait");
    w.limits.setOut("claude", null);
    expect(await w.run(t.id, WORK)).toMatchObject({ state: "review", limitFallback: null });
  });

  it("keeps a conflict to fix, with the merge open in the task's folder", async () => {
    w = world({ files: { "app.txt": "one\n" } });
    const t = w.task("Two");
    expect(await w.run(t.id, `put("app.txt", "two\\n");`)).toMatchObject({ state: "review" });
    writeFileSync(path.join(w.repo, "app.txt"), "three\n");
    git(w.repo, "commit", "-qam", "three");
    git(w.repo, "push", "-q", "origin", "main");
    w.github.mergeable = "dirty";
    w.limits.setOut("claude", inHours(3));
    await w.checks.tick();
    expect(w.get(t.id)).toMatchObject({ state: "waiting_for_limit", round: 2 });
    expect(w.log(t.id)).not.toContain("Couldn't start the fix");
    w.limits.setOut("claude", null);
    w.seat(`put("app.txt", "both\\n");`);
    w.starter.start(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 2 });
    expect(taskFile(t.id)).toContain("app.txt");
    expect(readFileSync(path.join(w.folder(t.id), "app.txt"), "utf8")).toBe("both\n");
  });

  it("follows Move it: another AI takes the round over with everything that was asked", async () => {
    w = world();
    updateTable(w.db, w.tableId, { limitFallback: "move" });
    const t = w.task("Footer");
    expect(await w.run(t.id, WORK)).toMatchObject({ state: "review" });
    w.limits.setOut("claude", inHours(3));
    w.limits.setOut("agy", inHours(3));
    await w.checks.feedback(t.id, "Make it blue").catch(() => undefined);
    await w.settle(t.id);
    // Codex isn't there in this world, so its run fails; that it was asked is the point.
    expect(listRuns(w.db, t.id)[0]).toMatchObject({ seat: "codex", round: 2 });
    expect(taskFile(t.id)).toContain("Make it blue");
  });
});

describe("feedback for an AI that can't run", () => {
  it("is refused before anything is saved, so your words stay in the box", async () => {
    w = world();
    const t = w.task("Footer");
    expect(await w.run(t.id, WORK)).toMatchObject({ state: "review" });
    const before = listChecks(w.db, t.id).length;
    w.found.claude = { status: "signed-out", fix: "claude auth login", fixIsCommand: true };
    await w.setup.look();
    await expect(w.checks.feedback(t.id, "Make it blue")).rejects.toThrow("Claude Code isn't signed in. Run this in a terminal: claude auth login");
    expect(w.get(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(listChecks(w.db, t.id)).toHaveLength(before);
    // You signed in meanwhile: it looks again instead of going by what it knew.
    delete w.found.claude;
    await w.checks.feedback(t.id, "Make it blue");
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 2 });
  });
});
