// What the Chair is told (A8). The whole request goes to `claude -p` on
// standard input, never on the command line (A15). Pure code, tested directly.
import { SEAT_INFO, STATE_LABELS, seatLabel, type AnySeatId, type SeatId, type SeatOut, type SeatUsage, type TableInfo, type TaskInfo, type UsageWindow } from "../../shared/types.js";
import { highestUse } from "../usage/readings.js";
import type { NoteLine } from "../runs/task-files.js";
import { redactSecrets } from "../secrets.js";
import { clip } from "../seats/claude-stream.js";

/** The only words on the command line. Fixed, never task-specific. */
export const CHAIR_PROMPT = "Your instructions are in the input above. Follow them and answer with one JSON object only.";

export type ChairContext = {
  table: TableInfo;
  /** Open tasks at the table (not Done), so the Chair doesn't plan them twice. */
  tasks: TaskInfo[];
  notes: NoteLine[];
  /** Runs started today per seat (A10). */
  runsToday: Record<SeatId, number>;
  /** Each seat's 5-hour and weekly usage where it reports it; null = not known. */
  usage: Record<SeatId, SeatUsage | null> | null;
  /** The stop-assigning threshold in %. */
  stopAt: number;
  /** Seats out of usage right now (A10); missing = none. */
  out?: Partial<Record<SeatId, SeatOut | null>>;
};

function windowText(label: string, w: UsageWindow | null): string | null {
  if (!w) return null;
  if (w.reset) return `${label} reset since the last reading`;
  const when = w.resetsAt ? `, resets ${w.resetsAt}` : "";
  return `${label} ${Math.round(w.pct)}% used${when}`;
}

function usageText(u: SeatUsage | null | undefined): string {
  if (!u) return "limits not reported";
  const parts = [windowText("5-hour", u.fiveHour), windowText("weekly", u.weekly)].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "limits not reported";
}

function seatsSection(ctx: ChairContext): string[] {
  const { table } = ctx;
  const lines = ["# Seats you can assign", "Every seat works on its own in its own copy of the repo: it edits files, runs commands, and Roundtable commits and opens the pull request."];
  for (const s of table.seats.filter((x) => x.enabled)) {
    const info = SEAT_INFO[s.seat];
    const chair = s.seat === table.chairSeat ? " You sit in this seat as the Chair." : "";
    const out = ctx.out?.[s.seat];
    const full = out
      ? ` FULL (out of usage${out.until ? ` until ${out.until}` : ""}): never assign it.`
      : (highestUse(ctx.usage?.[s.seat] ?? null) ?? 0) >= ctx.stopAt
        ? ` FULL (at or above ${ctx.stopAt}%): never assign it.`
        : "";
    lines.push(
      `- "${s.seat}" (${info.name}). Role: ${s.role || info.defaultRole}. Good at: ${info.strengths}. Usage: ${usageText(ctx.usage?.[s.seat])}; ${ctx.runsToday[s.seat] ?? 0} runs today.${full}${chair}`,
    );
  }
  const off = table.seats.filter((x) => !x.enabled);
  if (off.length > 0) lines.push(`- Turned off, never assign: ${off.map((s) => `"${s.seat}"`).join(", ")}.`);
  lines.push(
    "",
    "# How to pick a seat",
    "Pick, for each task, the seat that will get it right while spending the least usage:",
    "1. Fit first: the seat whose role and strengths match the task. Hard or risky code (many files, tricky bugs, UI) goes to the most careful coder; research, writing, captions and media work go to the seat that is good at those; small, well-scoped code (a fix, tests, a script) can go to a lighter seat.",
    "2. Then usage: when two seats fit about equally, pick the one with the most room left (lowest % used, or fewer runs today when no % is reported). Spread work so no one seat runs out.",
    `3. Never pick a seat marked FULL. Roundtable refuses those (stop threshold ${ctx.stopAt}%).`,
    "Say in why_this_seat, in a few words, why this seat fits and, when usage decided it, that it has more room.",
  );
  return lines;
}

function projectSection(ctx: ChairContext): string[] {
  const { table } = ctx;
  return [
    "# The project",
    `${table.name}, a git repo${table.githubRepo ? ` on GitHub (${table.githubRepo})` : ""}, base branch \`${table.baseBranch}\`.`,
    "Roundtable gives each automatic seat its own copy of the repo on a branch it made, commits what is left over, and the user merges. So never put git steps (branches, commits, pushing, merging) in a task's details or acceptance criteria.",
  ];
}

