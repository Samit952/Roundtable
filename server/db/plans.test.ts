import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { getPlan, plansFor } from "./plans.js";
import { createTable } from "./tables.js";

describe("a plan made for an AI that Roundtable no longer has", () => {
  it("goes to the one that took over its work, without the old one's model", () => {
    const db = openDb(":memory:");
    const tableId = createTable(db, { root: "/work/site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
    const task = (key: string, seat: string) => ({ key, title: key, details: "", seat, why_this_seat: "good at it", acceptance: [], depends_on: [], model: "some-model", effort: "high", kind: "docs" });
    const draft = { summary: "s", tasks: [task("t1", "gemini-app"), task("t2", "agy-app"), task("t3", "chatgpt"), task("t4", "claude")] };
    const id = Number(db.prepare("INSERT INTO plans (table_id, kind, goal, seat, model, status, draft) VALUES (?, 'goal', 'g', 'claude', 'haiku', 'ready', ?)").run(tableId, JSON.stringify(draft)).lastInsertRowid);
    const tasks = getPlan(db, id)?.draft?.tasks ?? [];
    expect(tasks.map((t) => t.seat)).toEqual(["agy", "agy", "codex", "claude"]);
    expect(tasks[0]).toEqual({ key: "t1", title: "t1", details: "", seat: "agy", why_this_seat: "Planned for the Gemini app, which Roundtable no longer uses.", acceptance: [], depends_on: [], kind: "docs" });
    expect(tasks[3]).toEqual(draft.tasks[3]);
    expect(plansFor(db, tableId, [])[0]?.draft?.tasks.map((t) => t.seat)).toEqual(["agy", "agy", "codex", "claude"]);
    db.close();
  });
});
