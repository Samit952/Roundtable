// The two files every run reads (A9): .roundtable/TASK.md and CONTEXT.md.
// The prompt on the command line is always the same short line (A15); the real
// content lives here.
import { SEAT_INFO, seatLabel, type AnySeatId, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { redactSecrets } from "../secrets.js";
import { INTERRUPTED_TEXT } from "./resume.js";

/** The fixed prompt (A15). Never anything task-specific. */
export const FIXED_PROMPT = "Read .roundtable/TASK.md and .roundtable/CONTEXT.md, then do the task.";

export type NoteLine = { seat: AnySeatId | null; taskId: number | null; text: string; createdAt: string };
/** Another task in Working. `files` is what its branch is changing. */
export type BusyTask = Pick<TaskInfo, "id" | "title" | "seat" | "branch"> & { files?: string[]; moreFiles?: number; waitingToMerge?: boolean };

/**
 * "round 2 of 3", or for a round past the table's limit (feedback you sent after
 * the last round) "round 4, one more than the 3 set for this table".
 */
export function roundOf(round: number, maxRounds: number): string {
  return round <= maxRounds ? `round ${round} of ${maxRounds}` : `round ${round}, one more than the ${maxRounds} set for this table`;
}

/** roundOf with a capital first letter, for the start of a sentence. */
export function roundAtStart(round: number, maxRounds: number): string {
  const text = roundOf(round, maxRounds);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function taskMarkdown(task: TaskInfo, opts: { seat: SeatId; branch: string; round: number; maxRounds: number; feedback?: string | null; interrupted?: boolean; leftOut?: string[]; platform?: NodeJS.Platform }): string {
  const lines = [`# Task ${task.id}: ${task.title}`, ""];
  lines.push(task.details.trim() || task.title, "");
  lines.push("## Done when");
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- ${c}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("");
  lines.push(`${roundAtStart(opts.round, opts.maxRounds)}.`);
  if (opts.interrupted) lines.push("", "## You were interrupted", INTERRUPTED_TEXT);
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
    "- Work only inside this folder. Don't switch branches, push, or merge; Roundtable and the user do that.",
    "- Never use `git stash`: the stash is shared with the user's own folder and the other seats, so it doesn't work here. To look at the code without your change, commit first and use `git diff` or `git show`.",
    "- Commit your work on this branch if you like. Anything left uncommitted is committed for you when you finish, except files that `.gitignore` skips: those never reach the pull request, so don't give a file the project needs such a name or place.",
    "- Never read, print, copy or commit `.env` files or other secrets, and never write a real key into the code.",
    // Codex runs commands in Windows PowerShell, which often blocks npm.ps1 and npx.ps1 (A15).
    ...(opts.seat === "codex" && (opts.platform ?? process.platform) === "win32"
      ? ["- This is Windows PowerShell: run `npm.cmd` and `npx.cmd`, not `npm` and `npx` (for example `npm.cmd test`). The plain names can be blocked here."]
      : []),
    "- Don't edit anything in `.roundtable/`.",
    "- Other seats work on the same project at the same time, on their own branches, and all of it gets merged. To keep merges clean, put new code in new files where you can, and add to shared files in small pieces (a new function, an import, a line) instead of rewriting, moving or reformatting what is there.",
    "- Files another seat is changing (CONTEXT.md lists them) are taken: don't edit them. If your task needs a change in one, do everything else first, then add a `## Waiting on files` block to your reply, one line per file: `- path/to/file: what you need there`. Roundtable saves your work, waits until that seat's work is merged, brings it into your branch, and gives you the file back to finish.",
    "",
    "## When you finish",
    "End your reply with a short block that starts with the heading `## For the team`: what you changed, and anything the other seats must know (1 to 5 lines).",
    "",
  );
  return lines.join("\n");
}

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
    lines.push(`- ${who}: task ${t.id}, "${t.title}"${t.branch ? ` on \`${t.branch}\`` : ""}${t.waitingToMerge ? " (finished; its pull request isn't merged yet, so this lands on the base branch soon)" : ""}`);
    if (t.files) {
      const more = t.moreFiles ? `, and ${t.moreFiles} more` : "";
      lines.push(t.files.length === 0 ? "  Not changing any files yet." : `  Changing: ${t.files.map((f) => `\`${f}\``).join(", ")}${more}`);
    }
  }
  if (others.some((t) => t.files && t.files.length > 0)) {
    lines.push("", "The files above are taken: don't edit them. If you need a change in one, list it under `## Waiting on files` in your reply (see TASK.md), and you get the file once that work is merged.");
  }

  lines.push("", "## Latest team notes");
  if (opts.notes.length === 0) lines.push("- No notes yet.");
  for (const n of opts.notes) {
    const who = n.seat ? seatLabel(n.seat) : "The user";
    const task = n.taskId !== null ? ` (task ${n.taskId})` : "";
    const body = redactSecrets(n.text).split(/\r?\n/).map((l) => `  ${l}`).join("\n");
    lines.push(`- ${who}${task}, ${n.createdAt.slice(0, 16).replace("T", " ")} UTC:`, body);
  }
  lines.push("");
  return lines.join("\n");
}

/** A file a seat set aside because another task is changing it, and what it needs there. */
export type FileWait = { path: string; need: string };

/**
 * The `## Waiting on files` block of a seat's reply: one `- path: what I need` line
 * per file (backticks and Windows slashes allowed). Empty when there is none.
 */
export function extractWaitingOnFiles(text: string): FileWait[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s{0,3}#{1,6}\s*waiting on files\s*:?\s*$/i.test(l));
  if (start < 0) return [];
  const out: FileWait[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s{0,3}#{1,6}\s/.test(line)) break;
    const m = /^\s*[-*]\s+`?([^`:\s][^`:]*?)`?\s*(?::|—|-)\s*(.+)$/.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const path = m[1].trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (path && !path.startsWith("..") && out.length < 20) out.push({ path, need: m[2].trim().slice(0, 1000) });
  }
  return out;
}
