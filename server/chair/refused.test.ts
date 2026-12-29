import { afterEach, describe, expect, it, vi } from "vitest";
import { listRuns } from "../db/runs.js";
import { world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

const refuse = (file: string) => `console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Couldn't write it.", permission_denials: [{ tool_name: "Write", tool_input: { file_path: "${file}" } }] }));`;
const fail = (what: string) => ({ pass: false, problems: [what], feedback_for_seat: what });

describe("a file Claude Code doesn't let itself change", () => {
  it("stops in Needs you when the check misses it, and names it", async () => {
    w = world();
    w.answers[0] = fail(".husky/pre-commit doesn't exist");
    const t = w.task("Add a pre-commit hook");
    expect((await w.run(t.id, `put("a.js", "1"); ${refuse(".husky/pre-commit")}`)).state).toBe("needs_you");
    expect(listRuns(w.db, t.id)).toHaveLength(1);
    expect(w.log(t.id)).toContain("Not allowed: Write .husky/pre-commit.");
    expect(w.log(t.id)).toContain("Claude Code protects .husky/pre-commit and doesn't change it without asking");
  });

  it("gets another round when the check is about something else, or the file was changed after all", async () => {
    w = world({ maxRounds: 2 });
    w.answers.splice(0, 1, fail("The footer has no link"), fail(".npmrc lacks the setting"));
    const t = w.task("Footer");
    await w.run(t.id, `if (task.includes("Round 1")) { put("a.js", "1"); ${refuse(".npmrc")} } else { put(".npmrc", "engine-strict=true"); ${refuse(".npmrc")} }`);
    expect(listRuns(w.db, t.id)).toHaveLength(2);
    expect(w.log(t.id)).not.toContain("protects .npmrc");
  });
});
