// What the Chair is told (A8). The whole request goes to the Chair's CLI on
// standard input, never on the command line (A15). Pure code, tested directly.
import { SEAT_INFO, STATE_LABELS, seatLabel, shownPct, type AnySeatId, type PlanInfo, type SeatId, type SeatOut, type SeatUsage, type TableInfo, type TaskInfo, type UsageWindow } from "../../shared/types.js";
import { DIFFICULTIES, TASK_KINDS } from "../../shared/models.js";
import { assignableSeats, seatProblem, type SeatView } from "../../shared/usable.js";
import type { EarlierAsk, UserNote } from "../runs/notes.js";
import { roundAtStart, type NoteLine } from "../runs/task-files.js";
import { HIDDEN, redactSecrets } from "../secrets.js";
import { clip } from "../seats/claude-stream.js";

/** The only words on the command line. Fixed, never task-specific. */
export const CHAIR_PROMPT = "Your instructions are in the input above. Follow them and answer with one JSON object only.";

export type ChairContext = {
  table: TableInfo;
  /** Open tasks at the table (not Done), so the Chair doesn't plan them twice. */
  tasks: TaskInfo[];
  /** The other plans being made or waiting for the user; missing = none. */
  plans?: PlanInfo[];
  notes: NoteLine[];
  /** Runs started today per seat (A10). */
  runsToday: Record<SeatId, number>;
  /** Each seat's 5-hour and weekly usage where it reports it; null = not known. */
  usage: Record<SeatId, SeatUsage | null> | null;
  /** The stop-assigning threshold in %. */
  stopAt: number;
  /** Seats out of usage right now (A10); missing = none. */
  out?: Partial<Record<SeatId, SeatOut | null>>;
  /** Which seats are installed and signed in; missing = not known. */
  setup?: SeatView["setup"];
  /** How each seat's checked runs went at this computer (run_outcomes); missing = none yet. */
  track?: Partial<Record<SeatId, { runs: number; passed: number } | null>>;
};

function windowText(label: string, w: UsageWindow | null): string | null {
  if (!w) return null;
  if (w.reset) return `${label} reset since the last reading`;
  const when = w.resetsAt ? `, resets ${w.resetsAt}` : "";
  return `${label} ${shownPct(w.pct)}% used${when}`;
}

function usageText(u: SeatUsage | null | undefined): string {
  if (!u) return "limits not reported";
  const parts = [windowText("5-hour", u.fiveHour), windowText("weekly", u.weekly)].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "limits not reported";
}

function seatView(ctx: ChairContext): SeatView {
  const none = { claude: null, agy: null, codex: null };
  const unknown = { status: "unknown" } as const;
  return { seats: ctx.usage ?? none, out: { ...none, ...ctx.out }, stopAt: ctx.stopAt, setup: ctx.setup ?? { claude: unknown, agy: unknown, codex: unknown } };
}

