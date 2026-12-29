// "Stop the check" at every moment of a check (A7): it stops, or says that it is too late.
import { afterEach, describe, expect, it, vi } from "vitest";
import { listRuns } from "../db/runs.js";
import { RunError } from "../runs/manager.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => w.close());

const pushed = (id: number) => git(w.origin, "branch", "--list", w.get(id).branch ?? "?") !== "";
/** Presses Stop as soon as this line is in the task's log. */
function stopAt(id: number, line: string): void {
  let pressed = false;
  w.bus.subscribe((e) => {
    if (pressed || e.type !== "run" || !w.log(id).includes(line)) return;
    pressed = true;
    w.starter.stop(id);
  });
}

describe("Stop", () => {
  it("right after the Chair's pass: nothing is pushed, and the work waits for you", async () => {
    w = world();
    const t = w.task("Stopped");
    stopAt(t.id, "The Chair says it passes.");
    expect(await w.run(t.id, `put("a.txt", "a");`)).toMatchObject({ state: "needs_you", prUrl: null });
    expect(pushed(t.id)).toBe(false);
    expect(w.log(t.id)).toContain("Stopped, so nothing more goes to GitHub.");
    // Your word is enough then: no new run.
    w.github.ask = undefined;
    expect(await w.checks.approve(t.id)).toMatchObject({ state: "review" });
    expect(listRuns(w.db, t.id)).toHaveLength(1);
  });

  it("between the push and the pull request: no pull request is opened", async () => {
    w = world();
    const t = w.task("Half way");
    w.github.ask = (args) => args.some((a) => a.includes("pulls?state=open")) && w.starter.stop(t.id);
    expect(await w.run(t.id, `put("a.txt", "a");`)).toMatchObject({ state: "needs_you", prUrl: null });
    expect(w.prs).toHaveLength(0);
  });

  it("while the pull request is being opened: says that it is too late", async () => {
    w = world();
    const t = w.task("Too late");
    let said: unknown;
    w.github.ask = (args) => {
      if (!args.includes("POST")) return;
      try {
        w.starter.stop(t.id);
      } catch (err) {
        said ??= err;
      }
    };
    expect((await w.run(t.id, `put("a.txt", "a");`)).state).toBe("review");
    expect(said).toBeInstanceOf(RunError);
    expect((said as RunError).message).toBe("Too late to stop: the pull request is on its way to GitHub.");
    expect((said as RunError).status).toBe(409);
  });

  it("during Approve: the task stays in Needs you", async () => {
    w = world();
    const t = w.task("Approve");
    w.db.prepare("UPDATE tasks SET checker = 'me' WHERE id = ?").run(t.id);
    expect((await w.run(t.id, `put("a.txt", "a");`)).state).toBe("needs_you");
    const approving = w.checks.approve(t.id);
    expect(w.starter.stop(t.id)).toBe(true);
    expect(await approving).toMatchObject({ state: "needs_you", prUrl: null });
    expect(pushed(t.id)).toBe(false);
  });

  it("while feedback brings the base branch in: no round starts", async () => {
    w = world();
    const t = w.task("Feedback");
    await w.run(t.id, `put("a.txt", "a");`);
    w.github.ask = () => w.starter.stop(t.id);
    await expect(w.checks.feedback(t.id, "Shorter")).rejects.toThrow("Stopped. Your feedback wasn't sent, and no round started.");
    expect(w.get(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(listRuns(w.db, t.id)).toHaveLength(1);
  });

  it("while git looks for the files a seat asked for: the task doesn't start again by itself", async () => {
    w = world({ files: { "shared.txt": "one\n" } });
    const [a, b] = [w.task("Owner"), w.task("Waiter")];
    await w.run(a.id, `put("shared.txt", "two");`);
    w.seat(`console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "## Waiting on files\\n- shared.txt: my line", num_turns: 1, session_id: "s1" })); process.exit(0);`);
    w.starter.start(b.id);
    await vi.waitFor(() => expect(w.get(b.id).state).toBe("checking"), { timeout: 20_000, interval: 1 });
    w.starter.stop(b.id);
    expect(await w.settle(b.id)).toMatchObject({ state: "failed", dependsOn: [] });
  });
});
