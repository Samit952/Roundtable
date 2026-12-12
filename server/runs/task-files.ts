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

export function taskMarkdown(task: TaskInfo, opts: { seat: SeatId; branch: string; round: number; maxRounds: number; feedback?: string | null; interrupted?: boolean }): string {
  const lines = [`# Task ${task.id}: ${task.title}`, ""];
  lines.push(task.details.trim() || task.title, "");
  lines.push("## Done when");
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- ${c}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("");
  lines.push(`Round ${opts.round} of ${opts.maxRounds}.`);
  if (opts.interrupted) lines.push("", "## You were interrupted", INTERRUPTED_TEXT);
  if (opts.feedback?.trim()) lines.push("", "## Feedback from the last check", opts.feedback.trim());
  lines.push(
    "",
    "## How to work",
    `- You are the ${SEAT_INFO[opts.seat].name} seat at a Roundtable. This folder is your own copy of the project, on the branch \`${opts.branch}\`.`,
    "- Work only inside this folder. Don't switch branches, push, or merge; Roundtable and the user do that.",
    "- Commit your work on this branch if you like. Anything left uncommitted is committed for you when you finish.",
    "- Never read, print or copy `.env` files or other secrets.",
    "- Don't edit anything in `.roundtable/`.",
    "- Other seats work on the same project at the same time, on their own branches, and all of it gets merged. To keep merges clean: put new code in new files where you can; in files others also change (CONTEXT.md lists them), add to them in small pieces (a new function, an import, a line) instead of rewriting, moving or reformatting what is there.",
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
    lines.push("", "Stay out of the files above if you can. Where you must change one, keep your edits small and add rather than rewrite, so both changes merge cleanly.");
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
