// What the page says about finished work: a pull request to merge, a branch you
// merge yourself, or an answer with no files. Pure, tested directly.
import type { CheckInfo, PrState, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { isGenerated } from "../../../shared/generated.ts";
import { prNumber } from "./meta.ts";

/** Who let the work through after its last check. */
export function approvedBy(last: Pick<CheckInfo, "pass" | "checker" | "round">): string {
  return last.pass === true && last.checker === "chair" ? `Passed in round ${last.round}` : `You approved round ${last.round}`;
}

export type ReviewText = {
  title: string;
  text: string;
  /** Nothing is in the way of merging it now. */
  ready: boolean;
};

/** The state of a task's pull request in a few words, for the list and the map. */
export const PR_WORDS: Record<PrState, { line: string; badge: string; tone: "good" | "wait" | "attention" }> = {
  open: { line: "Ready to merge on GitHub", badge: "Open", tone: "good" },
  checks_running: { line: "GitHub's checks are running", badge: "Open", tone: "wait" },
  checks_failed: { line: "GitHub's checks failed", badge: "Checks failed", tone: "attention" },
  blocked: { line: "GitHub wants something first, like a review", badge: "Open", tone: "attention" },
  conflicts: { line: "Conflicts with the base branch", badge: "Conflicts", tone: "attention" },
  closed: { line: "Closed on GitHub without merging", badge: "Closed", tone: "attention" },
  merged: { line: "Merged on GitHub", badge: "Merged", tone: "good" },
};

/** The state of a task's pull request in one line. */
export function prLine(t: Pick<TaskInfo, "prState" | "prBase">): string {
  return t.prState === "merged" && t.prBase ? `Merged into ${t.prBase}` : PR_WORDS[t.prState ?? "open"].line;
}

/** What the last check couldn't show the Chair in full, without files nobody writes by hand. */
const unseenFiles = (last: Partial<Pick<CheckInfo, "unseen" | "checker">> | undefined): string[] => (last?.checker === "chair" ? (last.unseen ?? []).filter((f) => !isGenerated(f)) : []);

/** Does Roundtable merge this pull request by itself, as far as the page can tell? */
export function mergesItself(t: Pick<TaskInfo, "prState" | "prBase">, table: Pick<TableInfo, "autoMerge">, last: Partial<Pick<CheckInfo, "pass" | "checker" | "unseen">> | undefined): boolean {
  return table.autoMerge && !t.prBase && last?.pass === true && unseenFiles(last).length === 0 && (t.prState === null || PR_WORDS[t.prState].tone !== "attention");
}

/** Is this task's pull request open on GitHub? One in Done with nothing known about it was merged before Roundtable kept that. */
export function prIsOpen(t: Pick<TaskInfo, "prUrl" | "prState" | "state">): boolean {
  return t.prUrl !== null && (t.prState === null ? t.state !== "done" : t.prState !== "closed" && t.prState !== "merged");
}

/** The Review card of a task with a pull request. `last` is its newest check, not your feedback. */
export function reviewText(t: Pick<TaskInfo, "prUrl" | "prState" | "prBase">, own: Pick<TableInfo, "autoMerge" | "baseBranch">, last: (Pick<CheckInfo, "pass" | "checker" | "round"> & Partial<Pick<CheckInfo, "unseen">>) | undefined): ReviewText {
  const pr = prNumber(t.prUrl);
  const name = pr !== null ? `PR #${pr}` : "The pull request";
  const table = { ...own, baseBranch: t.prBase ?? own.baseBranch };
  switch (t.prState) {
    case "merged":
      if (!t.prBase) break;
      return { ready: false, title: `${name} was merged into ${t.prBase}, not ${own.baseBranch}.`, text: `Tasks that wait for this one start from ${own.baseBranch}. It moves to Done by itself once ${t.prBase} is merged into ${own.baseBranch}, or mark it done now.` };
    case "closed":
      return { ready: false, title: `${name} was closed without merging.`, text: `Its changes aren't in ${table.baseBranch}. Ask for changes to go on with it, or mark the task done if you don't need it.` };
    case "conflicts":
      return { ready: false, title: `${name} conflicts with ${table.baseBranch}.`, text: `Roundtable brings ${table.baseBranch} into it by itself, and sends it back to its seat when files conflict. If it stays like this, the log says what it needs from you.` };
    case "checks_failed":
      return { ready: false, title: `GitHub's checks failed on ${name}.`, text: "See what failed on GitHub, then ask for changes to have it fixed." };
    case "blocked":
      return { ready: false, title: `GitHub wants something before ${name} can be merged.`, text: "That can be a review, a branch rule, or taking it out of draft. The pull request says what is missing." };
  }
  const unseen = unseenFiles(last);
  if (last?.pass === true && unseen.length > 0) {
    const files = `${unseen.slice(0, 5).join(", ")}${unseen.length > 5 ? ` and ${unseen.length - 5} more` : ""}`;
    return { ready: true, title: `${approvedBy(last)}, but not all of it was seen. Look at ${name} before you merge.`, text: `The changes were too long to show the Chair all of ${files}.${table.autoMerge ? " Auto-merge leaves this one to you." : ""}` };
  }
  return {
    ready: true,
    title: `${last ? `${approvedBy(last)}. ` : ""}${t.prState === "checks_running" ? `GitHub's checks are running on ${name}.` : `${name} is ready to merge.`}`,
    text: t.prBase
      ? `It goes into ${t.prBase}, not ${own.baseBranch}, so merging it is up to you. The task moves to Done once its work is in ${own.baseBranch}.`
      : !table.autoMerge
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

/** The card of a Done task. */
export function doneText(t: Pick<TaskInfo, "prUrl" | "prState" | "prBase">, baseBranch: string): { title: string; text: string } {
  const pr = prNumber(t.prUrl);
  const name = pr !== null ? `PR #${pr}` : "The pull request";
  const nothing = "Nothing left to do here.";
  if (!t.prUrl || t.prState === null) return { title: "Done", text: nothing };
  if (t.prState === "merged") return { title: `Merged. ${name} is in ${t.prBase ? `${t.prBase}, not ${baseBranch}` : baseBranch}.`, text: nothing };
  return t.prState === "closed"
    ? { title: `Done. ${name} was closed without merging.`, text: `Its changes aren't in ${baseBranch}.` }
    : { title: `You marked it done. ${name} isn't merged.`, text: `Its changes aren't in ${baseBranch} until you merge it on GitHub.` };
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
