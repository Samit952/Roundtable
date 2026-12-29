// Which AIs a plan may use, and what the Chair is told about them. A scripted Chair, no programs.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "better-sqlite3";
import type { CheckStatus, Plan, SeatId, SeatUsage } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { getPlan, latestMessages } from "../db/plans.js";
import { createTable, getTable, updateTable } from "../db/tables.js";
import { createTask, getTask, listTasks, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { SetupWatch } from "../seats/setup.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { Chair } from "./chair.js";

let db: Database;
let dir: string;
let usage: UsageService;
let limits: LimitService;
let setup: SetupWatch;
let chair: Chair;
let tableId: number;
let asked: string[];
/** What the Chair answers for one task. */
let answer: Record<string, unknown>;

beforeEach(() => {
  db = openDb(":memory:");
  dir = mkdtempSync(path.join(tmpdir(), "rt plan "));
  const bus = new EventBus();
  setup = new SetupWatch(() => Promise.reject(new Error("no looking in tests")));
  usage = new UsageService(db, bus, { readAgy: async () => null, codexSessionsDir: null, setup });
  limits = new LimitService(db, bus, usage, { intervalMs: 0 });
  asked = [];
  answer = {};
  chair = new Chair(db, bus, {
    dataDir: dir,
    usage,
    limits,
    call: ({ input }) => {
      asked.push(input);
      const task = { key: "t1", title: "Fix the footer", details: "Fix it", kind: "feature", difficulty: "medium", seat: "claude", why_this_seat: "Fits", acceptance: ["Works"], depends_on: [], ...answer };
      return Promise.resolve({ ok: true as const, text: JSON.stringify({ summary: "One task.", tasks: [task] }) });
    },
  });
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const only = (...seats: SeatId[]) => updateTable(db, tableId, { seats: (getTable(db, tableId)?.seats ?? []).map((s) => ({ seat: s.seat, role: s.role, enabled: seats.includes(s.seat) })) });
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const reads = (seat: "claude" | "codex", pct: number) => {
  const reading: SeatUsage = { fiveHour: null, weekly: { pct, resetsAt: inHours(48), reset: false }, readAt: new Date().toISOString(), source: "test" };
  vi.spyOn(usage, seat).mockReturnValue(reading);
};
const found = (id: SeatId, status: CheckStatus) => setup.note([{ id, label: id, optional: false, status, detail: "" }]);
/** The Chair's line about one seat. */
const said = (seat: SeatId) => asked[0]?.split("\n").find((l) => l.startsWith(`- "${seat}"`)) ?? "";

async function plan(): Promise<Plan["tasks"][number] | undefined> {
  const { plan } = chair.ask(tableId, "Fix the footer");
  await chair.whenDone(plan?.id ?? 0);
  const done = getPlan(db, plan?.id ?? 0);
  if (done?.status !== "ready") throw new Error(done?.error ?? "no plan");
  return done.kind === "goal" ? done.draft?.tasks[0] : undefined;
}

describe("the AIs a plan may use", () => {
  it("takes a nearly full AI before one that is out for days", async () => {
    only("claude", "codex");
    limits.setOut("claude", inHours(96));
    reads("codex", 91);
    answer = { seat: "codex" };
    expect((await plan())?.seat).toBe("codex");
    expect(asked).toHaveLength(1);
    expect(said("claude")).toMatch(/FULL \(out of usage until .*\): never assign it\./);
    expect(said("codex")).toMatch(/Nearly full, but no other seat has room, so you may assign it\.$/);
  });

  it("tells the Chair that the only AI may still get work when it is nearly full", async () => {
    only("claude");
    reads("claude", 95);
    expect((await plan())?.seat).toBe("claude");
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain("FULL");
    expect(said("claude")).toContain("Nearly full, but no other seat has room, so you may assign it.");
  });

  it("leaves out an AI that isn't installed or signed in, and says so to the Chair", async () => {
    found("claude", "signed-out");
    found("agy", "missing");
    found("codex", "ok");
    answer = { seat: "codex" };
    expect((await plan())?.seat).toBe("codex");
    expect(said("claude")).toMatch(/NOT SIGNED IN: never assign it\.$/);
    // One that isn't on this computer is no choice at all, so it isn't described like one.
    expect(said("agy")).toBe("");
    expect(asked[0]).toContain('- Not on this computer, never assign: "agy".');
  });

  it("gives the usage as the reason for another AI, and past results only when there are some", async () => {
    only("claude", "codex");
    reads("claude", 85);
    answer = { difficulty: "easy", seat: "claude" };
    expect(await plan()).toMatchObject({ seat: "codex", why_this_seat: "Picked for usage. There are no past results here yet (the Chair suggested Claude Code)." });
    db.prepare("INSERT INTO run_outcomes (run_id, task_id, table_id, seat, round, result) VALUES (1, 1, 1, 'codex', 1, 'pass')").run();
    expect((await plan())?.why_this_seat).toBe("Picked for usage and past results (the Chair suggested Claude Code).");
  });
});

describe("a quick task for one AI", () => {
  it("is refused when that AI isn't installed", () => {
    setup.note([{ id: "claude", label: "", optional: false, status: "missing", detail: "", fix: "winget install claude", fixIsCommand: true }]);
    expect(() => chair.ask(tableId, "@claude fix the footer")).toThrow("Claude Code isn't installed on this computer. Run this in a terminal: winget install claude");
    expect(listTasks(db, tableId)).toEqual([]);
  });

  it("says what it waits for when that AI can't start it now", () => {
    const reply = (seat: SeatId) => {
      chair.ask(tableId, `@${seat} fix the footer`);
      return latestMessages(db, tableId).at(-1)?.text;
    };
    expect(reply("codex")).toBe("Added #1 for Codex CLI. It starts as soon as Codex CLI is free.");
    found("agy", "signed-out");
    expect(reply("agy")).toBe("Added #2 for Antigravity CLI. It starts by itself once Antigravity CLI is signed in.");
  });

  it("says what the table's limit rule does with it when that AI is out of usage", () => {
    found("agy", "missing");
    limits.setOut("claude", inHours(1));
    const reply = (limitFallback: "ask" | "wait" | "move") => {
      updateTable(db, tableId, { limitFallback });
      chair.ask(tableId, "@claude fix the footer");
      return latestMessages(db, tableId).at(-1)?.text.replace(/until .*?, so/, "until later, so");
    };
    expect(reply("ask")).toBe("Added #1 for Claude Code. Claude Code is out of usage until later, so it waits in Waiting for limit. Move it to another AI there, or let it wait.");
    expect(reply("wait")).toBe("Added #2 for Claude Code. Claude Code is out of usage until later, so it waits and starts by itself then.");
    expect(reply("move")).toBe("Added #3 for Claude Code. Claude Code is out of usage until later, so Codex CLI takes it.");
    limits.setOut("codex", inHours(1));
    expect(reply("move")).toBe("Added #4 for Claude Code. Claude Code is out of usage until later, so it waits until an AI has room.");
  });
});

describe("an AI whose role rules a task out", () => {
  const roles = (agy: string) => updateTable(db, tableId, { seats: (getTable(db, tableId)?.seats ?? []).map((s) => ({ seat: s.seat, role: s.seat === "agy" ? agy : s.role, enabled: true })) });

  it("doesn't get it, however cheap it would be", async () => {
    roles("Captions and social posts only. Never code");
    // Everyone else is busy enough that the router would like the idle one.
    reads("claude", 80);
    reads("codex", 80);
    answer = { difficulty: "easy", seat: "claude" };
    expect((await plan())?.seat).toBe("agy");
    answer = { difficulty: "easy", seat: "claude", not_for: ["agy"] };
    expect((await plan())?.seat).not.toBe("agy");
    expect(asked[1]).toMatch(/not_for: the seats whose role says/);
    expect(asked[1]).toContain('not_for: Array<"claude" | "agy" | "codex">;');
  });

  it("still gets it when no other AI is left, and a wrong answer doesn't lose the plan", async () => {
    only("agy");
    answer = { seat: "agy", not_for: ["agy"] };
    expect((await plan())?.seat).toBe("agy");
    answer = { seat: "agy", not_for: "everyone" };
    expect((await plan())?.seat).toBe("agy");
  });
});

describe("filling in a one-line task", () => {
  const oneLine = (own: Parameters<typeof updateTask>[2]) => {
    const t = createTask(db, { tableId, title: "Rework the cart", details: "", seat: null, acceptance: [], dependsOn: [], chairFills: true });
    updateTask(db, t.id, own);
    return t.id;
  };
  const fill = async (id: number, more: Record<string, unknown> = {}) => {
    answer = { id, kind: "docs", difficulty: "easy", model: "haiku", effort: "low", ...more };
    const { plan } = chair.fill(tableId, [id]);
    await chair.whenDone(plan.id);
    const ready = getPlan(db, plan.id);
    if (ready?.kind !== "fill" || !ready.draft) throw new Error(ready?.error ?? "no plan");
    return { id: plan.id, task: ready.draft.tasks[0] };
  };

  it("keeps the model, effort, kind and difficulty you set, and shows them in the review", async () => {
    const id = oneLine({ seat: "claude", model: "opus", effort: "high", difficulty: "hard" });
    const plan = await fill(id);
    expect(plan.task).toMatchObject({ seat: "claude", model: "opus", effort: "high", difficulty: "hard", kind: "docs", route: { model: "opus", effort: "high" } });
    chair.approve(plan.id);
    expect(getTask(db, id)).toMatchObject({ seat: "claude", model: "opus", effort: "high", difficulty: "hard", kind: "docs", chairFills: false });
  });

  it("keeps the AI you picked while it is nearly full", async () => {
    reads("codex", 95);
    const id = oneLine({ seat: "codex" });
    expect((await fill(id, { seat: "codex" })).task?.seat).toBe("codex");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('(the user picked "codex"; keep it unless it can\'t do this at all, also when it is marked "never assign it" below)');
  });

  it("keeps what you wrote beside the Chair's words, also after you approved", async () => {
    const id = oneLine({ title: "make footer blue" });
    const plan = await fill(id, { was: "words of the Chair" });
    expect(plan.task?.was).toBe("make footer blue");
    chair.approve(plan.id, { summary: "", tasks: [{ id, title: "Recolour the footer", details: "Change .footer", seat: "claude", was: "something else" }] });
    expect(getTask(db, id)?.title).toBe("Recolour the footer");
    const after = getPlan(db, plan.id);
    expect(after?.kind === "fill" && after.draft?.tasks[0]).toMatchObject({ title: "Recolour the footer", was: "make footer blue" });
  });

  it("goes to another AI when the one you picked is off, and says so", async () => {
    const id = oneLine({ seat: "agy", model: "gemini-4-neon", effort: "high" });
    only("claude", "codex");
    const plan = await fill(id, { seat: "claude" });
    expect(asked[0]).toContain(`- #${id}: Rework the cart (the user picked "agy", which is turned off now: pick another seat)`);
    expect(plan.task).toMatchObject({ effort: "high", why_this_seat: "You picked Antigravity CLI, which is off at this table." });
    expect(plan.task?.model ?? null).toBeNull();
    expect(["claude", "codex"]).toContain(plan.task?.seat);
    expect(chair.approve(plan.id).tasks).toHaveLength(1);
  });

  it("leaves what you didn't set to Roundtable, never to the Chair", async () => {
    const id = oneLine({});
    const plan = await fill(id);
    expect(plan.task?.model ?? null).toBeNull();
    chair.approve(plan.id);
    expect(getTask(db, id)).toMatchObject({ model: null, effort: null, difficulty: "easy", kind: "docs" });
  });

  it("picks an AI that has the model you set when you picked none", async () => {
    answer = {};
    expect((await fill(oneLine({ model: "gpt-6.3-astra" }))).task).toMatchObject({ seat: "codex", model: "gpt-6.3-astra" });
  });
});

describe("plans that wait for you", () => {
  it("are known to the Chair when you ask for more", async () => {
    only("claude");
    answer = { title: "Build the login page" };
    await plan();
    const { plan: more } = chair.ask(tableId, "add a logout button to it");
    await chair.whenDone(more?.id ?? 0);
    expect(asked[0]).not.toContain("# Plans that wait");
    const section = asked[1]?.split("# Plans that wait for the user's approval")[1]?.split("\n#")[0];
    expect(section).toContain('- "Fix the footer":\n  - Build the login page (Claude Code)');
    expect(section).not.toContain("logout");
    chair.cancel(1);
    await plan();
    expect(asked[2]?.split("# Plans that wait")[1]).not.toContain("Fix the footer\":\n");
  });

  it("shows a filled in task as it will be", async () => {
    const id = createTask(db, { tableId, title: "footer blue", details: "", seat: "claude", acceptance: [], dependsOn: [], chairFills: true }).id;
    answer = { id, title: "Recolour the site footer" };
    await chair.whenDone(chair.fill(tableId).plan.id);
    answer = {};
    await plan();
    expect(asked[1]).toContain(`- #${id} [To do, Claude Code] footer blue. The new details wait for approval: Recolour the site footer`);
  });
});
