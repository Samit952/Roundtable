// Checks that go on by themselves: after a restart, when the Chair is back from a usage
// limit, and for a task whose blocker is gone. And what your Approve counts for.
import { afterEach, describe, expect, it, vi } from "vitest";
import { listChecks } from "../db/checks.js";
import { getPlan, latestMessages } from "../db/plans.js";
import { createTask, deleteTask, updateTask } from "../db/tasks.js";
import { updateTable } from "../db/tables.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { git, world } from "../world.kit.js";
import { Chair } from "./chair.js";
import { CheckLoop } from "./check.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());
const again = () => {
  const loop = new CheckLoop(w.db, w.bus, w.runs, { dataDir: w.dataDir, call: w.call, gh: null });
  loop.attach(w.starter);
  return loop;
};

describe("a check cut off by a restart", () => {
  it("starts again by itself, once", async () => {
    w = world();
    const id = w.task("Cut off").id;
    await w.run(id, 'put("a.txt", "a");');
    const runId = w.get(id).runId ?? 0;
    const cut = () => {
      w.db.prepare("DELETE FROM checks WHERE task_id = ?").run(id);
      w.db.prepare("UPDATE tasks SET state = 'checking' WHERE id = ?").run(id);
      return again();
    };
    const first = cut();
    expect(first.recover()).toBe(0);
    expect(w.get(id).state).toBe("checking");
    expect(first.resumeChecks()).toBe(1);
    await first.whenDone(id);
    expect(w.get(id).state).toBe("review");
    expect(listChecks(w.db, id)[0]).toMatchObject({ runId, pass: true });
    expect(w.log(id)).toMatch(/stopped while checking this, so the check starts again/);

    const second = cut();
    expect(second.recover()).toBe(1);
    expect(second.resumeChecks()).toBe(0);
    expect(w.get(id).state).toBe("needs_you");
    // The card has a button for each way on that the log names.
    expect(w.log(id)).toContain("Look it over: Approve, check it again, or send feedback.");
    await second.commitAndCheck(id);
    await second.whenDone(id);
    expect(w.get(id).state).toBe("review");
  });

  it("can be made again when it broke", async () => {
    w = world();
    let broken = true;
    const loop = new CheckLoop(w.db, w.bus, w.runs, { dataDir: w.dataDir, call: (r) => (broken ? Promise.reject(new Error("no room left")) : w.call(r)), gh: null });
    loop.attach(w.starter);
    const id = w.task("Broke").id;
    await w.run(id, 'put("a.txt", "a");');
    await loop.whenDone(id);
    expect(w.get(id).state).toBe("needs_you");
    expect(listChecks(w.db, id)[0]).toMatchObject({ runId: w.get(id).runId, pass: null, error: "The check broke: no room left" });
    broken = false;
    await loop.commitAndCheck(id);
    await loop.whenDone(id);
    expect(w.get(id).state).toBe("review");
  });

  it("asks the Chair nothing when the work had passed, and leaves a check you stopped", async () => {
    w = world({ checkCommand: 'node -e "setTimeout(() => {}, 20000)"' });
    const id = w.task("Stopped").id;
    w.seat('put("a.txt", "a");');
    w.starter.start(id);
    while (!w.checks.isChecking(id) || !w.log(id).includes("Running the check command")) await new Promise((r) => setTimeout(r, 20));
    w.checks.stop(id);
    // Closed before the stop was through.
    w.db.prepare("UPDATE tasks SET state = 'checking' WHERE id = ?").run(id);
    expect(again().recover()).toBe(1);
    await w.checks.whenDone(id);

    updateTable(w.db, w.tableId, { checkCommand: null });
    const passed = w.task("Passed").id;
    await w.run(passed, 'put("b.txt", "b");');
    const asked = w.asked.length;
    w.db.prepare("UPDATE tasks SET state = 'checking' WHERE id = ?").run(passed);
    const loop = again();
    loop.recover();
    loop.resumeChecks();
    await loop.whenDone(passed);
    expect(w.get(passed).state).toBe("review");
    expect(w.asked).toHaveLength(asked);
  });
});

