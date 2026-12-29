// Demo mode (Step 14): `npm start -- --demo`. A throwaway table with fake seats, a
// fake Chair and made-up usage, for screenshots and videos. It keeps its own
// database and folders under <data>\demo, starts fresh every time, never starts
// claude, agy, codex or gh, and never touches your real tables.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { CHECK_IDS, SEAT_INFO, type CheckId, type CheckInfo, type CheckItem, type SeatId } from "../../shared/types.js";
import type { ChairCall } from "../chair/runner.js";
import { createCheck, tellRun } from "../db/checks.js";
import { setSavedOut } from "../db/limits.js";
import { addMessage } from "../db/plans.js";
import { addNote, addRunEvent, createRun, endRun, setRunSession } from "../db/runs.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import type { SeatCommand } from "../seats/claude.js";
import { DEMO_SEAT_SCRIPT } from "./seat-script.js";

/** Demo mode listens here, so it can run beside a real Roundtable on 4545. */
export const DEMO_PORT = 4546;
export const DEMO_TABLE = "AI-News-Website";

export function isDemo(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): boolean {
  return argv.includes("--demo") || env.ROUNDTABLE_DEMO === "1";
}

/** The demo's own folder, inside Roundtable's data folder. */
export function demoDir(base: string): string {
  return path.join(base, "demo");
}

