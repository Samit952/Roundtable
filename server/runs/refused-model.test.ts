// A model you chose that the AI's program refuses.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { updateTask } from "../db/tasks.js";
import { clearRefusedModels } from "../routing/refused.js";
import { world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => {
  clearRefusedModels();
  w.close();
});

it("is tried once, and the log says what to do about it", async () => {
  w = world();
  const calls = path.join(w.root, "calls.txt");
  const js = `const m = process.argv[process.argv.indexOf("--model") + 1]; const model = process.argv.includes("--model") ? m : "none"; fs.appendFileSync(${JSON.stringify(calls)}, model + "\\n");
if (model === "opus") { console.log(JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "Claude Opus is not available with your plan" })); process.exit(1); }
put("a-" + Date.now() + ".txt", "a");`;
  for (const title of ["One", "Two"]) {
    const t = w.task(title);
    updateTask(w.db, t.id, { model: "opus" });
    expect((await w.run(t.id, js)).state).toBe("review");
    expect(w.log(t.id)).toContain("because it refused Opus, the model you set on this task. Pick another one there, or restart Roundtable to try it again.");
    expect(w.log(t.id)).not.toContain("won't pick");
  }
  expect(existsSync(calls) && readFileSync(calls, "utf8").trim().split("\n")).toEqual(["opus", "none", "none"]);
});
