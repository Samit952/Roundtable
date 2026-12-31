import { describe, expect, it } from "vitest";
import { createCheck, getCheck, noteRows, tellRun } from "../db/checks.js";
import { openDb } from "../db/index.js";
import { createRun, endRun } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import { holdFeedback, HOLD_FEEDBACK } from "../git/before-push.js";
import { nestedFeedback } from "../git/nested.js";
import { conflictFeedback, conflictFiles } from "./conflicts.js";
import { notesForChair, notesForRun, notesText, ownWords, type NoteRow } from "./notes.js";

let id = 0;
const row = (r: Partial<NoteRow>): NoteRow => ({
  id: ++id,
  taskId: 1,
  runId: 1,
  round: 1,
  source: "check",
  command: null,
  commandPassed: null,
  commandOutput: null,
  checker: "chair",
  pass: false,
  problems: [],
  feedback: null,
  commitSha: null,
  unseen: [],
  error: null,
  createdAt: "",
  told: false,
  outdated: false,
  ...r,
});
const you = (feedback: string, r: Partial<NoteRow> = {}) => row({ source: "user", checker: "me", feedback, ...r });

describe("notesForRun", () => {
  it("takes what no finished run had, and only the Chair's newest verdict", () => {
    const old = row({ feedback: "old", problems: ["a"] });
    const newest = row({ round: 2, feedback: "new", problems: ["b"] });
    const mine = you("Use blue.");
    expect(notesForRun([old, newest, mine], false)).toEqual([newest, mine]);
    expect(notesForRun([{ ...newest, told: true }, mine], false)).toEqual([mine]);
    // The work passed since, so that verdict is settled.
    expect(notesForRun([newest, row({ pass: true }), mine], false)).toEqual([mine]);
  });

  it("gives a fresh session your earlier words and the Chair's open verdict too", () => {
    const first = you("Use blue.", { told: true });
    const verdict = row({ feedback: "Fix the footer.", told: true });
    const wait = row({ feedback: "You set some files aside because another task was changing them.", told: true });
    expect(notesForRun([first, verdict, wait], true)).toEqual([first, verdict]);
    expect(notesForRun([first, { ...verdict, outdated: true }, wait], true)).toEqual([first]);
  });

  it("gives an AI your words that only another AI had, also when it goes on in its old session", () => {
    const db = openDb(":memory:");
    const table = createTable(db, { root: "/demo", githubRepo: null, baseBranch: "main" }, "Demo").table.id;
    const task = createTask(db, { tableId: table, title: "Page", details: "", seat: "claude", acceptance: [], dependsOn: [] }).id;
    const said = createCheck(db, { taskId: task, runId: null, round: 1, checker: "me", source: "user", pass: false, feedback: "Make it blue." });
    expect(said).toMatchObject({ kind: "user", sent: false });
    const run = createRun(db, { taskId: task, seat: "codex", round: 2 });
    tellRun(db, run.id, [said]);
    expect(getCheck(db, said.id)?.sent).toBe(true);
    endRun(db, run.id, { status: "finished" });
    const words = (seat: "claude" | "codex") => notesForRun(noteRows(db, task, seat), false).map((n) => n.feedback);
    expect(words("codex")).toEqual([]);
    expect(words("claude")).toEqual(["Make it blue."]);
    db.close();
  });

  it("names only the newest conflict's files", () => {
    const before = you(`Fix it.\n\n${conflictFeedback("main", ["old.ts"])}`);
    const now = row({ feedback: conflictFeedback("main", ["new.ts"]) });
    const text = notesText(notesForRun([before, now], false));
    expect(text).toContain("Fix it.");
    expect(conflictFiles(text)).toEqual(["new.ts"]);
  });

  it("keeps a folder with its own .git apart from the Chair's verdict", () => {
    const verdict = row({ feedback: "Fix the footer.", told: true });
    const nested = row({ round: 2, feedback: nestedFeedback(["vendor/lib"]) });
    expect(notesForRun([verdict, nested], false)).toEqual([nested]);
    expect(notesForChair([verdict, nested], 0).earlier).toMatchObject({ round: 1, feedback: "Fix the footer." });
  });
});

describe("notesText", () => {
  it("is a verdict as it stands, or your words with a line that they win", () => {
    expect(notesText([row({ feedback: "Fix it.", problems: ["a"] })])).toBe("Fix it.\n\nProblems found:\n- a");
    expect(notesText([you("Use blue.")])).toBe("The user wrote this. It wins over the task text above where they differ:\n\nUse blue.");
    expect(notesText([you("Use blue.", { outdated: true })])).toMatch(/before the task text above was last changed\. Where they differ, the task text wins:/);
    expect(notesText([])).toBeNull();
  });
});

describe("ownWords", () => {
  it("cuts off what Roundtable added, not what you quoted", () => {
    expect(ownWords(`Fix it.\n\n${HOLD_FEEDBACK}\n- a.ts\n\n${conflictFeedback("main", ["a.ts"])}`)).toBe("Fix it.");
    expect(ownWords(`Finish it.\n\n${holdFeedback({ key: "k", items: [{ kind: "conflict", file: "a.ts", line: 2, what: "x" }] })}`)).toBe("Finish it.");
    expect(ownWords("GitHub says this pull request conflicts with main. Please look.")).toBe("GitHub says this pull request conflicts with main. Please look.");
  });
});

describe("a failed check command in TASK.md", () => {
  it("comes with the end of what it printed", () => {
    const fail = (commandOutput: string | null) => notesText([row({ command: "pytest && ruff check .", commandPassed: false, commandOutput, feedback: "Fix it." })]) ?? "";
    const text = fail(`${"passed line\n".repeat(1000)}E   assert 1 == 2\nAPI_KEY=abcdef123456`);
    expect(text).toContain("The check command `pytest && ruff check .` failed.");
    expect(text).toContain("E   assert 1 == 2\nAPI_KEY=[hidden]\n```");
    expect(text.length).toBeLessThan(4500);
    expect(text).toMatch(/```\npassed line\n/);
    // Output with a code fence of its own stays inside.
    expect(fail("```\nx\n```")).toContain("````\n```\nx\n```\n````");
    expect(fail(null)).toContain("Run it yourself and make it pass.");
  });
});
