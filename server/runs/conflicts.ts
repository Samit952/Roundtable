// Merge conflicts with the base branch: what the seat is told, and how a fix that
// didn't finish is spotted. Shared by the check loop (which starts a fix) and the
// run manager (which sees how it ended), so neither imports the other.
import type { Database } from "better-sqlite3";

/** How many times Roundtable sends a conflicting PR back to its seat before leaving it to you. */
export const MAX_CONFLICT_FIXES = 2;

/** The start of the feedback a conflict fix gets, so the tries can be counted. */
export const CONFLICT_FEEDBACK = "GitHub says this pull request conflicts with";

/** The line in conflictFeedback that comes right before the list of files. */
const FILES_LINE = "These files have conflict markers";

/**
 * What the seat is told when merging the base branch left conflicts in its worktree.
 * Spelled out step by step: some seats (Antigravity in the PC test) finished without
 * touching the markers when the ask was one paragraph.
 */
export function conflictFeedback(baseBranch: string, files: string[], opts: { lastTryLeft?: string[] } = {}): string {
  const lines = [
    `${CONFLICT_FEEDBACK} ${baseBranch}: other work was merged there since this branch started.`,
    `Roundtable has started merging origin/${baseBranch} into this branch, and git stopped halfway. ${FILES_LINE} (lines that are exactly <<<<<<<, ======= or >>>>>>>, with a branch name after the first and last):`,
    ...files.slice(0, 30).map((f) => `- ${f}`),
  ];
  if (opts.lastTryLeft?.length) {
    lines.push("", `Your last try finished with the markers still in ${opts.lastTryLeft.slice(0, 10).join(", ")}, so nothing could be pushed. This time, edit the files themselves.`);
  }
  lines.push(
    "",
    "Do this for every file above:",
    "1. Open the file and find each block that starts with a <<<<<<< line and ends with a >>>>>>> line.",
    `2. The part above ======= is this branch's version; the part below is the new version from origin/${baseBranch}. Write one version that keeps both changes working.`,
    "3. Delete the three marker lines (<<<<<<<, =======, >>>>>>>). None may be left in any file.",
    "",
    "Then run the project's checks. Don't start a new merge, rebase or reset, and don't run git merge --abort: finish this merge. Your changes are committed for you when you finish, which completes the merge. A file that still has a marker line stops the merge, and nothing is pushed.",
  );
  return lines.join("\n");
}

/** The files a conflict feedback listed, also when it follows your own feedback (empty for any other feedback). */
export function conflictFiles(feedback: string | null | undefined): string[] {
  if (!feedback?.includes(CONFLICT_FEEDBACK)) return [];
  const lines = feedback.slice(feedback.indexOf(CONFLICT_FEEDBACK)).split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(FILES_LINE));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^- (.+)$/.exec(line);
    if (!m?.[1]) break;
    out.push(m[1].trim());
  }
  return out;
}

/**
 * How many times an AI tried to fix this task's conflict: it had it in its TASK.md and
 * said it was done. A run that broke off (out of usage, a crash), or one that never
 * started, is no try. 0 stands for a run from before that was saved.
 */
export function conflictTries(db: Database, taskId: number): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM checks c LEFT JOIN runs r ON r.id = c.told_run_id WHERE c.task_id = ? AND c.feedback LIKE ? AND (c.told_run_id = 0 OR r.status = 'finished' OR r.exit_code = 0)")
      .get(taskId, `${CONFLICT_FEEDBACK}%`) as { n: number }
  ).n;
}