function tasksSection(ctx: ChairContext, skip: readonly number[] = []): string[] {
  const open = ctx.tasks.filter((t) => t.state !== "done" && !skip.includes(t.id));
  const lines = ["# Open tasks at this table (already planned: don't plan them again)"];
  if (open.length === 0) lines.push("- None.");
  for (const t of open.slice(-30)) {
    const who = t.seat ? SEAT_INFO[t.seat].name : "no seat yet";
    lines.push(`- #${t.id} [${STATE_LABELS[t.state]}, ${who}] ${clip(t.title, 160)}`);
  }
  return lines;
}

function notesSection(ctx: ChairContext): string[] {
  const lines = ["# Latest team notes"];
  if (ctx.notes.length === 0) lines.push("- None yet.");
  for (const n of ctx.notes) {
    const who = n.seat ? seatLabel(n.seat) : "The user";
    lines.push(`- ${who}${n.taskId !== null ? ` (task ${n.taskId})` : ""}: ${clip(n.text.replace(/\s*\r?\n\s*/g, " / "), 400)}`);
  }
  return lines;
}

const PLAN_TYPE = `type Plan = {
  summary: string;              // one or two plain sentences for the user: what the plan does
  tasks: Array<{
    key: string;                // "t1", "t2", ... used by depends_on
    title: string;              // short, starts with a verb
    details: string;            // what to do, in plain words: where, what, what not to touch
    seat: "claude" | "agy" | "codex";
    why_this_seat: string;      // one short line, shown on the card
    acceptance: string[];       // 2 to 5 checkable criteria
    depends_on: string[];       // keys of tasks that must be merged first; usually []
  }>;
};`;

const FILL_TYPE = `type Fill = {
  summary: string;              // one plain sentence for the user
  tasks: Array<{
    id: number;                 // the task's number, as given above
    title: string;              // short, starts with a verb
    details: string;            // what to do, in plain words: where, what, what not to touch
    seat: "claude" | "agy" | "codex";
    why_this_seat: string;      // one short line, shown on the card
    acceptance: string[];       // 2 to 5 checkable criteria
  }>;
};`;

const HOW_TO_PLAN = [
  "# How to plan",
  "- Use as few tasks as the goal needs (often 1 to 3). One task is one seat's piece of work.",
  "- Don't split one code change into several tasks for the same seat; a seat can do a whole change in one go.",
  "- Only use depends_on when a task really needs another task's result first. Tasks for different seats run at the same time; one seat does its tasks one after another.",
  "- Details and acceptance criteria must be concrete enough that someone who never saw the goal can do and check the work.",
  "- Never ask anyone to read, print or copy .env files or other secrets.",
];

function retrySection(retry: Retry | undefined): string[] {
  if (!retry) return [];
  return [
    "",
    "# Your last answer couldn't be used",
    "Roundtable checked it and found:",
    retry.problem,
    "",
    "Your last answer started like this:",
    "```",
    clip(retry.answer, 1500),
    "```",
    "Answer again with a corrected JSON object.",
  ];
}

export type Retry = { answer: string; problem: string };

function finish(lines: string[]): string {
  return redactSecrets(lines.join("\n")) + "\n";
}

/** The request for planning a goal (A8). */
export function planPrompt(ctx: ChairContext, goal: string, retry?: Retry): string {
  return finish([
    "You are the Chair at a Roundtable: a team of AI seats working on one project. You plan the work and pick a seat for each task. You don't do the work yourself, and you have no tools.",
    "",
    "# The goal",
    goal.trim(),
    "",
    ...projectSection(ctx),
    "",
    ...seatsSection(ctx),
    "",
    ...tasksSection(ctx),
    "",
    ...notesSection(ctx),
    "",
    ...HOW_TO_PLAN,
    "",
    "# Your answer",
    "Answer with one JSON object of this TypeScript type, and nothing else: no prose, no code fence.",
    PLAN_TYPE,
    ...retrySection(retry),
  ]);
}

