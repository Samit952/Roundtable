import { describe, expect, it } from "vitest";
import type { SeatId, TableInfo, TaskInfo } from "../../shared/types.js";
import { readyToStart } from "./dispatcher.js";
import { fillPrompt, planPrompt, type ChairContext } from "./prompts.js";
import { checkFill, checkPlan, extractJson, findLoop, readCheckAnswer, readFillAnswer, readPlanAnswer } from "./schemas.js";

const ON: SeatId[] = ["claude", "agy"];

const task = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  title: `Task ${key}`,
  details: "Do it",
  seat: "claude",
  why_this_seat: "Code",
  acceptance: ["It works"],
  depends_on: [],
  ...extra,
});

describe("reading the Chair's answer", () => {
  it("takes plain JSON, a ```json fence, or JSON after a line of prose", () => {
    const plan = { summary: "Two things", tasks: [task("t1")] };
    const json = JSON.stringify(plan);
    for (const answer of [json, "```json\n" + json + "\n```", `Here is the plan:\n${json}\nHope it helps.`]) {
      const read = readPlanAnswer(answer, ON);
      expect(read.ok).toBe(true);
    }
  });

  it("says what is wrong with an answer that isn't JSON", () => {
    expect(extractJson("I can't plan that.")).toEqual({ ok: false, error: "The answer has no JSON object in it." });
    const broken = extractJson("{ summary: nope }");
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.error).toMatch(/doesn't parse/);
  });

  it("fills in what the Chair may leave out, and drops empty criteria", () => {
    const read = checkPlan({ tasks: [{ key: "t1", title: " Add a footer link ", seat: "claude", acceptance: ["Works", "  "] }] }, ON);
    expect(read).toEqual({
      ok: true,
      value: { summary: "", tasks: [{ key: "t1", title: "Add a footer link", details: "", seat: "claude", why_this_seat: "", acceptance: ["Works"], depends_on: [] }] },
    });
  });
});

describe("side details of an answer", () => {
  it("don't refuse it: null counts as left out, and a long note is cut", () => {
    for (const extra of [{ feedback_for_seat: null }, { problems: null }, { minor: null }, { minor: ["x".repeat(900)] }, { minor: Array(30).fill("small") }]) {
      const read = readCheckAnswer(JSON.stringify({ pass: true, ...extra }));
      expect([Object.keys(extra), read.ok]).toEqual([Object.keys(extra), true]);
      if (read.ok) expect(read.value).toMatchObject({ pass: true, problems: [], feedback_for_seat: "" });
      if (read.ok) expect(read.value.minor.every((m) => m.length <= 500) && read.value.minor.length <= 20).toBe(true);
    }
    const task = { key: "t1", title: "T", seat: "claude", details: null, acceptance: null, depends_on: null, why_this_seat: "because ".repeat(60) };
    const plan = readPlanAnswer(JSON.stringify({ summary: null, tasks: [task] }), ON);
    expect(plan.ok && plan.value.tasks[0]).toMatchObject({ details: "", acceptance: [], depends_on: [] });
    expect(readFillAnswer(JSON.stringify({ tasks: [{ ...task, id: 4 }] }), ON, [4]).ok).toBe(true);
    // What the task says is never cut without a word.
    expect(readPlanAnswer(JSON.stringify({ tasks: [{ ...task, details: "x".repeat(20_001) }] }), ON).ok).toBe(false);
  });
});

