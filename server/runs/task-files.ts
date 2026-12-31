// The two files every run reads (A9): .roundtable/TASK.md and CONTEXT.md.
// The prompt on the command line is always the same short line (A15); the real
// content lives here.
import { SEAT_INFO, seatLabel, type AnySeatId, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { redactSecrets } from "../secrets.js";
import { INTERRUPTED_TEXT, TAKEN_OVER_TEXT } from "./resume.js";

/** The fixed prompt (A15). Never anything task-specific. */
export const FIXED_PROMPT = "Read .roundtable/TASK.md and .roundtable/CONTEXT.md, then do the task.";

export type NoteLine = { seat: AnySeatId | null; taskId: number | null; text: string; createdAt: string };
/** Another task with unmerged work. `paused`: it stopped halfway. `files` is what its branch is changing. */
export type BusyTask = Pick<TaskInfo, "id" | "title" | "seat" | "branch"> & { files?: string[]; moreFiles?: number; waitingToMerge?: boolean; paused?: "limit" | "failed" };

/**
 * "round 2 of 3", or for a round past the table's limit (feedback you sent after
 * the last round) "round 4, one more than the 3 set for this table".
 */
export function roundOf(round: number, maxRounds: number): string {
  return round <= maxRounds ? `round ${round} of ${maxRounds}` : `round ${round}, ${round === maxRounds + 1 ? "one " : ""}more than the ${maxRounds} set for this table`;
}

/** roundOf with a capital first letter, for the start of a sentence. */
export function roundAtStart(round: number, maxRounds: number): string {
  const text = roundOf(round, maxRounds);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function taskMarkdown(task: TaskInfo, opts: { seat: SeatId; branch: string; round: number; maxRounds: number; feedback?: string | null; interrupted?: boolean; takenOver?: boolean; leftOut?: string[]; guides?: string[]; platform?: NodeJS.Platform }): string {
  const lines = [`# Task ${task.id}: ${task.title}`, ""];
  lines.push(task.details.trim() || task.title, "");
  lines.push("## Done when");
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- ${c}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("");
  lines.push(`${roundAtStart(opts.round, opts.maxRounds)}.`);
  if (opts.interrupted) lines.push("", "## You were interrupted", INTERRUPTED_TEXT);
  else if (opts.takenOver) lines.push("", "## Work on this has begun", TAKEN_OVER_TEXT);
  if (opts.feedback?.trim()) lines.push("", "## Feedback from the last check", opts.feedback.trim());
  if (opts.leftOut?.length) {
    lines.push(
      "",
      "## Files that aren't in the pull request",
      "Earlier rounds made these, but `.gitignore` skips them, so no commit holds them. If the project needs one, move it or add an exception to `.gitignore`:",
      ...opts.leftOut.slice(0, 50).map((x) => `- ${x}`),
    );
  }
  lines.push(
    "",
    "## How to work",
    `- You are the ${SEAT_INFO[opts.seat].name} seat at a Roundtable. This folder is your own copy of the project, on the branch \`${opts.branch}\`.`,
    ...(opts.guides?.length
      ? [`- Before you start, read the project's own instructions and follow them: ${opts.guides.map((g) => `\`${g}\``).join(", ")}${opts.guides.includes(".claude/skills/") ? " (from the skills, only what fits this task)" : ""}. A line like \`@docs/style.md\` in them means: read that file too. Folders you work in can have a CLAUDE.md of their own.`]
      : []),
    "- Work only inside this folder. Don't switch branches, push, or merge; Roundtable and the user do that.",
    "- Never use `git stash`: the stash is shared with the user's own folder and the other seats, so it doesn't work here. To look at the code without your change, commit first and use `git diff` or `git show`. If a commit hook needs the stash (lint-staged does), leave your work uncommitted: it is committed for you when you finish.",
    "- Commit your work on this branch if you like. Anything left uncommitted is committed for you when you finish, except files that `.gitignore` skips: those never reach the pull request, so don't give a file the project needs such a name or place.",
    "- Don't change git settings (`git config`) or git hooks: the user's own folder uses the same ones.",
    "- Never read, print, copy or commit `.env` files or other secrets (a `.env.example` is fine), and never write a real key into the code.",
    // Codex runs commands in Windows PowerShell, which often blocks npm.ps1 and npx.ps1 (A15).
    ...(opts.seat === "codex" && (opts.platform ?? process.platform) === "win32"
      ? ["- This is Windows PowerShell: run `npm.cmd` and `npx.cmd`, not `npm` and `npx` (for example `npm.cmd test`). The plain names can be blocked here."]
      : []),
    "- Stop every server, watcher or other program you start before you finish: what still runs then is ended.",
    "- Don't edit anything in `.roundtable/`, and don't add it to an ignore file. If a tool complains about a file in there, go on: Roundtable takes that folder out before its own check.",
    "- Other seats work on the same project at the same time, on their own branches, and all of it gets merged. To keep merges clean, put new code in new files where you can, and add to shared files in small pieces (a new function, an import, a line) instead of rewriting, moving or reformatting what is there.",
    "- Files another seat is changing (CONTEXT.md lists them) are taken: don't edit them. If your task needs a change in one, do everything else first, then add a `## Waiting on files` block to your reply, one line per file: `- path/to/file: what you need there`. Roundtable saves your work, waits until that seat's work is merged, brings it into your branch, and gives you the file back to finish.",
    "",
    "## When you finish",
    "End your reply with a short block that starts with the heading `## For the team`: what you changed, and anything the other seats must know (1 to 5 lines).",
    "",
  );
  return lines.join("\n");
}