/** The request for filling in one-line tasks (A6): a full title, details, seat and done-when for each. */
export function fillPrompt(ctx: ChairContext, tasks: TaskInfo[], retry?: Retry): string {
  const lines = [
    "You are the Chair at a Roundtable: a team of AI seats working on one project. The user wrote some tasks in one line. For each, write a clear title, details, the best seat and checkable acceptance criteria. Keep what the user meant; don't add work they didn't ask for. You don't do the work yourself, and you have no tools.",
    "",
    "# The one-line tasks",
  ];
  for (const t of tasks) {
    lines.push(`- #${t.id}: ${t.details.trim() || t.title}${t.seat ? ` (the user picked "${t.seat}"; keep it unless it can't do this at all)` : ""}`);
  }
  return finish([
    ...lines,
    "",
    ...projectSection(ctx),
    "",
    ...seatsSection(ctx),
    "",
    ...tasksSection(ctx, tasks.map((t) => t.id)),
    "",
    ...notesSection(ctx),
    "",
    "# Your answer",
    `Answer with one JSON object of this TypeScript type, and nothing else: no prose, no code fence. Include every task above exactly once: ${tasks.map((t) => t.id).join(", ")}.`,
    FILL_TYPE,
    ...retrySection(retry),
  ]);
}

const CHECK_TYPE = `type Check = {
  pass: boolean;                // true only when every "done when" item is met and nothing is broken
  problems: string[];           // what is wrong or missing, one short item each; [] when it passes
  feedback_for_seat: string;    // when it fails: what the seat must change, in plain steps; "" when it passes
};`;

export type CheckRequest = {
  table: TableInfo;
  task: TaskInfo;
  round: number;
  seat: AnySeatId;
  /** The seat's own final message. */
  summary: string | null;
  /** The check command and its result, when one ran. */
  command: { line: string; passed: boolean; output: string } | null;
  /** What the branch changes against its base, trimmed (secret files left out). */
  diff: { stat: string; patch: string; truncated: boolean };
};

/** The request for checking a finished run (A8 step 2). */
export function checkPrompt(req: CheckRequest, retry?: Retry): string {
  const { task } = req;
  const lines = [
    "You are the Chair at a Roundtable: a team of AI seats working on one project. A seat finished a task. You check its work: does it meet every \"done when\" item, without breaking anything? You don't fix anything yourself, and you have no tools.",
    "",
    `# Task ${task.id}: ${task.title}`,
    task.details.trim() || task.title,
    "",
    "## Done when",
    ...(task.acceptance.length > 0 ? task.acceptance.map((c) => `- ${c}`) : ["- The task above is done and nothing else is broken."]),
    "",
    `Seat: ${seatLabel(req.seat)}. Round ${req.round} of ${req.table.maxRounds}.`,
    "",
    "# The project's check command",
  ];
  if (req.command) {
    lines.push(`\`${req.command.line}\` ${req.command.passed ? "passed" : "FAILED"}. The end of its output:`, "```", req.command.output || "(no output)", "```");
    if (!req.command.passed) lines.push("A failed check command means the check fails.");
  } else {
    lines.push(
      "None is set for this table, so nothing has run the tests or the linter, and the seat may not be allowed to run them either.",
      "Judge the code itself. Don't fail the work only because a test or lint result can't be shown; if that is the only gap, pass it and say in a problem that a check command would prove it.",
    );
  }
  lines.push("", "# What the seat said when it finished", req.summary?.trim() ? clip(req.summary.trim(), 4000) : "(nothing)");
  lines.push("", "# What the branch changes");
  if (!req.diff.stat.trim() && !req.diff.patch.trim()) {
    lines.push("Nothing: the branch has no changes.");
  } else {
    lines.push("```", req.diff.stat.trim(), "```", "", "```diff", req.diff.patch.trim(), "```");
    if (req.diff.truncated) lines.push("(The diff was cut short to fit. Judge what you can see; don't fail it only for the part you can't.)");
  }
  lines.push(
    "",
    "# How to check",
    "- Pass when the work does what the task asks and meets each \"done when\" item. Small style choices are not problems.",
    "- Fail when an item is not met, something is clearly broken, or the check command failed. Then say exactly what to change.",
    "- The seat works on its own branch and Roundtable opens the pull request; never ask for git steps.",
    "",
    "# Your answer",
    "Answer with one JSON object of this TypeScript type, and nothing else: no prose, no code fence.",
    CHECK_TYPE,
    ...retrySection(retry),
  );
  return finish(lines);
}