describe("a Chair that is out of usage", () => {
  const withLimits = () => {
    const usage = new UsageService(w.db, w.bus, { readAgy: () => Promise.resolve(null), codexSessionsDir: null });
    const limits = new LimitService(w.db, w.bus, usage, { intervalMs: 0 });
    w.checks.setLimits(limits);
    return { usage, limits };
  };

  it("checks the finished work once it is back", async () => {
    w = world();
    const { limits } = withLimits();
    // Another AI than the ones at work.
    updateTable(w.db, w.tableId, { chairSeat: "codex" });
    const [a, b, c] = [w.task("A").id, w.task("B").id, w.task("C").id];
    w.chair.error = "Codex reported an error: You've hit your usage limit.";
    expect((await w.run(a, 'put("a.txt", "a");')).state).toBe("needs_you");
    expect(w.asked).toHaveLength(1);
    // Known to be out now, so it isn't asked for the next ones.
    for (const id of [b, c]) expect((await w.run(id, `put("${id}.txt", "x");`)).state).toBe("needs_you");
    expect(w.asked).toHaveLength(1);
    expect(listChecks(w.db, b)[0]?.error).toMatch(/^The Chair \(Codex CLI\) is out of usage until .* Roundtable checks this by itself once it's back\.$/);
    await w.checks.tick();
    expect(w.get(a).state).toBe("needs_you");
    // You can decide without it.
    expect((await w.checks.approve(c)).state).toBe("review");

    w.chair.error = null;
    limits.setOut("codex", null);
    await w.checks.tick();
    for (const id of [a, b]) expect((await w.settle(id)).state).toBe("review");
    expect(w.asked).toHaveLength(3);
  });

  it("says when to ask again for a plan, and its AI is marked out", async () => {
    w = world();
    const { usage, limits } = withLimits();
    const chair = new Chair(w.db, w.bus, { dataDir: w.dataDir, usage, limits, call: w.call });
    w.chair.error = "You've hit your session limit";
    const { plan } = chair.ask(w.tableId, "One");
    await chair.whenDone(plan?.id ?? 0);
    expect(getPlan(w.db, plan?.id ?? 0)).toMatchObject({ status: "failed", error: expect.stringMatching(/Claude Code hit its usage limit\. Out until .* Ask again then, or pick another Chair/) as string });
    expect(limits.out("claude")).not.toBeNull();
  });

  it("can be asked again by hand when it failed for another reason", async () => {
    w = world();
    const id = w.task("Slow Chair").id;
    w.chair.error = "The Chair took longer than 180 seconds, so Roundtable stopped it.";
    expect((await w.run(id, 'put("a.txt", "a");')).state).toBe("needs_you");
    w.chair.error = null;
    expect((await w.checks.commitAndCheck(id)).state).toBe("checking");
    expect((await w.settle(id)).state).toBe("review");
  });
});

describe("Approve", () => {
  it("counts as a passed check of the commit it was given for", async () => {
    const command = `node -e "process.exit(fs.existsSync('a.txt') ? 1 : 0)"`;
    w = world({ maxRounds: 1, checkCommand: command });
    w.answers.splice(0, 1, { pass: false, problems: ["Not nice"], feedback_for_seat: "Do better" });
    const id = w.task("Good enough").id;
    expect((await w.run(id, 'put("a.txt", "a");')).state).toBe("needs_you");
    expect((await w.checks.approve(id)).state).toBe("review");
    const [mine, chairs] = listChecks(w.db, id);
    expect(mine).toMatchObject({ checker: "me", pass: true, commandPassed: false, commitSha: git(w.folder(id), "rev-parse", "HEAD") });
    expect(mine?.command).toBe(command);
    expect(chairs).toMatchObject({ checker: "chair", pass: false });
    updateTable(w.db, w.tableId, { autoMerge: true });
    await w.checks.tick();
    expect(w.log(id)).not.toMatch(/last check didn't pass/);
  });
});

describe("a task that waits for another one's file", () => {
  const waits = 'if (!task.includes("Finish what you set aside")) { put("mine.txt", "x"); console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.\\n\\n## Waiting on files\\n- nav.txt: add a link", num_turns: 1 })); process.exit(0); } put("asked.md", task);';

  it("picks up by itself when that one is deleted or taken off, and isn't told that it was merged", async () => {
    for (const how of ["deleted", "taken off"]) {
      w = world();
      const other = w.task("Other").id;
      await w.run(other, 'put("nav.txt", "nav");');
      const id = w.task("Waits").id;
      expect(await w.run(id, waits)).toMatchObject({ state: "todo", queued: false, dependsOn: [other] });
      await w.checks.tick();
      expect(w.get(id).queued).toBe(false);
      if (how === "deleted") deleteTask(w.db, other);
      else updateTask(w.db, id, { dependsOn: [] });
      await w.checks.tick();
      expect(w.get(id).queued).toBe(true);
      w.starter.start(id);
      await w.settle(id);
      const told = git(w.folder(id), "show", "HEAD:asked.md");
      expect(told).toMatch(new RegExp(`Task ${other} was deleted, or you don't have to wait for it any more`));
      expect(told).toMatch(/Finish what you set aside:\n- nav\.txt: add a link/);
      expect(told).not.toMatch(/merged now/);
      if (how === "deleted") w.close();
    }
  });

  it("also waits when it says so at the end of a very long reply", async () => {
    w = world({ files: { "a.txt": "a\n" } });
    const [a, b] = [w.task("A").id, w.task("B").id];
    await w.run(a, 'put("a.txt", "changed");');
    const reply = `${"A long line about the work.\n".repeat(1000)}\n## Waiting on files\n- a.txt: my line\n`;
    await w.run(b, `put("b.txt", "b"); console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: ${JSON.stringify(reply)}, num_turns: 1 }));`);
    expect(w.get(b)).toMatchObject({ state: "todo", dependsOn: [a] });
    expect(w.log(b)).toContain("- a.txt: my line");
  });

  it("doesn't start by itself again once you put it back in To do", async () => {
    w = world();
    const other = w.task("Other").id;
    await w.run(other, 'put("nav.txt", "nav");');
    const id = w.task("Waits").id;
    await w.run(id, waits);
    deleteTask(w.db, other);
    await w.checks.tick();
    updateTask(w.db, id, { queued: false });
    await w.checks.tick();
    expect(w.get(id).queued).toBe(false);
  });
});

describe("the Chair's details for a one-line task", () => {
  it("leave a task alone that you edited meanwhile, and the chat says so", async () => {
    w = world();
    const make = (title: string) => createTask(w.db, { tableId: w.tableId, title, details: "", seat: null, acceptance: [], dependsOn: [], chairFills: true }).id;
    const [mine, other] = [make("Mine"), make("Other")];
    w.answers.splice(0, 1, { summary: "Filled in.", tasks: [mine, other].map((id) => ({ id, title: `Chair's ${id}`, details: "Chair's words", seat: "claude", why_this_seat: "x", acceptance: ["Chair's point"] })) });
    const chair = new Chair(w.db, w.bus, { dataDir: w.dataDir, call: w.call });
    await new Promise((r) => setTimeout(r, 5));
    const { plan } = chair.fill(w.tableId);
    await new Promise((r) => setTimeout(r, 5));
    updateTask(w.db, mine, { title: "Mine, better", details: "My words" });
    await chair.whenDone(plan.id);
    chair.approve(plan.id);
    expect(w.get(mine)).toMatchObject({ title: "Mine, better", details: "My words", chairFills: true, queued: false });
    expect(w.get(other)).toMatchObject({ title: `Chair's ${other}`, chairFills: false, queued: true });
    expect(latestMessages(w.db, w.tableId).map((m) => m.text).join("\n")).toContain(`Left #${mine} as they were: they changed or started meanwhile.`);
  });
});