function seatsSection(ctx: ChairContext): string[] {
  const { table } = ctx;
  const view = seatView(ctx);
  const open = assignableSeats(table, view);
  const refused = table.seats.some((s) => s.enabled && !open.includes(s.seat));
  const lines = ["# Seats you can assign", "Every seat works on its own in its own copy of the repo: it edits files, runs commands, and Roundtable commits and opens the pull request."];
  // One that isn't on this computer can't work at all, so it isn't described like a choice.
  const missing = (seat: SeatId) => !open.includes(seat) && seatProblem(seat, table, view)?.why === "missing";
  for (const s of table.seats.filter((x) => x.enabled && !missing(x.seat))) {
    const info = SEAT_INFO[s.seat];
    const out = ctx.out?.[s.seat];
    const why = seatProblem(s.seat, table, view)?.why;
    const until = out?.until ? ` until ${out.until}` : "";
    // Roundtable refuses only what isn't in `open`: when no seat has room, a nearly full one may still get work.
    const full = open.includes(s.seat)
      ? why === "full"
        ? " Nearly full, but no other seat has room, so you may assign it."
        : why === "out"
          ? ` Out of usage${until}, but so is every other seat, so you may assign it. Its tasks wait until then.`
          : ""
      : why === "signed-out"
        ? " NOT SIGNED IN: never assign it."
        : why === "out"
          ? ` FULL (out of usage${until}): never assign it.`
          : why === "full"
            ? ` FULL (at or above ${ctx.stopAt}%): never assign it.`
            : "";
    const t = ctx.track?.[s.seat];
    const track = t && t.runs > 0 ? ` Checked runs here: ${t.passed} of ${t.runs} passed.` : "";
    lines.push(
      `- "${s.seat}" (${info.name}). Role: ${s.role || info.defaultRole}. Good at: ${info.strengths}. Usage: ${usageText(ctx.usage?.[s.seat])}; ${ctx.runsToday[s.seat] ?? 0} runs today.${track}${full}`,
    );
  }
  const gone = table.seats.filter((x) => x.enabled && missing(x.seat));
  if (gone.length > 0) lines.push(`- Not on this computer, never assign: ${gone.map((s) => `"${s.seat}"`).join(", ")}.`);
  const off = table.seats.filter((x) => !x.enabled);
  if (off.length > 0) lines.push(`- Turned off, never assign: ${off.map((s) => `"${s.seat}"`).join(", ")}.`);
  lines.push(
    "",
    "# Kind, difficulty and seat",
    "For each task, say what kind of work it is and how hard it is. Roundtable then picks the seat, the model and the effort in code: the least usage that is still likely to pass the check, from what has passed and failed at this computer before. So be honest about difficulty; that is what decides how much usage a task gets.",
    `- kind: one of ${TASK_KINDS.map((k) => `"${k}"`).join(", ")}.`,
    "- difficulty: \"easy\" = small and well scoped (one or two files, a clear fix, a test, a script, docs). \"medium\" = an ordinary feature or fix across a few files. \"hard\" = many files, tricky logic, concurrency, security, data migrations, or a design decision.",
    "- seat: the seat whose role and strengths fit best. Roundtable uses it only to break a near tie. No seat is better by default, including the one you run on: don't favor any.",
    "- not_for: the seats whose role says they must not do this kind of work (\"never code\", \"captions only\"). Roundtable never gives the task to those. Only what the role itself rules out, not a seat that fits less well; usually [].",
    ...(refused ? [`- Never pick a seat marked "never assign it". Roundtable refuses those (it stops giving work at ${ctx.stopAt}% used).`] : []),
    "Say in why_this_seat, in a few words, why this seat fits.",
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

const MAX_OPEN = 200;

function tasksSection(ctx: ChairContext, skip: readonly number[] = []): string[] {
  const open = ctx.tasks.filter((t) => t.state !== "done" && !skip.includes(t.id));
  const lines = ["# Open tasks at this table (already planned: don't plan them again)"];
  if (open.length === 0) lines.push("- None.");
  // Named so that they aren't planned twice; the newest when there are very many.
  if (open.length > MAX_OPEN) lines.push(`- ${open.length - MAX_OPEN} older ones that aren't listed here.`);
  const filled = new Map((ctx.plans ?? []).flatMap((p) => (p.kind === "fill" ? (p.draft?.tasks ?? []).map((t) => [t.id, t.title] as const) : [])));
  for (const t of open.slice(-MAX_OPEN)) {
    const who = t.seat ? SEAT_INFO[t.seat].name : "no seat yet";
    const next = filled.get(t.id);
    lines.push(`- #${t.id} [${STATE_LABELS[t.state]}, ${who}] ${clip(t.title, 160)}${next ? `. The new details wait for approval: ${clip(next, 160)}` : ""}`);
  }
  return [...lines, ...plansSection(ctx)];
}

const MAX_WAITING = 20;

/** Plans the user asked for and hasn't approved yet: no tasks so far, but no news either. */
function plansSection(ctx: ChairContext): string[] {
  const goals = (ctx.plans ?? []).filter((p) => p.kind === "goal").slice(-MAX_WAITING);
  if (goals.length === 0) return [];
  const lines = ["", "# Plans that wait for the user's approval", "These tasks are planned already, so don't plan them again. The user may mean one of them (\"it\"): then plan only what is new, and say in the details what it builds on."];
  for (const p of goals) {
    lines.push(`- "${clip(p.goal.replace(/\s+/g, " "), 300)}":${p.draft ? "" : " being planned right now"}`);
    if (p.kind === "goal") for (const t of p.draft?.tasks ?? []) lines.push(`  - ${clip(t.title, 160)} (${SEAT_INFO[t.seat].name})`);
  }
  return lines;
}

/** The notes the user wrote for everyone, whole. Empty when there are none. */
function rulesSection(notes: readonly NoteLine[], what: string): string[] {
  const rules = notes.filter((n) => n.seat === null);
  return rules.length === 0 ? [] : ["# The user's notes for everyone", what, ...rules.map((n) => `- ${n.text.trim().replace(/\s*\r?\n\s*/g, "\n  ")}`)];
}

function notesSection(ctx: ChairContext): string[] {
  const lines = rulesSection(ctx.notes, "They hold for every task at this table. Plan within them, unless the user's goal says otherwise.");
  if (lines.length > 0) lines.push("");
  lines.push("# Latest team notes");
  const team = ctx.notes.filter((n) => n.seat !== null);
  if (team.length === 0) lines.push("- None yet.");
  for (const n of team) {
    lines.push(`- ${seatLabel(n.seat)}${n.taskId !== null ? ` (task ${n.taskId})` : ""}: ${clip(n.text.replace(/\s*\r?\n\s*/g, " / "), 400)}`);
  }
  return lines;
}

const PLAN_TYPE = `type Plan = {
  summary: string;              // one or two plain sentences for the user: what the plan does
  tasks: Array<{
    key: string;                // "t1", "t2", ... used by depends_on
    title: string;              // short, starts with a verb
    details: string;            // what to do, in plain words: where, what, what not to touch
    kind: KIND;                 // what kind of work it is
    difficulty: DIFFICULTY;     // how hard it is
    seat: "claude" | "agy" | "codex";
    not_for: Array<"claude" | "agy" | "codex">; // seats whose role rules this task out; usually []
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
    kind: KIND;                 // what kind of work it is
    difficulty: DIFFICULTY;     // how hard it is
    seat: "claude" | "agy" | "codex";
    not_for: Array<"claude" | "agy" | "codex">; // seats whose role rules this task out; usually []
    why_this_seat: string;      // one short line, shown on the card
    acceptance: string[];       // 2 to 5 checkable criteria
  }>;
};`;

const WORD_TYPES = `type KIND = ${TASK_KINDS.map((k) => `"${k}"`).join(" | ")};
type DIFFICULTY = ${DIFFICULTIES.map((d) => `"${d}"`).join(" | ")};`;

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
  const text = redactSecrets(lines.join("\n"));
  // Right after the first paragraph, before anything that holds one.
  const said = text.includes(HIDDEN) ? text.replace("\n\n", () => `\n\n"${HIDDEN}" below stands where Roundtable hid something that looks like a key or password. The real text is in the file or note itself, so it isn't a mistake there.\n\n`) : text;
  return `${said}\n`;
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
    WORD_TYPES,
    PLAN_TYPE,
    ...retrySection(retry),
  ]);
}