describe("plan rules", () => {
  const problem = (raw: unknown, enabled = ON) => {
    const r = checkPlan(raw, enabled);
    return r.ok ? null : r.error;
  };

  it("needs at least one task and a known seat", () => {
    expect(problem({ summary: "x", tasks: [] })).toMatch(/at least one task/);
    expect(problem({ tasks: [task("t1", { seat: "gemini-app" })] })).toMatch(/seat must be one of/);
    expect(problem({ tasks: [task("t1", { title: "" })] })).toMatch(/needs a title/);
  });

  it("refuses shared keys, unknown or self dependencies, and loops", () => {
    expect(problem({ tasks: [task("t1"), task("t1")] })).toMatch(/share the key "t1"/);
    expect(problem({ tasks: [task("t1", { depends_on: ["t9"] })] })).toMatch(/waits for "t9"/);
    expect(problem({ tasks: [task("t1", { depends_on: ["t1"] })] })).toMatch(/can't wait for itself/);
    expect(problem({ tasks: [task("t1", { depends_on: ["t2"] }), task("t2", { depends_on: ["t1"] })] })).toMatch(/loop: t1 → t2 → t1/);
    expect(problem({ tasks: [task("t1"), task("t2", { depends_on: ["t1"] }), task("t3", { depends_on: ["t1", "t2"] })] })).toBeNull();
  });

  it("reads an answer with a code block inside it", () => {
    const details = "Change it like this:\n```js\nconst a = { b: 1 };\n```\nand run the tests.";
    const plan = { summary: "s", tasks: [task("t1", { details })] };
    for (const answer of [JSON.stringify(plan), `Here it is:\n\`\`\`json\n${JSON.stringify(plan, null, 2)}\n\`\`\``, `The fix for {footer} is small.\n${JSON.stringify(plan)}`]) {
      const read = readPlanAnswer(answer, ON);
      expect(read.ok && read.value.tasks[0]?.details).toBe(details);
    }
  });

  it("takes the corrected answer when there are two", () => {
    const a = JSON.stringify({ pass: true });
    const b = JSON.stringify({ pass: false, problems: ["The link is wrong"] });
    for (const answer of [`\`\`\`json\n${a}\n\`\`\`\nWait, corrected:\n\`\`\`json\n${b}\n\`\`\``, `${a}\nWait, corrected:\n${b}`]) {
      const read = readCheckAnswer(answer);
      expect(read.ok && read.value.pass).toBe(false);
    }
  });

  it("has the Chair say it again when a pass follows a fail in one answer", () => {
    const fail = JSON.stringify({ pass: false, problems: ["The link is wrong"] });
    for (const answer of [`${fail}\nOnce that is fixed, the answer would be {"pass": true}`, `${fail}\nCorrected:\n\`\`\`json\n{"pass":true}\n\`\`\``]) {
      const read = readCheckAnswer(answer);
      expect(read.ok ? read.value.pass : read.error).toMatch(/both a fail and a pass/);
    }
    // Its own words may hold one, quoted.
    expect(readCheckAnswer(JSON.stringify({ pass: true, minor: ['a test expects {"pass": false}'] })).ok).toBe(true);
  });

  it("refuses seats that are turned off at the table", () => {
    expect(problem({ tasks: [task("t1", { seat: "codex" })] })).toMatch(/turned off or out of usage.*codex \(Codex CLI\)/);
  });

  it("finds loops in longer chains", () => {
    expect(findLoop([{ key: "a", depends_on: ["b"] }, { key: "b", depends_on: ["c"] }, { key: "c", depends_on: ["a"] }])).toEqual(["a", "b", "c", "a"]);
    expect(findLoop([{ key: "a", depends_on: [] }, { key: "b", depends_on: ["a"] }])).toBeNull();
  });

  it("asks again when the Chair leaves out one of the tasks to fill in", () => {
    const fill = (ids: number[]) => JSON.stringify({ summary: "", tasks: ids.map((id) => ({ id, title: "T", seat: "claude" })) });
    expect(readFillAnswer(fill([4, 7]), ON, [4, 7]).ok).toBe(true);
    const less = readFillAnswer(fill([4]), ON, [4, 7, 8]);
    expect(less.ok ? null : less.error).toBe("Fill in every task you were given. Missing: #7, #8.");
    // You can take one out of the plan yourself.
    expect(checkFill(JSON.parse(fill([4])), ON, [4, 7]).ok).toBe(true);
  });

  it("fill answers must cover only the tasks asked about, once each", () => {
    const fill = (ids: number[]) => ({ summary: "", tasks: ids.map((id) => ({ id, title: "T", seat: "claude" })) });
    expect(checkFill(fill([4, 7]), ON, [4, 7]).ok).toBe(true);
    const extra = checkFill(fill([4, 9]), ON, [4, 7]);
    expect(extra.ok ? null : extra.error).toMatch(/Not these: #9/);
    const twice = checkFill(fill([4, 4]), ON, [4, 7]);
    expect(twice.ok ? null : twice.error).toMatch(/once/);
  });
});

const table: TableInfo = {
  id: 1,
  name: "AI News",
  path: "C:\\code\\ai-news",
  githubRepo: "someone/ai-news",
  baseBranch: "main",
  chairSeat: "claude",
  maxRounds: 3,
  planModel: "haiku",
  checkModel: "sonnet",
  planEffort: null,
  checkEffort: null,
  routingMode: "balanced",
  checkCommand: null,
  installFirst: true,
  claudeProject: false,
  checker: "chair",
  autoMerge: false,
  limitFallback: "ask",
  issuesSync: true,
  issuesError: null,
  createdAt: "",
  seats: [
    { seat: "claude", role: "Website code", enabled: true, model: "auto", effort: "auto" },
    { seat: "agy", role: "Research, captions", enabled: true, model: "auto", effort: "auto" },
    { seat: "codex", role: "Odd jobs", enabled: false, model: "auto", effort: "auto" },
  ],
};

function taskInfo(id: number, extra: Partial<TaskInfo> = {}): TaskInfo {
  return {
    id,
    tableId: 1,
    title: `Task ${id}`,
    details: "",
    seat: "claude",
    whyThisSeat: null,
    state: "todo",
    acceptance: [],
    dependsOn: [],
    round: 0,
    branch: null,
    prUrl: null,
    prState: null,
    result: null,
    pushHold: null,
    chairFills: false,
    queued: true,
    planId: null,
    checker: null,
    limitFallback: null,
    issueUrl: null, fromIssue: false,
    runId: null,
    running: false,
    kind: null,
    difficulty: null,
    model: null,
    effort: null,
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

describe("problems in a plan you edited", () => {
  const plan = (...tasks: object[]) => ({ tasks: tasks.map((t, i) => ({ key: `t${i + 2}`, title: `Task called ${i}`, seat: "claude", ...t })) });
  const said = (raw: unknown, on = ON) => {
    const r = checkPlan(raw, on, "you");
    return r.ok ? null : r.error;
  };

  it("name each task by its number on the page, and each box by its label", () => {
    expect(said(plan({ depends_on: ["t3"] }, { depends_on: ["t2"] }))).toBe("Tasks wait for each other in a loop: Task 1 → Task 2 → Task 1");
    expect(said(plan({}, { depends_on: ["t3"] }))).toBe("Task 2 can't wait for itself");
    expect(said(plan({ title: " " }))).toBe("Task 1: Every task needs a title");
    expect(said(plan({}, { acceptance: Array.from({ length: 21 }, () => "x") }))).toBe('Task 2: Keep "Done when" under 20 lines');
    expect(said(plan({ acceptance: ["x".repeat(501)] }))).toBe('Task 1: Keep each line of "Done when" under 500 characters');
    expect(said(plan({ why_this_seat: "x".repeat(301) }))).toBe('Task 1: Keep "Why this seat" under 300 characters');
    expect(said(plan({ seat: "codex" }), ["claude"])).toBe("Codex CLI is off at this table. Turn it on, or pick another seat.");
    const fill = checkFill({ tasks: [{ id: 7, title: "", seat: "claude" }] }, ON, [7], "you");
    expect(fill.ok ? "" : fill.error).toBe("Task #7: Every task needs a title");
  });

  it("keep the Chair's own words in what the Chair gets", () => {
    const r = checkPlan(plan({ depends_on: ["t3"] }, { depends_on: ["t2"] }), ON);
    expect(r.ok ? "" : r.error).toBe("Tasks wait for each other in a loop: t2 → t3 → t2");
  });
});

describe("the Chair's request", () => {
  const ctx: ChairContext = {
    table,
    tasks: [taskInfo(3, { title: "Fix the header", state: "working" }), taskInfo(4, { title: "Old", state: "done" })],
    notes: [{ seat: "claude", taskId: 3, text: "Moved the nav.\nAPI_KEY=abcdef123456", createdAt: "2026-12-10T10:00:00Z" }],
    runsToday: { claude: 2, agy: 0, codex: 0 },
    usage: {
      claude: { fiveHour: { pct: 34, resetsAt: "2026-12-10T15:00:00.000Z", reset: false }, weekly: { pct: 95, resetsAt: null, reset: false }, readAt: "", source: "" },
      agy: null,
      codex: null,
    },
    stopAt: 90,
  };

  it("has the goal, the seats that are on, open tasks and notes, without secrets", () => {
    const p = planPrompt(ctx, "Add an Instagram link to the footer");
    expect(p).toContain("# The goal\nAdd an Instagram link to the footer");
    expect(p).toMatch(/"claude" \(Claude Code\)\. Role: Website code\. Good at: .*Usage: 5-hour 34% used, resets 2026-12-10T15:00:00.000Z, weekly 95% used; 2 runs today\. FULL/);
    expect(p).toMatch(/"agy" \(Antigravity CLI\)\. Role: Research, captions\. .*Usage: limits not reported; 0 runs today\.$/m);
    expect(p).toContain("# Kind, difficulty and seat");
    expect(p).toContain("don't favor any");
    expect(p).not.toContain("You sit in this seat");
    expect(p).toContain('Turned off, never assign: "codex"');
    expect(p).toContain("#3 [Working, Claude Code] Fix the header");
    expect(p).not.toContain("#4 [Done");
    expect(p).toContain("Moved the nav. / API_KEY=[hidden]");
    expect(p).not.toContain("abcdef123456");
    expect(p).toContain("type Plan = {");
    expect(p).not.toContain("couldn't be used");
  });

  it("explains what was wrong on the retry", () => {
    const p = planPrompt(ctx, "Goal", { answer: "not json", problem: "The answer has no JSON object in it." });
    expect(p).toContain("# Your last answer couldn't be used");
    expect(p).toContain("The answer has no JSON object in it.");
    expect(p).toContain("not json");
  });

  it("lists the one-line tasks to fill in", () => {
    const p = fillPrompt(ctx, [taskInfo(7, { title: "Captions for tonight…", details: "Captions for tonight's reel about the footer", seat: null, chairFills: true })]);
    expect(p).toContain("- #7: Captions for tonight's reel about the footer");
    expect(p).toContain("Include every task above exactly once: 7.");
    expect(p).toContain("type Fill = {");
  });

  it("gives the Chair the title and the details when they say different things", () => {
    const p = fillPrompt(ctx, [taskInfo(7, { title: "Delete the old payment page", details: "Keep the tests green\nand the redirects", seat: "claude", chairFills: true }), taskInfo(8, { title: "Fix the footer", details: "", seat: null })]);
    expect(p).toContain('- #7 (the user picked "claude"; keep it unless it can\'t do this at all, also when it is marked "never assign it" below)\n  Title: Delete the old payment page\n  Details: Keep the tests green\n  and the redirects\n- #8: Fix the footer\n');
  });
});

describe("which queued tasks start", () => {
  const ids = (list: TaskInfo[]) => list.map((t) => t.id);
  const on = ["claude", "agy"];

  it("starts queued tasks, one per seat, oldest first (handoff seats too)", () => {
    const tasks = [taskInfo(1), taskInfo(2), taskInfo(3, { seat: "agy" }), taskInfo(4, { queued: false })];
    expect(ids(readyToStart(tasks, on))).toEqual([1, 3]);
  });

  it("keeps a handoff seat busy while a task waits for the user in Working", () => {
    const waiting = taskInfo(1, { seat: "agy", state: "working", queued: false });
    expect(ids(readyToStart([waiting, taskInfo(2, { seat: "agy" })], on))).toEqual([]);
    expect(ids(readyToStart([waiting, taskInfo(2)], on))).toEqual([2]);
  });

  it("waits while the seat is busy or a dependency isn't Done", () => {
    expect(ids(readyToStart([taskInfo(1, { state: "working", running: true }), taskInfo(2)], on))).toEqual([]);
    expect(ids(readyToStart([taskInfo(1, { state: "checking", queued: false }), taskInfo(2, { dependsOn: [1] })], on))).toEqual([]);
    expect(ids(readyToStart([taskInfo(1, { state: "done", queued: false }), taskInfo(2, { dependsOn: [1] })], on))).toEqual([2]);
  });

  it("skips tasks that aren't in To do or whose seat is off", () => {
    expect(ids(readyToStart([taskInfo(1, { state: "failed" }), taskInfo(2, { seat: null })], on))).toEqual([]);
    expect(ids(readyToStart([taskInfo(1)], ["agy"]))).toEqual([]);
  });
});