const PAUSED_TEXT = {
  limit: " (stopped halfway until its usage is back; what it changed so far is on its branch)",
  failed: " (stopped halfway; what it changed so far is on its branch)",
};

export function contextMarkdown(opts: { table: TableInfo; taskId: number; notes: NoteLine[]; busy: BusyTask[] }): string {
  const { table } = opts;
  const lines = [`# Context: ${table.name}`, "", "## Seats at this table"];
  for (const s of table.seats.filter((x) => x.enabled)) {
    const chair = s.seat === table.chairSeat ? " (Chair)" : "";
    lines.push(`- ${SEAT_INFO[s.seat].name}${chair}: ${s.role || SEAT_INFO[s.seat].defaultRole}`);
  }

  lines.push("", "## Working right now, or waiting to merge");
  const others = opts.busy.filter((t) => t.id !== opts.taskId);
  if (others.length === 0) lines.push("- Nobody else.");
  for (const t of others) {
    const who = t.seat ? SEAT_INFO[t.seat].name : "Unassigned";
    lines.push(`- ${who}: task ${t.id}, "${t.title}"${t.branch ? ` on \`${t.branch}\`` : ""}${t.waitingToMerge ? " (finished; its pull request isn't merged yet, so this lands on the base branch soon)" : t.paused ? PAUSED_TEXT[t.paused] : ""}`);
    if (t.files) {
      const more = t.moreFiles ? `, and ${t.moreFiles} more` : "";
      lines.push(t.files.length === 0 ? "  Not changing any files yet." : `  Changing: ${t.files.map((f) => `\`${f}\``).join(", ")}${more}`);
    }
  }
  if (others.some((t) => t.files && t.files.length > 0)) {
    lines.push("", "The files above are taken: don't edit them. If you need a change in one, list it under `## Waiting on files` in your reply (see TASK.md), and you get the file once that work is merged.");
  }

  const yours = opts.notes.filter((n) => n.seat === null);
  const team = opts.notes.filter((n) => n.seat !== null);
  if (yours.length > 0) lines.push("", "## Notes from the user", "They hold for every task at this table, until the user removes them. Only what your task itself says goes above them.");
  const add = (n: NoteLine) => {
    const who = n.seat ? seatLabel(n.seat) : "The user";
    const task = n.taskId !== null ? ` (task ${n.taskId})` : "";
    const body = redactSecrets(n.text).split(/\r?\n/).map((l) => `  ${l}`).join("\n");
    lines.push(`- ${who}${task}, ${n.createdAt.slice(0, 16).replace("T", " ")} UTC:`, body);
  };
  yours.forEach(add);
  lines.push("", "## Latest team notes");
  if (team.length === 0) lines.push("- No notes yet.");
  team.forEach(add);
  lines.push("");
  return lines.join("\n");
}