/** What the demo makes in its folder. Only these are removed on the next start. */
const DEMO_PARTS = ["roundtable.db", "roundtable.db-wal", "roundtable.db-shm", "worktrees", "tmp", DEMO_TABLE, "demo-seat.mjs"];

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args[0] ?? ""} failed in the demo repo: ${(r.stderr || r.error?.message || "").trim()}`);
}

/**
 * Starts the demo from scratch: removes what the last demo made, then makes a
 * small website repo to work on and the fake seat. Returns their paths.
 */
export function resetDemo(dir: string, remove: typeof rmSync = rmSync): { dbFile: string; repo: string; seatScript: string } {
  mkdirSync(dir, { recursive: true });
  for (const part of DEMO_PARTS) {
    try {
      remove(path.join(dir, part), { recursive: true, force: true });
    } catch (err) {
      // Windows doesn't delete what a program has open: the database of another demo, or a folder a terminal is in.
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EBUSY") {
        const why = part.startsWith("roundtable.db")
          ? "Demo mode is already running in another window. Close that one (Ctrl+C) first, or open its link again."
          : `Another program (a terminal, an editor or a File Explorer window) has ${path.join(dir, part)} open. Close it, then start the demo again.`;
        throw new Error(why, { cause: err });
      }
      throw err;
    }
  }

  const repo = path.join(dir, DEMO_TABLE);
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "README.md"), "# AI News Website\n\nA small news site, used by Roundtable's demo mode.\n");
  writeFileSync(path.join(repo, "index.html"), '<!doctype html>\n<title>AI News</title>\n<link rel="stylesheet" href="styles.css">\n<h1>AI News</h1>\n');
  writeFileSync(path.join(repo, "styles.css"), "body { font-family: system-ui, sans-serif; margin: 2rem; }\n");
  writeFileSync(path.join(repo, "src", "footer.html"), "<footer>AI News</footer>\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Roundtable demo");
  git(repo, "config", "user.email", "demo@roundtable.invalid");
  git(repo, "config", "core.autocrlf", "false");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "First version of the site");

  const seatScript = path.join(dir, "demo-seat.mjs");
  writeFileSync(seatScript, DEMO_SEAT_SCRIPT);
  return { dbFile: path.join(dir, "roundtable.db"), repo, seatScript };
}

/** The fake seat for one program: node running the demo script, which prints that program's format. */
export function demoSeat(script: string, seat: SeatId): () => SeatCommand {
  return () => ({ file: process.execPath, prefixArgs: [script, seat] });
}

const ROLES: Record<SeatId, string> = {
  claude: "Website and app code",
  agy: "Pages, writing and research",
  codex: "Tests, fixes and small features",
};

/** How long Codex CLI is out of usage in a fresh demo. */
const CODEX_BACK_MS = 20 * 60_000;

type SeedTask = { title: string; seat: SeatId; state: "done" | "review" | "needs_you" | "failed" | "waiting_for_limit" | "todo"; note?: string; /** What the Chair found in each round, when it didn't pass. */ found?: string[]; deps?: number[]; queued?: boolean; acceptance?: string[] };

/** The demo's tasks, oldest first. Queued ones start by themselves when the server is up. */
const TASKS: SeedTask[] = [
  { title: "Set up the newsletter signup form", seat: "claude", state: "done", note: "Signup form is in src/signup.html and posts to /api/subscribe. It shows a thank-you line after." },
  { title: "Add an RSS feed", seat: "codex", state: "done", note: "feed.xml is built from the article list. Linked in the page head." },
  { title: "Research which AI news sources allow quoting", seat: "agy", state: "review", note: "Five sources allow short quotes with a link back. The list is in notes/quoting.md." },
  { title: "Fix the mobile nav overlapping the logo", seat: "claude", state: "needs_you", found: ["The menu still covers the logo at 360px", "The logo is cut off at 320px", "The menu needs a second tap to close on a phone"], note: "The nav now wraps under the logo below 480px. Look at it on a phone before approving." },
  { title: "Move the site to the new color tokens", seat: "agy", state: "failed" },
  { title: "Speed up homepage image loading", seat: "claude", state: "todo", queued: true, acceptance: ["Images below the fold load lazily", "The hero image has a fixed size"] },
  { title: "Write the weekly AI news summary page", seat: "agy", state: "todo", queued: true, acceptance: ["A page at /weekly", "Five headlines with a line each"] },
  { title: "Add an Instagram link to the footer", seat: "codex", state: "waiting_for_limit", queued: true, acceptance: ["The footer shows an Instagram link", "It opens in a new tab"] },
  { title: "Add a dark mode toggle", seat: "claude", state: "todo", deps: [6], acceptance: ["A toggle in the header", "The choice is remembered"] },
];

/** Fills a fresh demo database: one table, three seats, tasks in every state, notes, a chat, and some usage. */
export function seedDemo(db: Database, repo: string, now: Date = new Date()): number {
  const tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, DEMO_TABLE).table.id;
  updateTable(db, tableId, {
    chairSeat: "claude",
    checker: "chair",
    maxRounds: 3,
    seats: (Object.keys(ROLES) as SeatId[]).map((seat) => ({ seat, role: ROLES[seat], enabled: true })),
  });

  const ids: number[] = [];
  for (const t of TASKS) {
    const deps = (t.deps ?? []).map((n) => ids[n - 1]).filter((d): d is number => d !== undefined);
    const task = createTask(db, {
      tableId,
      title: t.title,
      details: `${t.title}. (A made-up task in Roundtable's demo mode.)`,
      seat: t.seat,
      acceptance: t.acceptance ?? [],
      dependsOn: deps,
    });
    ids.push(task.id);
    const rounds = t.state === "todo" || t.state === "waiting_for_limit" ? 0 : (t.found?.length ?? 1);
    db.prepare("UPDATE tasks SET state = ?, queued = ?, round = ?, why_this_seat = ? WHERE id = ?").run(t.state, t.queued ? 1 : 0, rounds, `${SEAT_INFO[t.seat].name}: ${ROLES[t.seat].toLowerCase()}`, task.id);

    // Past runs with their checks, so the drawer has a log and runs today has a count.
    let last: CheckInfo | null = null;
    for (let round = 1; round <= rounds; round++) {
      const run = createRun(db, { taskId: task.id, seat: t.seat, round });
      if (last) tellRun(db, run.id, [last]);
      setRunSession(db, run.id, `demo-${task.id}`);
      addRunEvent(db, run.id, { kind: "status", text: `Starting ${SEAT_INFO[t.seat].name}.` });
      if (t.seat === "claude") addRunEvent(db, run.id, { kind: "rate_limit", info: claudeLimits(now) });
      if (t.state === "failed") {
        const why = `${SEAT_INFO[t.seat].name} reported an error. It said: the build failed after the color change (a made-up failure, to show how one looks).`;
        addRunEvent(db, run.id, { kind: "error", text: why });
        endRun(db, run.id, { status: "failed", exitCode: 1, error: why });
        continue;
      }
      addRunEvent(db, run.id, { kind: "text", text: `Done: ${t.title}.` });
      endRun(db, run.id, { status: "finished", exitCode: 0, summary: `Done: ${t.title}.` });
      const problem = t.found?.[round - 1];
      last = createCheck(db, { taskId: task.id, runId: run.id, round, checker: "chair", pass: problem === undefined, ...(problem ? { problems: [problem], feedback: "Fix this, then look at the page at 320, 360 and 480px." } : {}) });
      if (t.note && round === rounds) addNote(db, { tableId, taskId: task.id, runId: run.id, seat: t.seat, text: t.note });
    }
  }
  // Codex CLI comes back after a while, and its waiting task then starts by itself.
  setSavedOut(db, "codex", { until: new Date(now.getTime() + CODEX_BACK_MS).toISOString(), reason: "A run hit its limit", manual: false });
  addNote(db, { tableId, taskId: null, seat: null, text: "Keep pages light: no new fonts or big libraries without asking." });
  addMessage(db, { tableId, role: "user", text: "Make the homepage faster, add a weekly summary page and an Instagram link." });
  addMessage(db, { tableId, role: "chair", text: "Three tasks, one per seat, so they run side by side. Claude Code takes the images, the Antigravity CLI writes the summary page and the Codex CLI adds the link once it has usage again." });
  return tableId;
}

