// What the Chair is told (A8). The whole request goes to `claude -p` on
// standard input, never on the command line (A15). Pure code, tested directly.
import { SEAT_INFO, STATE_LABELS, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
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
  /** Runs started today per seat: the only usage Roundtable can count yet (A10). */
  runsToday: Record<SeatId, number>;
};

/** What each kind of seat can do, in words the Chair can plan with. */
const MODE_TEXT = {
  automatic: "works on its own in a copy of the repo: it edits files, runs commands and commits",
  "hands-on": "the user works in the Antigravity app by hand; good when they want to steer",
  handoff: "the user pastes the task into a chat app and pastes the answer back; it can't edit files, so use it for research, ideas and writing",
} as const;

function seatsSection(ctx: ChairContext): string[] {
  const { table } = ctx;
  const lines = ["# Seats you can assign"];
  for (const s of table.seats.filter((x) => x.enabled)) {
    const info = SEAT_INFO[s.seat];
    const chair = s.seat === table.chairSeat ? " You sit in this seat as the Chair." : "";
    lines.push(`- "${s.seat}" (${info.name}). Role: ${s.role || info.defaultRole}. How: ${MODE_TEXT[info.mode]}. Runs today: ${ctx.runsToday[s.seat] ?? 0}.${chair}`);
  }
  const off = table.seats.filter((x) => !x.enabled);
  if (off.length > 0) lines.push(`- Turned off, never assign: ${off.map((s) => `"${s.seat}"`).join(", ")}.`);
  lines.push(
    "",
    "Usage: Roundtable can't read the seats' usage limits yet, only how many runs each had today. No seat is out of usage right now.",
    "Rules: give each task to the seat whose role fits it best. When two seats fit, prefer the one with fewer runs today. Code changes go to an automatic seat.",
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
    const who = n.seat ? SEAT_INFO[n.seat].name : "The user";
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
    seat: "claude" | "agy" | "agy-app" | "gemini-app" | "chatgpt";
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
    seat: "claude" | "agy" | "agy-app" | "gemini-app" | "chatgpt";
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
  seat: SeatId;
  /** The seat's own final message (or the pasted answer, for a chat-app handoff). */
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
    `Seat: ${SEAT_INFO[req.seat].name}. Round ${req.round} of ${req.table.maxRounds}.`,
    "",
    "# The project's check command",
  ];
  if (req.command) {
    lines.push(`\`${req.command.line}\` ${req.command.passed ? "passed" : "FAILED"}. The end of its output:`, "```", req.command.output || "(no output)", "```");
    if (!req.command.passed) lines.push("A failed check command means the check fails.");
  } else {
    lines.push("None is set for this table.");
  }
  lines.push("", "# What the seat said when it finished", req.summary?.trim() ? clip(req.summary.trim(), 4000) : "(nothing)");
  lines.push("", "# What the branch changes");
  if (!req.diff.stat.trim() && !req.diff.patch.trim()) {
    lines.push(SEAT_INFO[req.seat].mode === "handoff" ? "Nothing: this seat answers in chat, so judge the answer above." : "Nothing: the branch has no changes.");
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