/** A file a seat set aside because another task is changing it, and what it needs there. */
export type FileWait = { path: string; need: string };

/** What an item says instead of a file when nothing was set aside. */
const NO_FILE = /^(?:none|nothing|n\/a|no files?|no)$/i;
/** Between a name and what is needed: a colon (not a drive's), a dash with spaces around it, or a long dash. */
const SEPARATOR = /(?<!^[A-Za-z]):|\s[-\u2013]+\s|\s*\u2014\s*/;
const QUOTED = "(?:`[^`]+`|\"[^\"]+\")";

/** One item of the block: the files it names (usually one) and what is needed there. */
function readWait(item: string): { names: string[]; need: string } | null {
  // Bold around the name, or the name as a link.
  const text = item
    .replace(/^\[[ xX]\]\s+/, "")
    .replace(/^(\*\*|\*|__(?=[`"]))(.+?)\1/, "$2")
    .replace(/^\[([^\]]+)\]\([^)]*\)/, "`$1`")
    .trim();
  const tidy = (rest: string) => rest.replace(/^[\s:\u2013\u2014*-]+/, "").trim();

  // Everything between backticks is the name, whatever it holds.
  const quoted = new RegExp(`^${QUOTED}(?:(?:\\s*,\\s*|\\s+)(?:(?:and|&|\\+)\\s+)?${QUOTED})*`).exec(text);
  if (quoted) return { names: [...quoted[0].matchAll(/`([^`]+)`|"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? ""), need: tidy(text.slice(quoted[0].length)) };

  const sep = SEPARATOR.exec(text);
  // A name alone has to look like one, so a sentence isn't taken for a file.
  if (!sep) return /^\S+$/.test(text) && /[./\\]/.test(text) ? { names: [text], need: "" } : null;
  // "src/a.ts (the header): ..." and "src/a.ts:12: ..." name src/a.ts.
  return { names: [text.slice(0, sep.index).replace(/\s+\([^()]*\)$/, "")], need: tidy(text.slice(sep.index + sep[0].length).replace(/^\d+(?:-\d+)?:/, "")) };
}

/** A file the way git names it: forward slashes, from the project's top. Null when it is outside the project. */
function projectPath(name: string, roots: readonly string[]): string | null {
  const slashes = (p: string) => p.trim().replace(/\\/g, "/");
  let file = slashes(name);
  for (const root of roots.map((r) => slashes(r).replace(/\/+$/, ""))) {
    if (root && file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) file = file.slice(root.length + 1);
  }
  // Another spelling of a task's own folder (a short name, /c/ for C:).
  file = file.replace(/^(?:[A-Za-z]:|\/).*\/worktrees\/\d+\/task-\d+(?:-\d+)?\//i, "");
  if (/^[A-Za-z]:/.test(file)) return null;
  file = file.replace(/^(?:\.?\/)+/, "").replace(/\/+$/, "");
  return file && file !== "." && !file.split("/").includes("..") ? file : null;
}

/**
 * The `## Waiting on files` block of a seat's reply: one `- path: what I need` line
 * per file, written the many ways AIs write it (backticks, bold, numbered lists,
 * dashes, Windows paths, full paths under one of `roots`). Empty when there is none.
 */
export function extractWaitingOnFiles(text: string, roots: readonly string[] = []): FileWait[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s{0,3}(?:#{1,6}\s*)?(?:\*\*|__)?\s*waiting on files\s*:?\s*(?:\*\*|__)?\s*:?\s*#*\s*$/i.test(l));
  if (start < 0) return [];
  const out: FileWait[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s{0,3}#{1,6}\s/.test(line) || /^\s{0,3}(\*\*|__)[^`*]+\1:?\s*$/.test(line)) break;
    const item = /^\s*(?:[-*+\u2022]|\d+[.)])\s+(.+)$/.exec(line)?.[1];
    const wait = item ? readWait(item) : null;
    for (const name of wait?.names ?? []) {
      const path = NO_FILE.test(name.trim()) ? null : projectPath(name, roots);
      if (path && out.length < 20 && !out.some((w) => w.path === path)) out.push({ path, need: (wait?.need || "finish your part there").slice(0, 1000) });
    }
  }
  return out;
}