/** Is the title only the first words of the details ("Captions for tonight…")? Then it says nothing more. */
function shortens(title: string, details: string): boolean {
  const words = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  return words(details).startsWith(words(title).replace(/…$/, ""));
}

/** The request for filling in one-line tasks (A6): a full title, details, seat and done-when for each. */
export function fillPrompt(ctx: ChairContext, tasks: TaskInfo[], retry?: Retry): string {
  const lines = [
    "You are the Chair at a Roundtable: a team of AI seats working on one project. The user wrote some tasks in one line. For each, write a clear title, details, the best seat and checkable acceptance criteria. Keep what the user meant; don't add work they didn't ask for. You don't do the work yourself, and you have no tools.",
    "",
    "# The one-line tasks",
  ];
  const free = assignableSeats(ctx.table, seatView(ctx));
  for (const t of tasks) {
    const on = ctx.table.seats.find((s) => s.seat === t.seat)?.enabled;
    const picked = !t.seat
      ? ""
      : on
        ? ` (the user picked "${t.seat}"; keep it unless it can't do this at all${free.includes(t.seat) ? "" : ', also when it is marked "never assign it" below'})`
        : ` (the user picked "${t.seat}", which is turned off now: pick another seat)`;
    const details = t.details.trim();
    if (!details || shortens(t.title, details)) lines.push(`- #${t.id}: ${details || t.title}${picked}`);
    else lines.push(`- #${t.id}${picked}`, `  Title: ${t.title}`, `  Details: ${details.replace(/\r?\n/g, "\n  ")}`);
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
    WORD_TYPES,
    FILL_TYPE,
    ...retrySection(retry),
  ]);
}

