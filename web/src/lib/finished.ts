// What the page says about finished work: a pull request to merge, a branch you
// merge yourself, or an answer with no files. Pure, tested directly.
import type { CheckInfo, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { prNumber } from "./meta.ts";

/** Who let the work through after its last check. */
export function approvedBy(last: Pick<CheckInfo, "pass" | "checker" | "round">): string {
  return last.pass === true && last.checker === "chair" ? `Passed in round ${last.round}` : `You approved round ${last.round}`;
}

export type ReviewText = { title: string; text: string };

/** The Review card of a task with a pull request. `last` is its newest check, not your feedback. */
export function reviewText(t: Pick<TaskInfo, "prUrl">, table: Pick<TableInfo, "autoMerge">, last: Pick<CheckInfo, "pass" | "checker" | "round"> | undefined): ReviewText {
  const pr = prNumber(t.prUrl);
  const name = pr !== null ? `PR #${pr}` : "The pull request";
  return {
    title: `${last ? `${approvedBy(last)}. ` : ""}${name} is ready to merge.`,
    text: !table.autoMerge
      ? "Auto-merge is off, so this one is yours. It moves to Done as soon as GitHub shows it merged."
      : last && last.pass !== true
        ? "Auto-merge leaves this one to you, because its last check didn't pass. It moves to Done as soon as GitHub shows it merged."
        : "Auto-merge is on: Roundtable merges it once GitHub's checks pass and it merges cleanly. You can merge it yourself first.",
  };
}

/** Is this task's work on a branch that you have to merge yourself? */
export function onBranch(t: Pick<TaskInfo, "result" | "prUrl" | "branch">): boolean {
  return !t.prUrl && t.branch !== null && (t.result === "pushed" || t.result === "local");
}

/** A git command line with this branch in it, safe to paste. Null for a name that would need quoting. */
export function mergeCommand(branch: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) ? `git merge ${branch}` : null;
}

export type FinishedText = {
  title: string;
  text: string;
  /** For a terminal in the project's folder, on the base branch. */
  command: string | null;
  /** GitHub's page to open the pull request from. */
  openPr: string | null;
  doneLabel: string;
};

/** The Review card of a task without a pull request. `last` is its newest check. */
export function finishedText(t: Pick<TaskInfo, "result" | "prUrl" | "branch" | "baseBranch">, table: Pick<TableInfo, "baseBranch" | "githubRepo">, last: Pick<CheckInfo, "pass" | "checker"> | undefined): FinishedText {
  const who = last?.pass === true ? (last.checker === "me" ? "You approved" : "The Chair passed") : null;
  const branch = t.branch;
  const base = t.baseBranch ?? table.baseBranch;
  if (!onBranch(t) || !branch) {
    return {
      title: who ? `${who} the answer` : "The answer is ready",
      text: "It changed no files, so there is no pull request. Its answer is in the runs and the notes. Mark it done once you've used it.",
      command: null,
      openPr: null,
      doneLabel: "Mark it done",
    };
  }
  const online = t.result === "pushed" && table.githubRepo !== null;
  const where = online ? "is on GitHub, but has no pull request yet" : "has no pull request";
  return {
    title: who ? `${who} the work. Now merge its branch.` : "The work is ready. Now merge its branch.",
    text: `The branch ${branch} ${where}. Merge it into ${base}, then mark the task done: tasks that wait for this one start from ${table.baseBranch}.`,
    command: mergeCommand(branch),
    openPr: online ? `https://github.com/${table.githubRepo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1` : null,
    doneLabel: "It's merged, mark it done",
  };
}
