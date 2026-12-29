import { describe, expect, it } from "vitest";
import { claudeArgs } from "../seats/claude.js";
import { agySettings } from "../seats/agy.js";
import { createCheck, getCheck, setVerdict } from "./checks.js";
import { openDb } from "./index.js";
import { addRunError, addRunEvent, createRun, endRun, getRun, listRunEvents, setCommitError } from "./runs.js";
import { createTable } from "./tables.js";
import { createTask } from "./tasks.js";

/** Made up. */
const KEY = `ghp_${"Ab1".repeat(12)}`;

describe("what is saved about a run", () => {
  it("has no keys in it, whoever wrote the line", () => {
    const db = openDb(":memory:");
    const table = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table;
    const task = createTask(db, { tableId: table.id, title: "T", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    const run = createRun(db, { taskId: task.id, seat: "claude", round: 1 });
    const line = `Running the check command: API_KEY=${KEY} npm test`;
    expect(addRunEvent(db, run.id, { kind: "status", text: line })).toMatchObject({ kind: "status", text: "Running the check command: API_KEY=[hidden] npm test" });
    addRunEvent(db, run.id, { kind: "tool", toolId: "t1", name: "Bash", summary: `curl -H ${KEY}` });
    addRunError(db, run.id, `Last output: ${KEY}`);
    setCommitError(db, run.id, `Found ${KEY}`);
    endRun(db, run.id, { status: "failed", summary: `Used ${KEY}` });
    const check = createCheck(db, { taskId: task.id, runId: run.id, round: 1, checker: "chair", command: `API_KEY=${KEY} npm test`, commandPassed: false, commandOutput: KEY });
    setVerdict(db, check.id, { pass: false, problems: [`It prints ${KEY}`], feedback: `Remove ${KEY}`, error: KEY });

    const saved = JSON.stringify([listRunEvents(db, run.id), getRun(db, run.id), getCheck(db, check.id)]);
    expect(saved).not.toContain(KEY);
    expect(getRun(db, run.id)).toMatchObject({ error: "Last output: [hidden]", commitError: "Found [hidden]" });
    expect(getCheck(db, check.id)).toMatchObject({ command: "API_KEY=[hidden] npm test", problems: ["It prints [hidden]"] });
    db.close();
  });

  it("a check command that holds a key isn't handed to a seat", () => {
    const command = `npm test -- --token=${KEY}`;
    expect(claudeArgs({ checkCommand: "npm run check" })).toContain("Bash(npm run check)");
    expect(JSON.stringify(claudeArgs({ checkCommand: command }))).not.toContain(KEY);
    expect(agySettings(command)).not.toContain(KEY);
  });
});