const CHECK_TYPE = `type Check = {
  pass: boolean;                // true when every "done when" item is met and nothing is broken
  problems: string[];           // only what fails the check, one short item each; [] when it passes
  feedback_for_seat: string;    // when it fails: what the seat must change, in plain steps; "" when it passes
  minor?: string[];             // small things worth a look that don't fail the check (shown to the user, not sent back)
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
  diff: { stat: string; patch: string; truncated: boolean; cut?: string[] };
  /** Files the runs made that .gitignore skips: in the folder the check command ran in, but not in the pull request. */
  leftOut?: string[];
  /** The table's notes. The Chair gets the ones the user wrote. */
  notes?: NoteLine[];
  /** What the user asked for after earlier rounds, oldest first: it wins over the task's text. */
  userNotes?: UserNote[];
  /** What the Chair asked for when it failed the last round, so a later round checks that and doesn't move the goalposts. */
  earlier?: EarlierAsk | null;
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
    `Seat: ${seatLabel(req.seat)}. ${roundAtStart(req.round, req.table.maxRounds)}.`,
    "",
    "# The project's check command",
  ];
  if (req.command) {
    lines.push(`\`${req.command.line}\` ${req.command.passed ? "passed" : "FAILED"}. The end of its output:`, "```", req.command.output || "(no output)", "```");
    if (!req.command.passed) lines.push("A failed check command means the check fails.");
  } else {
    lines.push(
      "None is set for this table, so nothing has run the tests or the linter, and the seat may not be allowed to run them either.",
      "So the diff is all the evidence there is: read it closely. Don't fail the work only because a test or lint result can't be shown, but do fail it for any real bug you can see in the code.",
    );
  }
  const rules = rulesSection(
    req.notes ?? [],
    "Every seat was told to follow these in every task. Fail work that breaks one that concerns it, and name the note. Where this task's own text asks for something else, the task wins.",
  );
  if (rules.length > 0) lines.push("", ...rules);
  const userNotes = req.userNotes ?? [];
  if (userNotes.length > 0) {
    lines.push(
      "",
      "# What the user asked for since",
      "The user's own words after earlier rounds, oldest first. They win over the task's text, its \"done when\" list and anything you asked for, and a later one wins over an earlier one. Check that the work does what they say, and never fail it for that.",
    );
    for (const n of userNotes) {
      const edited = n.beforeEdit ? " (the user changed the task's text after this, so the text wins where they differ)" : "";
      lines.push("", `After round ${n.round}${edited}:`, clip(n.text, 4000));
    }
  }
  if (req.earlier && (req.earlier.problems.length > 0 || req.earlier.feedback?.trim())) {
    const { round, problems, feedback, answered } = req.earlier;
    lines.push("", answered ? `# What you asked for before the user's last words (round ${round})` : `# What you asked for last time (round ${round})`);
    for (const p of problems) lines.push(`- ${clip(p, 400)}`);
    if (feedback?.trim()) lines.push("", clip(feedback.trim(), 1500));
    lines.push(
      "",
      `${answered ? "The user has read this. Where their words above differ from it, theirs win, and that point is settled. " : ""}Check these first. Fail again only if one of them is still not done, or the new changes broke something. Don't raise new problems you could have raised last round, unless one is a real bug that breaks a "done when" item.`,
    );
  }
  lines.push("", "# What the seat said when it finished", req.summary?.trim() ? clip(req.summary.trim(), 4000) : "(nothing)");
  lines.push("", "# What the branch changes");
  if (!req.diff.stat.trim() && !req.diff.patch.trim()) {
    lines.push("Nothing: the branch has no changes.");
  } else {
    lines.push("```", req.diff.stat.trim(), "```", "", "```diff", req.diff.patch.trim(), "```");
    if (req.diff.truncated) lines.push(`(The diff was cut short to fit${req.diff.cut?.length ? `: you don't see all of ${clip(req.diff.cut.join(", "), 2000)}` : ""}. Judge what you can see; don't fail it only for the part you can't. The user is told which files you didn't see in full.)`);
  }
  if (req.leftOut?.length) {
    lines.push(
      "",
      "# Files that won't be in the pull request",
      "The seat made these, but `.gitignore` skips them, so they are not in the diff. The check command still saw them, so it can pass although the project on GitHub misses them:",
      ...req.leftOut.slice(0, 50).map((f) => `- ${f}`),
      "If the changes need one of them to work (code imports it, a page links to it), fail and name it: the seat must move it or add an exception to `.gitignore`. Files a tool can make again are fine.",
    );
  }
  lines.push(
    "",
    "# How to check",
    "- Read the diff yourself, line by line. What the seat said is a claim, not evidence: never pass on its word alone.",
    "- Look for real bugs: wrong logic, off-by-one and edge cases that normal use will hit, errors that aren't handled, new code that is never called or wired in, missing imports or files, mismatched names or types, and a \"done when\" item that is met only on paper.",
    `- Judge the work against the task and its "done when" list${userNotes.length > 0 ? ", as the user's own words changed them" : ""}${rules.length > 0 ? ", and the user's notes for everyone" : ""}, nothing more. Pass when it does what the task asks, meets each item and has none of those bugs.`,
    "- Not reasons to fail: style, naming, rare edge cases normal use won't hit, hardening or extras the task didn't ask for, and anything the task gives the seat no way to fill in, like a placeholder domain (example.com) when the project has no real one, or a value only the user knows. Put those in `minor` and pass.",
    "- Fail only when an item is not met, you find a real bug, or the check command failed. Then say exactly what to change, file by file. Every problem must be something the seat can fix by changing files in this project.",
    "- If nothing needs to change, pass. Never fail with feedback that says no changes are needed.",
    "- The seat works on its own branch and Roundtable opens the pull request; never ask for git steps.",
    "",
    "# Your answer",
    "Answer with one JSON object of this TypeScript type, and nothing else: no prose, no code fence.",
    CHECK_TYPE,
    ...retrySection(retry),
  );
  return finish(lines);
}