/** Claude's usage numbers for the demo, in the shape of its rate-limit events. */
export function claudeLimits(now: Date): Record<string, unknown> {
  const at = (h: number) => Math.floor(now.getTime() / 1000) + h * 3600;
  return {
    status: "allowed",
    rateLimitType: "five_hour",
    unifiedWindows: { five_hour: { utilization: 0.58, resetsAt: at(2), status: "allowed" }, seven_day: { utilization: 0.77, resetsAt: at(80), status: "allowed" } },
  };
}

/** What a made-up `agy usage` prints: high on the 5-hour window, so an alert shows. */
export function demoAgyUsage(now: Date = new Date()): string {
  const at = (h: number) => new Date(now.getTime() + h * 3600_000).toISOString();
  return JSON.stringify({ groups: { pro: { five_hour: { remaining_fraction: 0.18, reset_time: at(1.8) }, weekly: { remaining_fraction: 0.54, reset_time: at(100) } } } });
}

/** Every setup check passes in the demo. */
export function demoCheck(id: CheckId): CheckItem {
  const labels: Record<CheckId, string> = { git: "Git", gh: "GitHub CLI", claude: "Claude Code", agy: "Antigravity CLI", codex: "Codex CLI" };
  return { id, label: labels[id], optional: id === "gh" || id === "agy", status: "ok", version: "demo", detail: "Demo mode: pretend it's installed and signed in." };
}

export const demoChecks = (): CheckItem[] => CHECK_IDS.map(demoCheck);

function titleFrom(text: string): string {
  const t = text.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  const short = t.length > 70 ? `${t.slice(0, 67).trimEnd()}...` : t;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/** The fake Chair: plans any goal into three tasks, fills one-line tasks, and passes every check. */
export const demoChairCall: ChairCall = async ({ input, signal }) => {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1500);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (signal?.aborted) return { ok: false, error: "Stopped" };

  if (input.includes("# The one-line tasks")) {
    const section = input.split("# The one-line tasks")[1] ?? "";
    const tasks = [...section.matchAll(/^- #(\d+): (.+?)(?: \(the user picked|$)/gm)].map((m) => ({
      id: Number(m[1]),
      title: titleFrom(m[2] ?? "A task"),
      details: `${m[2] ?? ""}`.trim(),
      seat: "claude",
      why_this_seat: "Website code",
      acceptance: ["It works on the page", "Nothing else breaks"],
    }));
    return { ok: true, text: JSON.stringify({ summary: "Filled in by the demo Chair.", tasks }) };
  }
  if (input.includes("# What the branch changes")) {
    return { ok: true, text: JSON.stringify({ pass: true, problems: [], feedback_for_seat: "" }) };
  }
  const goal = /# The goal\n([\s\S]*?)\n\n#/.exec(input)?.[1]?.trim() || "the goal";
  const main = titleFrom(goal);
  // An AI that is out of usage gets no work, as with a real Chair.
  const free = (seat: SeatId): SeatId => (new RegExp(`^- "${seat}".*never assign it`, "m").test(input) ? "claude" : seat);
  return {
    ok: true,
    text: JSON.stringify({
      summary: `Three steps: the change itself, tests for it, and a short post about it. (The demo Chair plans every goal this way.)`,
      tasks: [
        { key: "t1", title: main, details: goal, seat: "claude", why_this_seat: "Website code", acceptance: ["It works on the page", "Nothing else breaks"], depends_on: [] },
        { key: "t2", title: `Add tests for: ${main}`, details: `Tests that cover: ${goal}`, seat: free("codex"), why_this_seat: "Tests and small fixes", acceptance: ["The tests pass"], depends_on: ["t1"] },
        { key: "t3", title: "Write a short post about the change", details: `A short post for the site's news page about: ${goal}`, seat: free("agy"), why_this_seat: "Writing", acceptance: ["Under 150 words"], depends_on: ["t1"] },
      ],
    }),
  };
};
