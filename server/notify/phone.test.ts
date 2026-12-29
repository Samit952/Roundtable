// What the phone hears about real work: a push that fails, and an auto-merge.
import { renameSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveNotifySettings } from "../db/notify.js";
import { updateTable } from "../db/tables.js";
import { world } from "../world.kit.js";
import { Notifier } from "./notifier.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
let notifier: Notifier;
afterEach(() => {
  notifier.stop();
  w.close();
});

/** Starts the pushes. Returns those sent so far, as "title | message". */
function phone(): () => Promise<string[]> {
  const sent: string[] = [];
  saveNotifySettings(w.db, { on: true });
  notifier = new Notifier({
    db: w.db,
    bus: w.bus,
    log: () => undefined,
    fetch: (_url, init) => {
      const { title, message } = JSON.parse(String(init.body)) as { title: string; message: string };
      sent.push(`${title} | ${message}`);
      return Promise.resolve(new Response("{}"));
    },
  });
  notifier.start();
  return () => notifier.idle().then(() => sent);
}

describe("a push to GitHub that failed", () => {
  it("says why and what to do in one message", async () => {
    w = world();
    const sent = phone();
    renameSync(w.origin, `${w.origin} gone`);
    const t = w.task("Footer");
    expect((await w.run(t.id, 'put("a.txt", "a");')).state).toBe("needs_you");
    const [push] = await sent();
    expect(push).toMatch(/^Needs you: Footer \| Demo Site: Couldn't push .+ It waits in Needs you\. Fix that, then press Approve to push again\.$|^Needs you: Footer \| Demo Site: Couldn't push .+…$/);
    expect(w.log(t.id)).toMatch(/Couldn't push .+\s.*Fix that, then press Approve/);
  });
});

describe("with Auto-merge on", () => {
  it("the phone says that Roundtable merges it, and once when it leaves it to you after all", async () => {
    w = world();
    updateTable(w.db, w.tableId, { autoMerge: true });
    const sent = phone();
    w.github.mergeable = "blocked";
    w.github.answer = (call) => (/check-runs/.test(call) ? { total_count: 0, check_runs: [] } : /\/status/.test(call) ? { state: "pending", statuses: [] } : undefined);
    const t = w.task("Footer");
    expect((await w.run(t.id, 'put("a.txt", "a");')).state).toBe("review");
    for (let i = 0; i < 3; i++) await w.checks.tick();
    expect(await sent()).toEqual([
      "Ready: Footer | Demo Site: Claude Code's work passed the Chair's check. Auto-merge is on: Roundtable merges it once GitHub's checks pass.",
      "Needs you: Footer | Demo Site: Auto-merge is on, but a branch rule (like a required review) blocks it. It waits for you.",
    ]);
  });
});
