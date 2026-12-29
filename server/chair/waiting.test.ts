// A task that set a file aside for another one (A12 "File waiting"), and what counts as a round.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCheck, failedRounds, listChecks } from "../db/checks.js";
import { listRuns } from "../db/runs.js";
import { git, world } from "../world.kit.js";
import { waitFeedback } from "./check.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());

const FAIL = { pass: false, problems: ["Not yet"], feedback_for_seat: "Do more." };
const PASS = { pass: true, problems: [], feedback_for_seat: "" };
/** The seat's last words: it leaves this file to another task. */
const asks = (file: string, more = "") => `${more}
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Did the rest.\\n\\n## Waiting on files\\n- ${file}: add my line", num_turns: 1, session_id: "s1" }));
process.exit(0);`;
const taskFile = (id: number) => readFileSync(path.join(w.folder(id), ".roundtable", "TASK.md"), "utf8");
/** Merges a task's branch into main on "GitHub", or in the project's own folder. */
const mergeOnline = (id: number) => git(w.origin, "update-ref", "refs/heads/main", `refs/heads/${w.get(id).branch}`);
const moveToDone = (id: number) => w.db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(id);

describe("a file left to another task", () => {
  it("comes back at once when that task was merged while the seat worked", async () => {
    w = world({ files: { "shared.txt": "one\n" } });
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "one\\nowner\\n");`);
    // The owner is merged in the middle of the other run.
    const script = `const second = task.includes("## Feedback");
if (!second) { put("b.txt", "b"); while (!fs.existsSync(${JSON.stringify(path.join(w.root, "go"))})) await new Promise((r) => setTimeout(r, 20)); ${asks("shared.txt")} }
put("saw.txt", fs.readFileSync("shared.txt", "utf8")); put("shared.txt", fs.readFileSync("shared.txt", "utf8") + "waiter\\n");`;
    w.seat(script);
    w.starter.start(b.id);
    await vi.waitFor(() => expect(existsSync(path.join(w.folder(b.id), "b.txt"))).toBe(true), { timeout: 20_000 });
    mergeOnline(a.id);
    moveToDone(a.id);
    writeFileSync(path.join(w.root, "go"), "");
    const done = await w.settle(b.id);
    expect(done).toMatchObject({ state: "review", dependsOn: [] });
    expect(git(w.origin, "show", `${done.branch}:shared.txt`)).toBe("one\nowner\nwaiter");
    expect(w.log(b.id)).toMatch(/set aside shared\.txt, and the work it waited for was merged meanwhile/);
    expect(w.asked).toHaveLength(2);
  });

  it("is there too when the folder was deleted meanwhile", async () => {
    w = world({ files: { "shared.txt": "one\n" } });
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "one\\nowner\\n");`);
    await w.run(b.id, `if (!task.includes("## Feedback")) { put("b.txt", "b"); ${asks("shared.txt")} } put("saw.txt", fs.readFileSync("shared.txt", "utf8") + task);`);
    rmSync(w.folder(b.id), { recursive: true, force: true });
    mergeOnline(a.id);
    moveToDone(a.id);
    await w.checks.tick();
    w.starter.start(b.id);
    const done = await w.settle(b.id);
    expect(git(w.origin, "show", `${done.branch}:saw.txt`)).toMatch(/^one\nowner\n[\s\S]*is merged now, and Roundtable merged main into your branch/);
    expect(git(w.origin, "show", `${done.branch}:b.txt`)).toBe("b");
  });

  it("is said to be there only when it is", async () => {
    w = world({ files: { "shared.txt": "one\n" } });
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "one\\nowner\\n");`);
    expect(await w.run(b.id, asks("shared.txt", `put("b.txt", "b");`))).toMatchObject({ state: "todo", dependsOn: [a.id] });
    expect(listChecks(w.db, b.id)[0]?.feedback).toContain("isn't in your branch yet");
    // Moved to Done by hand, and never merged.
    moveToDone(a.id);
    await w.checks.tick();
    expect(w.get(b.id)).toMatchObject({ state: "todo", queued: true });
    const note = listChecks(w.db, b.id)[0]?.feedback ?? "";
    expect(note).toContain(`Task ${a.id} is done, but main has no new change in these files`);
    expect(note).toContain("- shared.txt: add my line");
    expect(note).not.toContain("that work is here");
  });

  it("waits on while GitHub can't be reached, and says so once", async () => {
    w = world({ files: { "shared.txt": "one\n" } });
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "one\\nowner\\n");`);
    await w.run(b.id, asks("shared.txt"));
    mergeOnline(a.id);
    moveToDone(a.id);
    git(w.repo, "remote", "set-url", "origin", `${w.origin}-away`);
    await w.checks.tick();
    await w.checks.tick();
    expect(w.get(b.id)).toMatchObject({ state: "todo", queued: false });
    expect(w.log(b.id).match(/couldn't get it from GitHub/g)).toHaveLength(1);
    git(w.repo, "remote", "set-url", "origin", w.origin);
    await w.checks.tick();
    expect(w.get(b.id)).toMatchObject({ state: "todo", queued: true });
    expect(listChecks(w.db, b.id)[0]?.feedback).toContain(`Task ${a.id} is merged now, and Roundtable merged main into your branch, so that work is here.`);
    await w.run(b.id, `put("c.txt", "c");`);
    expect(taskFile(b.id)).toContain("so that work is here");
  });

  it("comes from the local main branch in a project with no remote", async () => {
    w = world({ files: { "shared.txt": "one\n" }, github: null });
    git(w.repo, "remote", "remove", "origin");
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "one\\nowner\\n");`);
    await w.run(b.id, asks("shared.txt", `put("b.txt", "b");`));
    git(w.repo, "merge", "-q", w.get(a.id).branch ?? "");
    moveToDone(a.id);
    await w.checks.tick();
    expect(w.get(b.id).queued).toBe(true);
    expect(readFileSync(path.join(w.folder(b.id), "shared.txt"), "utf8")).toBe("one\nowner\n");
    expect(listChecks(w.db, b.id)[0]?.feedback).toContain("so that work is here");
  });

  it("isn't waited for when that would close a circle of three", async () => {
    w = world({ files: { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" } });
    const [a, b, c] = [w.task("A"), w.task("B"), w.task("C")];
    // Each has changed its own file; now each asks for the next one's.
    for (const [t, f] of [[a, "a"], [b, "b"], [c, "c"]] as const) {
      await w.run(t.id, `put("${f}.txt", "new");`);
      w.db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(t.id);
    }
    expect((await w.run(a.id, asks("b.txt"))).dependsOn).toEqual([b.id]);
    expect((await w.run(b.id, asks("c.txt"))).dependsOn).toEqual([c.id]);
    const last = await w.run(c.id, asks("a.txt"));
    expect(last).toMatchObject({ state: "review", dependsOn: [] });
    expect(w.log(c.id)).toMatch(new RegExp(`task ${a.id} waits for this one, so waiting would never end`));
  });
});

describe("the rounds a table allows", () => {
  it("are the ones that failed a check, not a wait, a conflict or your feedback", async () => {
    w = world({ maxRounds: 2 });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Waited first");
    createCheck(w.db, { taskId: t.id, runId: null, round: 1, checker: "chair", pass: false, feedback: waitFeedback({ owners: [9], baseBranch: "main", waits: [{ path: "x", need: "y" }], now: "here" }) });
    createCheck(w.db, { taskId: t.id, runId: null, round: 1, checker: "me", source: "user", pass: false, feedback: "Shorter" });
    w.db.prepare("UPDATE tasks SET round = 2 WHERE id = ?").run(t.id);
    // The first failed check, in round 2: it goes back, and the second one passes.
    expect(await w.run(t.id, `put("a.txt", task);`)).toMatchObject({ state: "review", round: 3 });
    expect(failedRounds(w.db, t.id)).toBe(0);
  });

  it("still end after that many failed checks", async () => {
    w = world({ maxRounds: 2 });
    w.answers.splice(0, 1, FAIL);
    const t = w.task("Never passes");
    expect(await w.run(t.id, `put("a.txt", task);`)).toMatchObject({ state: "needs_you", round: 2 });
    // Feedback after that gets one more check, and then it is your call again.
    await w.checks.feedback(t.id, "Again");
    expect(await w.settle(t.id)).toMatchObject({ state: "needs_you", round: 3 });
    expect(listRuns(w.db, t.id)).toHaveLength(3);
    expect(w.log(t.id)).toMatch(/That was round 2 of 2, so it stops here/);
  });
});
