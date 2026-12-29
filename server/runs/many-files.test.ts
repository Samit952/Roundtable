import { afterEach, expect, it, vi } from "vitest";
import { listRuns } from "../db/runs.js";
import { world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

it("says how many files a run really changed, also past the 200 it lists", async () => {
  w = world();
  const t = w.task("Generate them");
  await w.run(t.id, `for (let i = 0; i < 230; i++) put("gen/f" + i + ".txt", "x\\n");
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.", num_turns: 1, session_id: "s1" })); process.exit(0);`);
  expect(w.log(t.id)).toContain("This run changed 230 files.");
  expect(w.log(t.id)).toContain("and 222 more.");
  const [run] = listRuns(w.db, t.id);
  expect([run?.files.length, run?.moreFiles]).toEqual([200, 30]);
  expect(w.db.prepare("SELECT files_changed FROM run_outcomes WHERE run_id = ?").pluck().get(run?.id)).toBe(230);
});
