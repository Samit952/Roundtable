// Merge conflicts with the base branch: what the seat is told, and how a fix that
// didn't finish is spotted. Shared by the check loop (which starts a fix) and the
// run manager (which sees how it ended), so neither imports the other.
import type { Database } from "better-sqlite3";
import { DECIDED, type Conflict, type Unsettled } from "../git/conflict-files.js";

/** How many times Roundtable sends a conflicting PR back to its seat before leaving it to you. */
export const MAX_CONFLICT_FIXES = 2;

/** The start of the feedback a conflict fix gets, so the tries can be counted. */
export const CONFLICT_FEEDBACK = "GitHub says this pull request conflicts with";

/** The line in conflictFeedback that comes right before the list of files. */
const FILES_LINE = "These files have conflict markers";
/** The list is for reading, and git has it too. */
const MAX_LISTED = 300;

const fileNames = (files: string[]) => `${files.slice(0, 10).join(", ")}${files.length > 10 ? `, and ${files.length - 10} more` : ""}`;

export type ConflictNews = {
  /** Files that conflict without marker lines, and what each side did. */
  choose?: Conflict[];
  /** What the last try didn't settle. */
  left?: Unsettled;
  /** The merge was open already. */
  resumed?: boolean;
};

/**
 * What the seat is told when merging the base branch left conflicts in its worktree.
 * Spelled out step by step: some seats (Antigravity in the PC test) finished without
 * touching the markers when the ask was one paragraph.
 */
export function conflictFeedback(baseBranch: string, files: string[], opts: ConflictNews = {}): string {
  const choose = opts.choose ?? [];
  const marked = files.filter((f) => !choose.some((c) => c.path === f));
  const list = <T>(all: T[], line: (one: T) => string) => [
    ...all.slice(0, MAX_LISTED).map((x) => `- ${line(x)}`),
    ...(all.length > MAX_LISTED ? [`And ${all.length - MAX_LISTED} more. This lists every one: git diff --name-only --diff-filter=U`] : []),
  ];
  const lines = [
    `${CONFLICT_FEEDBACK} ${baseBranch}: other work was merged there since this branch started.`,
    `Roundtable has started merging origin/${baseBranch} into this branch, and git stopped halfway.`,
  ];
  const left = [
    opts.left?.markers.length ? `the markers still in ${fileNames(opts.left.markers)}` : "",
    opts.left?.undecided.length ? `no decision about ${fileNames(opts.left.undecided)}` : "",
  ].filter(Boolean);
  if (left.length > 0) {
    lines.push("", `Your last try finished with ${left.join(", and with ")}, so nothing could be pushed. This time, edit the files themselves.`);
  } else if (opts.resumed) {
    lines.push("", "Some of it may be resolved already. Look it over and finish what is left.");
  }
  if (marked.length > 0) {
    lines.push(
      "",
      `${FILES_LINE} (lines that are exactly <<<<<<<, ======= or >>>>>>>, with a branch name after the first and last):`,
      ...list(marked, (f) => f),
      "",
      "Do this for every file above:",
      "1. Open the file and find each block that starts with a <<<<<<< line and ends with a >>>>>>> line.",
      `2. The part above ======= is this branch's version; the part below is the new version from origin/${baseBranch}. Write one version that keeps both changes working.`,
      "3. Delete the three marker lines (<<<<<<<, =======, >>>>>>>) of each block. None may be left in any file. A ======= line outside such a block, like one that underlines a heading, belongs to the file: keep it.",
    );
  }
  if (choose.length > 0) {
    lines.push(
      "",
      "Git can't put markers in these files, so it left one version in the folder. Decide about each of them:",
      ...list(choose, (c) => `${c.path}: ${c.how ?? ""}`),
      "",
      `Make the folder show what you decided: edit, replace, rename or delete the file, or leave it when the version that is there is right. Then write one line for each of these files in \`${DECIDED}\` (the one file in that folder you may write): its name and what you kept. The merge isn't finished without that.`,
    );
  }
  lines.push(
    "",
    "Then run the project's checks. Don't start a new merge, rebase or reset, and don't run git merge --abort: finish this merge. Your changes are committed for you when you finish, which completes the merge. A file that isn't settled stops the merge, and nothing is pushed.",
  );
  return lines.join("\n");
}

/** The files with markers a conflict feedback listed, also when it follows your own feedback (empty for any other feedback). */
export function conflictFiles(feedback: string | null | undefined): string[] {
  if (!feedback?.includes(CONFLICT_FEEDBACK)) return [];
  const lines = feedback.slice(feedback.indexOf(CONFLICT_FEEDBACK)).split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(FILES_LINE));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^- (.+)$/.exec(line);
    if (!m?.[1]) break;
    out.push(m[1]);
  }
  return out;
}

/**
 * How many times an AI tried to fix this task's conflict: it had it in its TASK.md and
 * said it was done. A run that broke off (out of usage, a crash), or one that never
 * started, is no try. 0 stands for a run from before that was saved. Tries before the
 * last passed check don't count: those worked, and this is another conflict.
 */
export function conflictTries(db: Database, taskId: number): number {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM checks c LEFT JOIN runs r ON r.id = c.told_run_id
         WHERE c.task_id = @taskId AND c.feedback LIKE @start AND (c.told_run_id = 0 OR r.status = 'finished' OR r.exit_code = 0)
           AND c.id > COALESCE((SELECT MAX(id) FROM checks WHERE task_id = @taskId AND pass = 1), 0)`,
      )
      .get({ taskId, start: `${CONFLICT_FEEDBACK}%` }) as { n: number }
  ).n;
}
