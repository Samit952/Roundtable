// The check loop (A8): after a run finishes, run the table's check command, let
// the Checker (the Chair, or the user) judge it, then either push the branch and
// open the pull request (pass) or send the feedback back to the same seat,
// resuming its session (fail), up to the table's max rounds. It also watches
// open pull requests and moves merged ones to Done. A PR that conflicts with the
// base branch is fixed by itself (see fixConflict). Roundtable merges only with
// the table's auto-merge opt-in, after a final recheck (see autoMerge).
import { existsSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { SEAT_INFO, holdKind, isAutomaticSeat, seatLabel, type CheckInfo, type PushHold, type RunEventData, type RunInfo, type SeatId, type SeatOut, type TableInfo, type TaskInfo, type PrState } from "../../shared/types.js";
import { createCheck, failedRounds, firstTry, getCheck, listChecks, noteRows, outdateChecks, setCheckedCommit, setVerdict, untellRun, setUnseen } from "../db/checks.js";
import { addRunEvent, checkCutOff, checksWaiting, getFolderLeft, getRun, setCheckLater, setFolderLeft, setRunStopping, latestNotes, listRunEvents, listRuns, moveTaskIf, runBaseSha, setPushHold, setTaskResult, taskWorktree, uncommittedRun, setPr, setPrBase, setPrState } from "../db/runs.js";
import { getTable, listTables, setGithubError, tableFor } from "../db/tables.js";
import { isGenerated } from "../../shared/generated.js";
import { getTask, listTasks, wouldCycle } from "../db/tasks.js";
import { LastSaid } from "../db/said.js";
import { saverFor, savingProblem, type Saver } from "../db/saver.js";
import type { EventBus } from "../events.js";
import { abortMerge, baseRef, commitsNotIn, containsCommit, fetchBase, fetchPrHead, filesOnBase, onlyBaseMerges, resetTracked, sameFiles } from "../git/base.js";
import { PUSHED_ANYWAY, holdFeedback, holdLine, secretsInMerge } from "../git/before-push.js";
import { branchDiff, changesAskedBy, ciState, mergeBaseIntoBranch, mergePr, openMerge, parsePrUrl, prDetails, publishBranch, realGh, removeWorktree, findPullRequest, openPullRequest, mergeMethod, type GhRunner, type PrDetails, type CiState } from "../git/github.js";
import { githubText, withoutOwnFolders } from "../git/github-text.js";
import { commitHandEdits, folderLeft, handEdits } from "../git/hand-edits.js";
import { fileList, keepLeftOut, leftOutFiles } from "../git/left-out.js";
import { clearMerged, noteMerged } from "../git/done-branches.js";
import { nestedFeedback, nestedRepos } from "../git/nested.js";
import { mergeOwnBranch, wasPushed } from "../git/remote-branch.js";
import { git } from "../git/repo.js";
import { clearGoneFolders, headSha, prepareWorktree, uncommittedFiles } from "../git/worktrees.js";
import { refreshGithubRepo } from "../git/address.js";
import { RunError, checkStart, type RunManager, type StartOptions } from "../runs/manager.js";
import { LimitWait } from "../usage/limits.js";
import type { Starter } from "../runs/starter.js";
import { clip } from "../seats/claude-stream.js";
import { findClaude } from "../seats/claude.js";
import { findCodex } from "../seats/codex.js";
import { redactSecrets } from "../secrets.js";
import { bringNotesBack } from "../git/check-folder.js";
import { CheckRunner, type CommandOutcome } from "./check-runner.js";
import { fileOwners, namesOneOf } from "../runs/context.js";
import { CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, conflictFeedback, conflictTries, type ConflictNews } from "../runs/conflicts.js";
import { WAIT_FEEDBACK, noteKind, notesForChair } from "../runs/notes.js";
import { extractWaitingOnFiles, roundOf, type FileWait } from "../runs/task-files.js";
import { countedCall } from "./counted.js";
import { checkPrompt, type CheckRequest, type Retry } from "./prompts.js";
import { seatChairCall, type ChairCall } from "./runner.js";
import { CHAIR_SEAT_IDS } from "../../shared/models.js";
import { whenText } from "../../shared/when.js";
import { recordOutcome } from "../db/outcomes.js";
import { checkEffortFor } from "../routing/router.js";
import { readCheckAnswer, type CheckVerdict, type Checked } from "./schemas.js";

export type CheckLoopOptions = {
  dataDir: string;
  /** One call to the Chair. Tests pass a fake. */
  call?: ChairCall;
  /** Runs gh. Tests pass a fake; null = no gh. */
  gh?: GhRunner;
  /** The Chair's time limit per call (ms). */
  timeoutMs?: number;
  /** The check command's time limit (ms). Default 15 minutes. */
  commandTimeoutMs?: number;
  /** How often open pull requests, and checks that wait for the Chair, are looked at (ms). Default 30 seconds. */
  pollMs?: number;
  /** How long a commit without any GitHub checks may still be waiting for them (ms). Default CI_WAIT_MS. */
  ciWaitMs?: number;
};

/**
 * How often Roundtable asks GitHub about PRs in Review. Roundtable runs on your own
 * computer, so GitHub can't call it (a webhook needs a public address); it asks
 * instead, and also whenever the page gets focus. Each look is one or two
 * `gh api` calls per PR in Review, far under GitHub's 5,000 an hour.
 */
export const POLL_MS = 30_000;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** "No (file) changes (are) needed", "nothing needs to change", with a reason after it at most. */
const NO_CHANGES_NEEDED = /^(?:there (?:are|is) )?(?:no (?:file |code |further |more )*changes? (?:is |are )?(?:needed|required|necessary)|nothing (?:needs|has) to (?:change|be changed))\s*(?:$|[.!]|[:;,(]|because\b|since\b|as\b)/i;

/** Does the Chair's feedback say that nothing needs to change, and nothing else? Next to anything to fix, it is about something else. */
export function saysNothingToChange(feedback: string): boolean {
  const text = feedback.trim().replace(/[.!]+$/, "");
  if (!NO_CHANGES_NEEDED.test(text)) return false;
  return !/[.!?]\s|\n|\b(?:but|except|however|only|must|should|fix|apart from|other than|besides)\b/i.test(text);
}

// The conflict feedback lives in runs/conflicts.ts (the run manager reads it too); re-exported for the tests.
export { CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, conflictFeedback };

/** What to do about a stopped push. */
function heldText(hold: PushHold): string {
  const kind = holdKind(hold.items);
  if (kind === "conflict") return "It waits in Needs you. Send feedback to have the conflict resolved. If those lines belong in the file, choose Push it anyway.";
  return kind === "secret"
    ? "It waits in Needs you. Send feedback to have it taken out of the files; the push then goes through, without the earlier commits. If it isn't a real secret, choose Push it anyway."
    : "It waits in Needs you. Send feedback to have it fixed, or choose Push it anyway to send the branch without it.";
}

/** How often Roundtable brings a moving base branch into one checked pull request before it leaves the merge to you. */
export const MAX_BASE_UPDATES = 5;

/**
 * States whose pull request is looked at. A Working or Checking task has a round going
 * that the pull request doesn't hold yet; that one is settled when the round is pushed.
 */
const LOOKED_AT = new Set(["review", "needs_you", "failed", "todo", "waiting_for_limit"]);

/** A task you moved to Done yourself: its pull request is looked at now and then, until it is merged or closed. */
const doneUnmerged = (t: TaskInfo) => t.state === "done" && t.prState !== "merged" && t.prState !== "closed";

/** Outside Review a pull request rarely changes, so the timer looks at those only this often. The page getting focus always looks. */
const OTHERS_MS = 5 * 60_000;
/** How often folders that couldn't be removed are tried again. */
const CLEAR_MS = 60 * 60_000;

/** How often Roundtable asks GitHub to merge one commit before it leaves that to you. */
const MAX_MERGE_TRIES = 5;

/** How long GitHub may take to notice that a pull request has the latest base branch, before it needs you. */
const STUCK_MS = 10 * 60_000;

/** So many looks in a row have to fail before the page says that GitHub can't be read. */
const SILENT_LOOKS = 3;

/** How often the timer tries again to open a pull request that couldn't be opened. */
const PR_RETRY_MS = 2 * 60_000;

/** With auto-merge off, GitHub's checks are only read for the card, and this rarely. */
const CI_CARD_MS = 2 * 60_000;

/** How long GitHub's checks may take to show up on a commit Roundtable just pushed. */
const CI_START_MS = 10 * 60_000;

/**
 * GitHub lists its checks some moments after a push, and until then a commit looks as if
 * it had none. Only after this long without any is that believed.
 */
export const CI_WAIT_MS = 3 * 60_000;

/** How long a pull request that is being made ready keeps the others at its table from doing the same. */
const TURN_MS = 30 * 60_000;

/** "#5", from the task's pull request link. */
function prName(task: TaskInfo): string {
  return `#${parsePrUrl(task.prUrl ?? "")?.number ?? "?"}`;
}

/** How far the work is that a task set files aside for: still going, merged in, or done without reaching the task's files. */
type WaitNow = "waiting" | "here" | { missing: string[] } | { problem: string };

/** In the note of a task that still waits. The note says something else once the wait has ended. */
const NOT_HERE_YET = "work isn't in your branch yet.";

/** What a waiting task is told when it picks up again. Written when it starts to wait, and again when the wait ends. */
export function waitFeedback(o: { owners: number[]; baseBranch: string; waits: FileWait[]; now: WaitNow; /** Owners that were deleted, or that you took off "Waits for". */ gone?: number[] }): string {
  const { baseBranch: base, now, gone = [] } = o;
  const owners = o.owners.filter((id) => !gone.includes(id));
  const [one, are, was] = owners.length > 1 ? ["their", "are", "were"] : ["its", "is", "was"];
  const list = (ids: number[]) => {
    const names = ids.map((id) => `task ${id}`).join(" and ") || "that task";
    return `${names.charAt(0).toUpperCase()}${names.slice(1)}`;
  };
  const who = list(owners);
  const left = gone.length > 0 ? `${list(gone)} ${gone.length > 1 ? "were" : "was"} deleted, or you don't have to wait for ${gone.length > 1 ? "them" : "it"} any more, so don't expect ${gone.length > 1 ? "their" : "its"} changes here. ` : "";
  const missing = typeof now === "object" && "missing" in now ? now.missing : [];
  const status =
    owners.length === 0 && gone.length > 0
      ? "Finish what you set aside:"
      : now === "waiting"
        ? `${who} ${was} changing them, and ${one} ${NOT_HERE_YET} Look at what is in the files now, then finish what you set aside:`
        : now === "here"
          ? `${who} ${are} merged now, and Roundtable merged ${base} into your branch, so that work is here. Finish what you set aside:`
          : "problem" in now
            ? `${who} ${are} done, but Roundtable couldn't merge ${base} into your branch (${now.problem.replace(/\s+/g, " ")}), so that work may be missing here. Don't do ${one} part yourself. Finish what you set aside:`
            : missing.length === o.waits.length
              ? `${who} ${are} done, but ${base} has no new change in these files, so they are as you left them. Finish what you set aside:`
              : `${who} ${are} done, and Roundtable merged ${base} into your branch. It has no new change in ${missing.join(", ")}. Finish what you set aside:`;
  return [`${WAIT_FEEDBACK} ${left}${status}`, ...o.waits.map((w) => `- ${w.path}: ${w.need}`), "", "Build on what is in those files now; keep the other task's changes."].join("\n");
}

/** The tasks and files of a note waitFeedback wrote. */
function readWaitFeedback(note: string): { owners: number[]; waits: FileWait[] } {
  const [status = "", ...lines] = note.split("\n");
  const end = lines.findIndex((l) => !l.startsWith("- "));
  const waits = lines.slice(0, end < 0 ? undefined : end).map((l) => {
    const at = l.indexOf(": ");
    return { path: l.slice(2, at), need: l.slice(at + 2) };
  });
  return { owners: [...status.slice(WAIT_FEEDBACK.length).matchAll(/\btask (\d+)/gi)].map((m) => Number(m[1])), waits };
}

/** A fail that says there is nothing to fix. A failed check command is something to fix. */
function contradicts(v: CheckVerdict, command: CheckRequest["command"]): boolean {
  return !v.pass && saysNothingToChange(v.feedback_for_seat) && command?.passed !== false;
}

/** A pass that lists what fails the check. With a failed check command it is a fail anyway. */
function passWithProblems(v: CheckVerdict, command: CheckRequest["command"]): boolean {
  return v.pass && v.problems.length > 0 && command?.passed !== false;
}

/** Files the run was refused to write and didn't change another way, when `asked` (what the check wants) is about them. */
function refusedFiles(db: Database, run: RunInfo, asked: string): string[] {
  const changed = new Set(run.files.map((f) => f.path));
  const files = listRunEvents(db, run.id, 0, -1).flatMap((e) => (e.kind === "result" ? (e.refusedFiles ?? []) : []));
  const text = asked.toLowerCase().replace(/\\/g, "/");
  return [...new Set(files)].filter((f) => !changed.has(f) && (text.includes(f.toLowerCase()) || text.includes(path.posix.basename(f).toLowerCase())));
}

/** What the Chair didn't see in full and somebody should have: not lock files and other output of tools. */
const unseenCode = (files: string[]) => files.filter((f) => !isGenerated(f));

/** The pull request's text (A12): task, done-when, check results, the seat's note, and the Roundtable line. */
export function prBody(task: TaskInfo, check: CheckInfo | null, note: string | null, maxRounds: number, o: { /** The table's check command. */ checkCommand?: string | null; /** What the Chair found when you approved work it didn't pass. */ found?: string[] } = {}): string {
  const passed = check?.checker === "chair" && check.pass === true;
  // The issue this task was imported from is the one number here that means an issue.
  const source = `From GitHub issue #${/\/(\d+)$/.exec(task.issueUrl ?? "")?.[1]}.`;
  const details = githubText(task.details.trim() || task.title).replace(githubText(source), source);
  const lines = ["## Task", "", details, "", "## Done when", ""];
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- [${passed ? "x" : " "}] ${githubText(c)}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("", `## Check (${roundOf(check?.round ?? task.round, maxRounds)})`, "");
  if (check?.command) lines.push(`- Check command \`${check.command}\`: ${check.commandPassed ? "passed" : "failed"}`);
  else if (o.checkCommand) lines.push(`- Check command \`${o.checkCommand}\`: no result for this work.`);
  else lines.push("- No check command is set for this project.");
  if (passed) {
    lines.push("- The Chair checked the work against the list above: passed.");
    if (check.unseen.length > 0) lines.push(`- The changes were too long to show it all of them. It didn't see all of: ${fileList(check.unseen.map((f) => `\`${f}\``), 50)}`);
  } else {
    if (o.found?.length) lines.push("- The Chair's check found:", ...o.found.map((p) => `  - ${githubText(p.replace(/\s+/g, " "))}`));
    lines.push("- Approved by you in Roundtable.");
  }
  if (note?.trim()) lines.push("", "## For the team", "", githubText(note.trim()));
  lines.push("", "---", "Made with [Roundtable](https://github.com/Samit952/Roundtable).");
  return redactSecrets(lines.join("\n"));
}

/** The log's line about a pull request that was merged into another branch than the task's base. */
function elsewhereText(table: TableInfo, task: TaskInfo, into: string): string {
  const base = task.baseBranch ?? table.baseBranch;
  return `Pull request ${prName(task)} was merged into ${into}, not ${base}. Tasks that wait for this one start from ${base}, so it moves to Done once its work is there, or when you mark it done.`;
}

/** The commit a pull request was merged at, when it went into `base`. In any other branch its work isn't in the base. */
function mergedInto(pr: PrDetails, base: string): string | null {
  return pr.baseRef === null || pr.baseRef === base ? pr.headSha : null;
}

/** The pull request's title: the task's, on one line. */
function prTitle(task: TaskInfo): string {
  return githubText(withoutOwnFolders(task.title.replace(/[\r\n]+/g, " ").trim()));
}

/** What the check loop needs to know about the Chair's own usage (A10). */
export type ChairLimits = {
  out: (seat: SeatId) => SeatOut | null;
  /** The Chair failed with this error. Says so, and marks its seat out, when it is a usage limit. */
  markOut: (seat: SeatId, text: string) => string | null;
};

/** What GitHub told in one look at a table's pull requests. */
type Asked = { heard: boolean; trouble: string | null };

/** Work going on for a task that no seat does. "pull-request": the task sits in Review and gives way when you send feedback. */
type Busy = { done: Promise<void>; abort: AbortController; kind: "check" | "pull-request"; /** The button this comes from, so that every page can show it. */ pressed?: "approve" | "commit"; /** What is going to GitHub right now can't be called back. */ tooLate?: boolean };

/** Why a pull request update was cut short: your feedback comes first. Any other abort is Stop. */
const GIVE_WAY = "feedback";

/** How merging the base into a task's branch, and trying the result, went. */
type WithBase =
  | { outcome: "ready"; before: string; sha: string; changed: boolean; tested: boolean; text: string }
  | { outcome: "failed"; text: string }
  | ({ outcome: "conflicts"; files: string[]; from: string } & ConflictNews)
  | { outcome: "stopped" };

export class CheckLoop {
  private readonly call: ChairCall;
  private readonly gh: GhRunner;
  private readonly runner: CheckRunner;
  private readonly active = new Map<number, Busy>();
  /** The closed pull request the log told about, per task. */
  private readonly closedSaid: LastSaid;
  /** The last auto-merge line logged per task, so each reason is said once. */
  private readonly autoMergeSaid: LastSaid;
  /** The last conflict line logged per task, so each is said once. */
  private readonly conflictSaid: LastSaid;
  /** Why auto-merge gave up on a commit, or why a push of the base branch was refused, per task. */
  private readonly gaveUpSaid: LastSaid;
  /** Per table: the pull request that has the latest base in it and only waits for GitHub, so the others don't start over each time. */
  private readonly turns = new Map<number, { taskId: number; at: number }>();
  /** How often the base was brought in for one passed check (by check id). */
  private readonly updates = new Map<number, number>();
  /** The passed check whose final recheck you stopped, per task: that one waits for you. */
  private readonly stopped = new Map<number, number>();
  /** The commit Roundtable pushed that GitHub's checks should start on, per task. */
  private readonly expectCi = new Map<number, { sha: string; until: number }>();
  /** The commit each pull request in Review is at, and since when, as far as Roundtable saw. */
  private readonly headSeen = new Map<number, { sha: string; at: number }>();
  /** How often GitHub refused to merge a pull request's commit, per task. */
  private readonly mergeTries = new Map<number, { sha: string; tries: number }>();
  /** The commit with the latest base branch in it that GitHub still calls conflicting or behind, and since when, per task. */
  private readonly stuck = new Map<number, { sha: string; at: number }>();
  /** The pushed commit GitHub refused a pull request for, per task. */
  private readonly prRefused = new Map<number, string>();
  /** What GitHub's checks said for the card, per task. */
  private readonly ciSeen = new Map<number, { sha: string; at: number; state: CiState | null }>();
  /** Per table: the looks in a row in which GitHub told nothing about any pull request. */
  private readonly silent = new Map<number, number>();
  /** When the pull request of a task outside Review was last looked at. */
  private readonly lookedAt = new Map<number, number>();
  /** When each table's finished folders were last cleared. */
  private readonly clearedAt = new Map<number, number>();
  /** Tasks whose log says that their pull request was merged without their newest work (by task, the PR's link). */
  private readonly mergedSaid: LastSaid;
  /** Why a waiting task isn't started yet, so it is said once. */
  private readonly waitSaid: LastSaid;
  private ticking: Promise<number> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private starter: Starter | null = null;
  private limits: ChairLimits | null = null;
  /** Checks cut off when Roundtable last stopped, to start again once everything is wired. */
  private cutOff: { taskId: number; runId: number }[] = [];
  /** Task files that a check cut off had taken out are back. A check that starts again waits for it. */
  private notesBack: Promise<unknown> = Promise.resolve();
  private readonly saver: Saver;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly runs: RunManager,
    private readonly opts: CheckLoopOptions,
  ) {
    this.saver = saverFor(db);
    this.closedSaid = new LastSaid(db, "closed");
    this.autoMergeSaid = new LastSaid(db, "auto-merge");
    this.conflictSaid = new LastSaid(db, "conflict");
    this.gaveUpSaid = new LastSaid(db, "gave up");
    this.mergedSaid = new LastSaid(db, "merged");
    this.waitSaid = new LastSaid(db, "wait");
    this.call = countedCall(db, bus, opts.call ?? seatChairCall({ claude: findClaude, codex: findCodex }));
    this.gh = opts.gh === undefined ? realGh() : opts.gh;
    this.runner = new CheckRunner({ dataDir: opts.dataDir, ...(opts.commandTimeoutMs ? { timeoutMs: opts.commandTimeoutMs } : {}) });
  }

  /** Hooks the loop up: finished runs come here. */
  attach(starter: Starter): void {
    this.starter = starter;
    this.runs.setAfterRun((taskId, runId) => this.begin(taskId, runId));
  }

  /** Attaches the usage limits: a check whose Chair is out of usage waits for it. */
  setLimits(limits: ChairLimits): void {
    this.limits = limits;
  }

  /** Is a check (or a push) going for this task? Such a task can't be started, moved or deleted. */
  isChecking(taskId: number): boolean {
    return this.active.has(taskId);
  }

  /** Resolves when the task's check has ended (tests). */
  async whenDone(taskId: number): Promise<void> {
    await this.active.get(taskId)?.done;
  }

  /**
   * Stops a check that is going: kills the install, the check command or the Chair's
   * call, and the task goes to Failed. After a pass, nothing more goes to GitHub and the
   * task waits in Needs you. Throws when it is too late for that.
   */
  stop(taskId: number): boolean {
    const entry = this.active.get(taskId);
    if (!entry) return false;
    if (entry.tooLate) throw new RunError("Too late to stop: the pull request is on its way to GitHub.", 409);
    // Saved at once, so a check you stopped doesn't start again after a restart.
    const task = getTask(this.db, taskId);
    const runId = task?.state === "checking" ? task.runId : null;
    if (runId !== null) this.saver.save(() => setRunStopping(this.db, runId));
    entry.abort.abort();
    return true;
  }

  /** The task's check history, newest first. */
  checks(taskId: number): CheckInfo[] {
    return listChecks(this.db, taskId);
  }

  /**
   * "Approve" from Needs you (A7 Needs you → Review): push the branch and open
   * the PR. Runs while the request waits, so the page can show what happened.
   * `pushAnyway` is the key of a stopped push you looked at and want to send as it is.
   */
  async approve(taskId: number, pushAnyway?: string): Promise<TaskInfo> {
    const task = this.guard(taskId);
    if (task.state !== "needs_you") throw new RunError("Only a task in Needs you can be approved here.", 400);
    const table = tableFor(this.db, task);
    if (!table) throw new RunError("No such table", 404);
    const runId = task.runId;
    const approved = async () => {
      // Work git refused before is committed first, or the pull request would lack it.
      await this.runs.commitHeldBack(taskId);
      setCheckLater(this.db, taskId, null);
      const latest = listChecks(this.db, taskId)[0] ?? null;
      const mine = await this.takeHandEdits(task, latest);
      const folder = taskWorktree(this.db, taskId).path;
      const commitSha = folder && existsSync(folder) ? await headSha(folder) : null;
      let checkId = latest?.id ?? null;
      if (latest && latest.runId === runId && latest.source === "check" && latest.pass === null) {
        setVerdict(this.db, latest.id, { checker: "me", pass: true, problems: [], feedback: null });
        setCheckedCommit(this.db, latest.id, commitSha);
      } else if (latest?.pass !== true || latest.runId !== runId) {
        // Your verdict is a check of its own: it counts from here on, and what the Chair said stays in the history.
        const command = latest?.runId === runId ? { command: latest.command, commandPassed: latest.commandPassed, commandOutput: latest.commandOutput } : {};
        checkId = createCheck(this.db, { taskId, runId, round: Math.max(1, task.round), checker: "me", pass: true, commitSha, ...command }).id;
      }
      // You took the work as it is, so what the Chair still wanted is settled.
      outdateChecks(this.db, taskId, "chair");
      // Your verdict on the run, for learning which seat and model work (run_outcomes).
      if (runId !== null) recordOutcome(this.db, runId, "user_approved");
      // Your Approve stands for the work with your own changes in it.
      if (checkId !== null && mine) setCheckedCommit(this.db, checkId, mine);
      const check = checkId === null ? null : getCheck(this.db, checkId);
      return this.publish(task, table, runId, check, "needs_you", pushAnyway);
    };
    const abort = new AbortController();
    const done = approved();
    this.active.set(taskId, { done: done.then(() => undefined, () => undefined), abort, kind: "check", pressed: "approve" });
    this.tasksChanged(task.tableId);
    let problem: string | null;
    try {
      problem = await done;
    } finally {
      this.active.delete(taskId);
      this.tasksChanged(task.tableId);
    }
    if (problem !== null) throw new RunError(problem, 409);
    const after = getTask(this.db, taskId);
    if (!after) throw new RunError("No such task", 404);
    return after;
  }

  /**
   * Commits what you changed in the task's folder since its last check, so the pull request
   * has it, and names what stays uncommitted. Returns the new commit, or null when there was
   * nothing of yours.
   */
  private async takeHandEdits(task: TaskInfo, latest: CheckInfo | null): Promise<string | null> {
    const { path: folder, branch } = taskWorktree(this.db, task.id);
    if (!folder || !branch || !existsSync(folder)) return null;
    const run = task.runId ? getRun(this.db, task.runId) : null;
    const edits = await handEdits(folder, getFolderLeft(this.db, task.id), Date.parse(latest?.createdAt ?? run?.endedAt ?? "") || 0);
    if (edits) setFolderLeft(this.db, task.id, edits.left);
    if (edits && edits.others.length > 0) this.note(task, `Not committed, so not in the pull request: ${fileList(edits.others)}. They were in the task's folder already when the last check ran.`);
    if (!edits || edits.yours.length === 0) return null;
    const commit = await commitHandEdits(folder, edits.yours, `rt: ${task.title}`);
    if (commit.committed) {
      this.note(task, `Committed what you changed in the task's folder (${commit.sha}): ${fileList(edits.yours)}.`);
      return headSha(folder);
    }
    if (commit.reason === "clean") return null;
    if (commit.conflicts) {
      this.note(task, `Left a merge open in the task's folder: ${commit.error}`);
      return null;
    }
    throw new RunError(`Git refused to commit what you changed in the task's folder (${fileList(edits.yours)}). It said: ${redactSecrets(commit.error)}`, 409);
  }

  /**
   * "Commit and check" for a task that waits because git refused the commit, and "Check
   * again" for one whose check couldn't be made (packages, a check that fails on the base
   * branch too, no answer from the Chair): once the cause is fixed, the same work is
   * checked, with no new run.
   */
  async commitAndCheck(taskId: number): Promise<TaskInfo> {
    const task = this.guard(taskId);
    const table = tableFor(this.db, task);
    const held = uncommittedRun(this.db, taskId);
    const last = listChecks(this.db, taskId)[0];
    const again = !held && last?.source === "check" && last.pass === null && last.error !== null;
    const runId = task.runId ?? held?.id ?? last?.runId ?? null;
    if (task.state !== "needs_you" || !table || runId === null || (!held && !again)) throw new RunError("This task has no work waiting to be committed or checked again.", 400);
    const abort = new AbortController();
    const prepare = async () => {
      await this.folderBack(table, task);
      // What you changed in the task's folder to fix it is tested with the rest, so it has to be in the pull request too.
      await this.takeHandEdits(task, last ?? null);
      if (last?.commandPassed === false) await this.latestBase(task, table);
    };
    const done = held ? this.runs.commitHeldBack(taskId) : prepare();
    this.active.set(taskId, { done: done.catch(() => undefined), abort, kind: "check", pressed: "commit" });
    this.tasksChanged(task.tableId);
    try {
      await done;
    } finally {
      this.active.delete(taskId);
      this.tasksChanged(task.tableId);
    }
    if (!abort.signal.aborted && moveTaskIf(this.db, taskId, "needs_you", "checking")) this.begin(taskId, runId);
    this.tasksChanged(task.tableId);
    return getTask(this.db, taskId) ?? task;
  }

  /** Before the same work is checked again: what was fixed on the base branch comes in, and old results are forgotten. */
  private async latestBase(task: TaskInfo, table: TableInfo): Promise<void> {
    this.runner.forget(table);
    const wt = taskWorktree(this.db, task.id).path;
    if (!wt || !existsSync(wt)) return;
    const { base, mergedHead } = await this.baseFor(task, table);
    const merge = await this.runs.withTableLock(table.id, () => mergeBaseIntoBranch(wt, base, mergedHead));
    if (merge.outcome === "conflicts" && !merge.resumed) await abortMerge(wt);
    if (merge.outcome === "merged") this.note(task, `Brought the latest ${base} into the branch before checking again.`);
    else this.note(task, `Checking again without the latest ${base}: ${merge.outcome === "conflicts" ? `it conflicts in ${fileList(merge.files)}` : merge.message}.`);
  }

  /** Starts the checks that waited for a Chair that is back. */
  private checkWaiting(): void {
    for (const { taskId, tableId, runId } of checksWaiting(this.db)) {
      const task = getTask(this.db, taskId);
      const table = task ? tableFor(this.db, task) : null;
      if (!table || this.isBusy(taskId) || this.limits?.out(table.chairSeat)) continue;
      if (!moveTaskIf(this.db, taskId, "needs_you", "checking")) continue;
      this.log(taskId, runId, { kind: "status", text: "The Chair is back, so it checks this now." });
      this.begin(taskId, runId);
      this.tasksChanged(tableId);
    }
  }

  /**
   * Feedback from the user (Needs you or Review → Working): saved as a check,
   * then the next round starts with it in TASK.md, resuming the seat's session.
   * A task whose seat was retired starts fresh with the seat you pick first.
   * A task with a pull request first gets the latest base branch merged into its
   * branch (seats can't fetch or merge: no network, or no git), so a "fix the
   * conflict" round has the conflict to fix; the conflicted files are added to the feedback.
   */
  async feedback(taskId: number, text: string): Promise<TaskInfo> {
    const words = text.trim();
    if (!words) throw new RunError("Write what should change first", 400);
    if (words.length > 8000) throw new RunError("Keep the feedback under 8,000 characters", 400);
    await this.starter?.ready(taskId);
    await this.giveWay(taskId);
    let task = this.guard(taskId);
    if (task.state === "done" && task.prUrl) throw new RunError("This task's pull request is merged, so it can't go back. Make a new task for what should change.", 409);
    if (task.state !== "needs_you" && task.state !== "review") throw new RunError("Feedback goes to a task in Needs you or Review.", 400);
    if (!task.seat) throw new RunError("Pick a seat first", 400);
    if (!this.starter) throw new RunError("Runs aren't available here", 400);
    // Before anything is saved or merged: feedback no AI can start on isn't a round.
    checkStart(this.db, taskId);
    let full = task.pushHold ? `${words}\n\n${holdFeedback(task.pushHold)}` : words;
    const table = tableFor(this.db, task);
    const wt = taskWorktree(this.db, taskId);
    const abort = new AbortController();
    /** Stop, while the base is being merged in: nothing is sent, and a merge with conflicts is undone. */
    const stopped = async (conflicts: boolean) => {
      if (!abort.signal.aborted) return;
      if (conflicts && wt.path) await abortMerge(wt.path);
      throw new RunError("Stopped. Your feedback wasn't sent, and no round started.", 409);
    };
    // Without a pull request, a branch that waits to be merged by hand can conflict just the same.
    const sent = task.prUrl !== null || (task.state === "review" && (task.result === "pushed" || task.result === "local"));
    const there = task.result === "local" ? "" : "origin/";
    if (table && sent && wt.path && isAutomaticSeat(task.seat)) {
      this.active.set(taskId, { done: Promise.resolve(), abort, kind: "check" });
      try {
        // Uncommitted work would block the merge. If git still refuses it, the run is told why.
        await this.runs.commitHeldBack(taskId).catch(() => undefined);
        await this.folderBack(table, task);
        const { base, mergedHead } = await this.baseFor(task, table);
        const merge = await mergeBaseIntoBranch(wt.path, base, mergedHead);
        await stopped(merge.outcome === "conflicts" && !merge.resumed);
        if (merge.outcome === "conflicts") {
          const from = merge.from ?? base;
          full = `${full}\n\n${conflictFeedback(from, merge.files, merge)}`;
          this.note(task, `Merged ${there}${from} into the branch first; these files conflict: ${fileList(merge.files)}. They're listed in the feedback.`);
        } else if (merge.outcome === "merged") {
          this.note(task, `Merged ${there}${base} into the branch first, with no conflicts.`);
        } else {
          this.note(task, `Couldn't merge ${base} into the branch first: ${merge.message}`);
        }
      } finally {
        this.active.delete(taskId);
      }
      task = getTask(this.db, taskId) ?? task;
    } else if (table && wt.path && wt.branch && isAutomaticSeat(task.seat)) {
      // No pull request: a merge that is still open, and what was added to a pushed branch since, come first.
      this.active.set(taskId, { done: Promise.resolve(), abort, kind: "check" });
      try {
        const open = await openMerge(wt.path, table.baseBranch);
        if (open?.outcome === "conflicts") full = `${full}\n\n${conflictFeedback(open.from ?? table.baseBranch, open.files, open)}`;
        if (open?.outcome === "failed") this.note(task, `Couldn't finish the merge in the task's folder first: ${open.message}`);
        const own = !open && (await wasPushed(wt.path, wt.branch)) ? await mergeOwnBranch(wt.path, wt.branch, await baseRef(wt.path, table.baseBranch)) : null;
        await stopped(open?.outcome === "conflicts" || own?.outcome === "conflicts");
        if (own?.outcome === "conflicts") full = `${full}\n\n${conflictFeedback(wt.branch, own.files, { choose: own.conflicts.filter((c) => c.how !== null) })}`;
        if (own && own.outcome !== "same") this.note(task, own.outcome === "failed" ? `Couldn't bring in what is on GitHub: ${own.message}` : own.message);
      } finally {
        this.active.delete(taskId);
      }
      task = getTask(this.db, taskId) ?? task;
    }
    const round = Math.max(1, task.round) + 1;
    createCheck(this.db, { taskId, runId: task.runId, round: Math.max(1, task.round), checker: "me", source: "user", pass: false, feedback: redactSecrets(full) });
    if (task.runId !== null) recordOutcome(this.db, task.runId, "user_rejected");
    this.db.prepare(`UPDATE tasks SET round = ?, updated_at = ${NOW} WHERE id = ?`).run(round, taskId);
    try {
      return this.starter.start(taskId, undefined, isAutomaticSeat(task.seat) ? { resume: true, round, keep: true } : undefined).task;
    } catch (err) {
      // The seat is out of usage: the task waits, with your feedback, and goes on by itself.
      if (!(err instanceof LimitWait)) throw err;
      this.note(task, err.message);
      return getTask(this.db, taskId) ?? task;
    }
  }

  /**
   * On startup: a check cut off by a restart starts again (resumeChecks). One that is cut
   * off a second time waits for you, in case the check itself is what ends Roundtable.
   * Returns how many wait.
   */
  recover(): number {
    this.runner.endOld();
    const stuck = this.db.prepare("SELECT id FROM tasks WHERE state = 'checking'").all() as { id: number }[];
    let waiting = 0;
    const folders = this.db.prepare("SELECT worktree_path AS path FROM tasks WHERE worktree_path IS NOT NULL").all() as { path: string }[];
    this.notesBack = Promise.all(folders.map(({ path: folder }) => bringNotesBack(folder).catch((err: unknown) => console.error("Couldn't put a task's files back:", err instanceof Error ? err.message : err))));
    for (const { id } of stuck) {
      const task = getTask(this.db, id);
      const runId = task?.runId ?? null;
      const why = "Roundtable stopped while checking this.";
      const latest = listChecks(this.db, id)[0];
      if (latest && latest.pass === null && !latest.error) setVerdict(this.db, latest.id, { pass: null, error: why });
      if (runId !== null && checkCutOff(this.db, runId)) {
        this.cutOff.push({ taskId: id, runId });
        continue;
      }
      if (!moveTaskIf(this.db, id, "checking", "needs_you")) continue;
      waiting++;
      if (runId === null || !task) continue;
      // The card offers Check again for a check that says why it wasn't made.
      this.notChecked(id, runId, why);
      addRunEvent(this.db, runId, { kind: "error", text: "Roundtable stopped while checking this. Look it over: Approve, check it again, or send feedback." });
    }
    return waiting;
  }

  /** Starts the checks that recover() found again, once everything is wired. Returns how many. */
  resumeChecks(): number {
    const again = this.cutOff.splice(0);
    for (const { taskId, runId } of again) {
      this.log(taskId, runId, { kind: "status", text: "Roundtable stopped while checking this, so the check starts again." });
      this.begin(taskId, runId);
    }
    return again.length;
  }

  /** Starts looking at open pull requests every `pollMs`. */
  watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick(true).catch((err: unknown) => console.error("Couldn't look at the pull requests:", err instanceof Error ? err.message : err));
    }, this.opts.pollMs ?? POLL_MS);
    this.timer.unref();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.active.values()) a.abort.abort();
  }

  /**
   * One look at every task with a pull request and no round going: merged → Done (and
   * the worktree goes); in Review, with the table's auto-merge on, a PR whose checks are
   * green is merged first. Called by the timer (`timed`, which looks at tasks outside
   * Review less often), by the page when it gets focus, and by tests.
   * Looks never overlap: a second call while one runs waits for that one.
   */
  tick(timed = false): Promise<number> {
    this.ticking ??= this.lookAtPrs(timed).finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async lookAtPrs(timed: boolean): Promise<number> {
    let merged = 0;
    this.checkWaiting();
    for (const table of listTables(this.db)) {
      await this.releaseWaiting(table);
      await this.clearLeftFolders(table).catch((err: unknown) => console.error("Couldn't clear finished folders:", err instanceof Error ? err.message : err));
      const asked: Asked = { heard: false, trouble: null };
      for (const task of listTasks(this.db, table.id)) {
        try {
          if (await this.lookAtPr(task.id, timed, asked)) merged++;
        } catch (err) {
          console.error(`Couldn't look at the pull request of task ${task.id}:`, err instanceof Error ? err.message : err);
        }
      }
      this.showTrouble(table.id, asked);
    }
    return merged;
  }

  /** A line on the page when GitHub can't be read: until then, merged pull requests go unseen. */
  private showTrouble(tableId: number, asked: Asked): void {
    const shown = getTable(this.db, tableId)?.githubError ?? null;
    let next = shown;
    if (asked.trouble && !asked.heard) {
      const looks = (this.silent.get(tableId) ?? 0) + 1;
      this.silent.set(tableId, looks);
      if (looks >= SILENT_LOOKS) next = asked.trouble;
    } else if (asked.heard || !listTasks(this.db, tableId).some((t) => t.prUrl && (LOOKED_AT.has(t.state) || doneUnmerged(t)))) {
      this.silent.delete(tableId);
      next = null;
    }
    if (next === shown) return;
    setGithubError(this.db, tableId, next);
    this.bus.publish({ type: "table", tableId });
  }

  /** One look at one task's pull request. True when it was found merged, or merged here. */
  private async lookAtPr(taskId: number, timed: boolean, asked?: Asked): Promise<boolean> {
    const seen = getTask(this.db, taskId);
    if (seen && !seen.prUrl && seen.state === "review" && seen.result === "pushed" && !this.isBusy(taskId)) return this.openMissingPr(seen, timed);
    if (!seen?.prUrl || !(LOOKED_AT.has(seen.state) || doneUnmerged(seen)) || this.isBusy(taskId)) return false;
    if (seen.state !== "review" || seen.prState === "merged") {
      if ((timed || seen.state === "done") && Date.now() - (this.lookedAt.get(taskId) ?? 0) < OTHERS_MS) return false;
      this.lookedAt.set(taskId, Date.now());
    }
    const cwd = getTable(this.db, seen.tableId)?.path ?? "";
    const pr = await prDetails(this.gh, seen.prUrl, cwd, (why) => asked && (asked.trouble = why));
    if (pr && asked) asked.heard = true;
    const state = pr && (await this.prStateNow(seen, pr, cwd));
    const elsewhere = pr && (await this.goesElsewhere(seen, pr));
    const now = this.unchanged(seen);
    if (!pr || !state || !now) return false;
    const { task, table } = now;
    this.showPrState(task, state, elsewhere);
    if (task.state === "done") {
      if (pr.state === "merged") this.note(task, `Pull request ${prName(task)} was merged on GitHub.`);
      return false;
    }
    // Done means that its work is in the base branch: tasks that wait for it start from there.
    if (pr.state === "merged" && elsewhere) {
      if (seen.prState !== "merged") this.note(task, elsewhereText(table, task, elsewhere));
      return false;
    }
    if (pr.state === "merged") return this.foundMerged(table, task, pr);
    if (pr.state === "closed") {
      if (this.closedSaid.first(task.id, task.prUrl ?? "")) this.note(task, `The pull request was closed without merging. ${task.state === "review" ? "Send feedback to try again, or move the task on by hand." : "Roundtable opens a new one when this task's next round is approved."}`);
      return false;
    }
    this.closedSaid.delete(task.id);
    if (task.state !== "review") return false;
    if (pr.headSha && this.headSeen.get(task.id)?.sha !== pr.headSha) this.headSeen.set(task.id, { sha: pr.headSha, at: Date.now() });
    if (pr.mergeableState === "dirty" || pr.mergeableState === "behind") await this.fixConflict(pr.baseRef ? { ...table, baseBranch: pr.baseRef } : table, task, pr.mergeableState);
    else if (table.autoMerge) return this.autoMerge(table, task, pr);
    else if (pr.mergeableState === "clean" || pr.mergeableState === "has_hooks") this.cleanAfterFix(task);
    return false;
  }

  /**
   * The branch is on GitHub, but opening its pull request failed, or somebody opened it by
   * hand: find it, or try to open it again. True when it was found merged.
   */
  private async openMissingPr(seen: TaskInfo, timed: boolean): Promise<boolean> {
    const table = tableFor(this.db, seen);
    const { path: folder, branch } = taskWorktree(this.db, seen.id);
    if (!table?.githubRepo || !branch || !this.gh) return false;
    if (timed && Date.now() - (this.lookedAt.get(seen.id) ?? 0) < PR_RETRY_MS) return false;
    this.lookedAt.set(seen.id, Date.now());
    const pushed = (await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], { cwd: table.path })).stdout.trim();
    if (!pushed || this.prRefused.get(seen.id) === pushed) return false;
    const found = await findPullRequest(this.gh, table.githubRepo, branch, table.path);
    if (found === null || !this.unchanged(seen)) return false;
    // A closed one counts only for this very commit: then it was you who merged or closed it.
    if (found && (found.open || found.headSha === pushed)) {
      setPr(this.db, seen.id, found.url, null);
      setTaskResult(this.db, seen.id, "pr");
      this.note(seen, `Found the pull request of ${branch}: ${found.url}`);
      this.tasksChanged(seen.tableId);
      return this.lookAtPr(seen.id, false);
    }
    await this.hold(seen, async (signal) => {
      const check = listChecks(this.db, seen.id).find((c) => c.source === "check" && c.runId === seen.runId) ?? null;
      const cwd = folder && existsSync(folder) ? folder : table.path;
      const made = await openPullRequest({
        worktree: cwd,
        requests: path.join(this.opts.dataDir, "requests", String(table.id)),
        branch,
        baseBranch: table.baseBranch,
        githubRepo: table.githubRepo,
        title: prTitle(seen),
        body: this.prText(seen, table, check, seen.runId),
        gh: this.gh,
        signal,
        opened: (url) => setPr(this.db, seen.id, url, "open"),
      });
      if (made.prUrl) {
        setPr(this.db, seen.id, made.prUrl, "open");
        setTaskResult(this.db, seen.id, "pr");
        for (const m of made.messages) this.note(seen, m);
      } else if (made.refused) {
        // GitHub looked at it and said no: the same request gets the same answer.
        this.prRefused.set(seen.id, pushed);
        for (const m of made.messages) this.note(seen, m);
      }
    });
    return false;
  }

  /** The pull request in one word, for the card, the list and the map. GitHub's checks are read only when it says something is in the way. */
  private async prStateNow(task: TaskInfo, pr: PrDetails, cwd: string): Promise<PrState> {
    if (pr.state !== "open") return pr.state;
    const m = pr.mergeableState;
    // GitHub is still working it out: what it said before stands.
    if (m === null || m === "unknown") return task.prState === null || task.prState === "closed" ? "open" : task.prState;
    if (m === "dirty") return "conflicts";
    if (m === "draft" || this.mergeRefused(task.id, pr.headSha)) return "blocked";
    if (m !== "unstable" && m !== "blocked") return "open";
    let ci = this.ciSeen.get(task.id);
    if (task.state === "review" && pr.headSha && (ci?.sha !== pr.headSha || Date.now() - ci.at >= CI_CARD_MS)) {
      const answer = await ciState(this.gh, parsePrUrl(task.prUrl ?? "")?.repo ?? "", pr.headSha, cwd);
      ci = { sha: pr.headSha, at: Date.now(), state: answer?.state ?? null };
      this.ciSeen.set(task.id, ci);
    }
    if (ci?.state === "failed") return "checks_failed";
    if (ci?.state === "pending") return "checks_running";
    return m === "blocked" ? "blocked" : "open";
  }

  /** The branch a pull request goes into on GitHub, when it isn't the task's base branch. Null too once its merged work got there. */
  private async goesElsewhere(task: TaskInfo, pr: PrDetails): Promise<string | null> {
    const table = tableFor(this.db, task);
    if (!table || pr.baseRef === null || pr.baseRef === table.baseBranch) return null;
    if (pr.state !== "merged" || !pr.mergeSha) return pr.baseRef;
    const base = await fetchBase(table.path, table.baseBranch);
    return "sha" in base && (await containsCommit(table.path, base.sha, pr.mergeSha)) ? null : pr.baseRef;
  }

  private showPrState(task: TaskInfo, state: PrState, base: string | null = task.prBase ?? null): void {
    if (task.prState === state && (task.prBase ?? null) === base) return;
    setPrState(this.db, task.id, state);
    setPrBase(this.db, task.id, base);
    this.tasksChanged(task.tableId);
  }

  /** The button on the task's card whose work is still going, if any. */
  pressed(taskId: number): "approve" | "commit" | undefined {
    return this.active.get(taskId)?.pressed;
  }

  /** Is a seat, a check or a pull request update going for this task? */
  private isBusy(taskId: number): boolean {
    return this.active.has(taskId) || this.runs.isActive(taskId);
  }

  /**
   * The task and its table as they are now, or null when the task was started, moved,
   * sent back, deleted or got another pull request since `seen` was read. GitHub's
   * answers take a moment, and you can press things meanwhile: every step that acts
   * on an answer asks this first.
   */
  private unchanged(seen: TaskInfo): { task: TaskInfo; table: TableInfo } | null {
    if (this.isBusy(seen.id)) return null;
    const task = getTask(this.db, seen.id);
    const table = task ? getTable(this.db, task.tableId) : null;
    if (!task || !table || task.running) return null;
    const same = task.state === seen.state && task.prUrl === seen.prUrl && task.runId === seen.runId && task.round === seen.round;
    return same ? { task, table } : null;
  }

  /**
   * Marks a task busy while Roundtable works on its pull request or in its folder, so
   * Start, Delete and a second look keep off. Resolves when the work is done, or
   * earlier once it calls `goOn` (a check command can take many minutes, and the
   * other pull requests shouldn't wait for it).
   */
  private hold(task: TaskInfo, work: (signal: AbortSignal, goOn: () => void) => Promise<void>): Promise<void> {
    const abort = new AbortController();
    return new Promise((goOn) => {
      const done = work(abort.signal, goOn)
        .catch((err: unknown) => console.error(`Couldn't finish the pull request work of task ${task.id}:`, err instanceof Error ? err.message : err))
        .finally(() => {
          this.active.delete(task.id);
          this.tasksChanged(task.tableId);
          goOn();
        });
      this.active.set(task.id, { done, abort, kind: "pull-request" });
    });
  }

  /** Your words come first: a pull request update that is going stops for them, and its folder is as before. */
  private async giveWay(taskId: number): Promise<void> {
    const entry = this.active.get(taskId);
    if (entry?.kind !== "pull-request") return;
    entry.abort.abort(GIVE_WAY);
    await entry.done;
  }

  /**
   * The pull request was merged on GitHub. The task is Done, unless its last round ended
   * after the merge and left work the pull request doesn't hold: you haven't decided
   * about that yet, so the task stays where it is and says so once.
   */
  private async foundMerged(table: TableInfo, task: TaskInfo, pr: PrDetails): Promise<boolean> {
    const left = await this.leftOver(table, task, pr);
    if (left.any) {
      const ended = listRuns(this.db, task.id)[0]?.endedAt;
      if (task.state !== "review" && ended && pr.mergedAt && Date.parse(pr.mergedAt) < Date.parse(ended)) {
        if (this.mergedSaid.first(task.id, task.prUrl ?? "")) {
          const next = task.state === "needs_you" ? "Approve opens a new pull request with it, feedback starts another round" : "Starting the task again goes on with it";
          this.note(task, `Pull request ${prName(task)} was merged on GitHub before this round ended, so the newer work isn't in it. ${next}. If you don't need it, mark the task done.`);
        }
        return false;
      }
    }
    // Asking git took a moment: the task may have moved on.
    if (!this.unchanged(task)) return false;
    return this.markMerged(table, task, pr.headSha, left.commits);
  }

  /** Does the task's branch or folder hold work that its merged pull request doesn't? `commits` says it in words, for commits. */
  private async leftOver(table: TableInfo, task: TaskInfo, pr: PrDetails): Promise<{ any: boolean; commits: string | null }> {
    const wt = taskWorktree(this.db, task.id);
    if (!wt.branch) return { any: false, commits: null };
    const own = pr.headSha && (await fetchPrHead(table.path, parsePrUrl(task.prUrl ?? "")?.number ?? 0, pr.headSha)) ? await commitsNotIn(table.path, `refs/heads/${wt.branch}`, pr.headSha, pr.baseRef ?? table.baseBranch) : null;
    const commits = own ? `${own === 1 ? "1 newer commit isn't" : `${own} newer commits aren't`} in the pull request. The branch ${wt.branch} in your project keeps ${own === 1 ? "it" : "them"}.` : null;
    const uncommitted = wt.path !== null && existsSync(wt.path) && (await uncommittedFiles(wt.path))?.length !== 0;
    return { any: own !== 0 || uncommitted, commits };
  }

  /** → Done after a merge. The page hears about it at once; the worktree is removed after. `left` names newer commits that weren't merged. */
  private async markMerged(table: TableInfo, task: TaskInfo, prHead: string | null, left: string | null = null): Promise<boolean> {
    if (!moveTaskIf(this.db, task.id, task.state, "done")) return false;
    setPrState(this.db, task.id, "merged");
    this.db.prepare("UPDATE tasks SET queued = 0 WHERE id = ?").run(task.id);
    this.autoMergeSaid.delete(task.id);
    this.conflictSaid.delete(task.id);
    this.note(task, "The pull request was merged on GitHub. Done.");
    await this.releaseWaiting(table);
    this.tasksChanged(table.id);
    const { path: wt, branch } = taskWorktree(this.db, task.id);
    if (left) this.note(task, left);
    else if (branch && prHead) await noteMerged(table.path, branch, prHead);
    if (wt) await this.removeFolder(table, task, wt, (text) => this.note(task, text));
    await clearMerged(table.path);
    return true;
  }

  /** Removes a merged task's folder, unless it holds work that is nowhere else. `say` hears why it stays, or that it is gone. */
  private async removeFolder(table: TableInfo, task: TaskInfo, wt: string, say: (text: string) => void): Promise<boolean> {
    const nested = existsSync(wt) ? await nestedRepos(wt) : [];
    if (nested === null) {
      say(`Kept the task's folder, because git couldn't say whether everything in it is in the pull request: ${wt}`);
      return false;
    }
    if (nested.length > 0) {
      say(`Kept the task's folder ${wt}: ${fileList(nested.map((n) => n.path))} ${nested.length === 1 ? "holds" : "hold"} work that isn't in the pull request. Delete it when you don't need it.`);
      return false;
    }
    const leftOut = leftOutFiles(wt);
    if (leftOut.length > 0) {
      const kept = path.join(this.opts.dataDir, "kept", String(table.id), `task-${task.id}`);
      if (!keepLeftOut(wt, leftOut, kept)) {
        say(`Kept the task's folder ${wt}: it holds files that .gitignore skips, so they aren't in the pull request. Delete it when you don't need them.`);
        return false;
      }
      say(`The pull request doesn't have ${fileList(leftOut)}, because .gitignore skips ${leftOut.length === 1 ? "it" : "them"}. Kept a copy in ${kept}.`);
      }
    const r = await removeWorktree(table.path, wt, this.opts.dataDir);
    say(r.message);
    if (r.removed) this.db.prepare("UPDATE tasks SET worktree_path = NULL WHERE id = ?").run(task.id);
    return r.removed;
  }

  /** Folders of merged tasks that couldn't be removed at once, because a program had a file open: again at each start, and every hour. */
  private async clearLeftFolders(table: TableInfo): Promise<void> {
    if (Date.now() - (this.clearedAt.get(table.id) ?? 0) < CLEAR_MS || !existsSync(table.path)) return;
    this.clearedAt.set(table.id, Date.now());
    const left = this.db.prepare("SELECT id FROM tasks WHERE table_id = ? AND state = 'done' AND pr_state = 'merged' AND worktree_path IS NOT NULL").pluck().all(table.id) as number[];
    for (const id of left) {
      const task = getTask(this.db, id);
      const wt = taskWorktree(this.db, id).path;
      if (!task || !wt || task.state !== "done" || this.isBusy(id)) continue;
      // Why it stays was said once already.
      await this.hold(task, async () => {
        if (await this.removeFolder(table, task, wt, () => undefined)) this.note(task, "Removed the task's folder, which couldn't be removed before.");
      });
    }
    await clearMerged(table.path);
    await clearGoneFolders(this.opts.dataDir, table.id);
  }

  /**
   * The branch to bring into a task's own: what its open pull request goes into, which isn't
   * the table's base branch anymore once you changed either of them. The new base's work
   * would otherwise end up in a pull request for the old one. `mergedHead` is for mergeBaseIntoBranch.
   */
  private async baseFor(task: TaskInfo, table: TableInfo): Promise<{ base: string; mergedHead: string | null }> {
    const pr = task.prUrl ? await prDetails(this.gh, task.prUrl, table.path) : null;
    if (pr?.state === "open" && pr.baseRef) return { base: pr.baseRef, mergedHead: null };
    if (pr?.state !== "merged") return { base: table.baseBranch, mergedHead: null };
    await this.fetchMerged(task, table, pr);
    return { base: table.baseBranch, mergedHead: mergedInto(pr, table.baseBranch) };
  }

  /** Merging on top of a merged pull request needs its last commit here. */
  private async fetchMerged(task: TaskInfo, table: TableInfo, pr: PrDetails): Promise<void> {
    if (pr.headSha) await fetchPrHead(table.path, parsePrUrl(task.prUrl ?? "")?.number ?? 0, pr.headSha);
  }

  /** The branch was pushed, but the task has no pull request: one that was merged meanwhile counts, and is saved with the task. */
  private async withLostPr(task: TaskInfo, table: TableInfo, branch: string): Promise<TaskInfo> {
    const found = table.githubRepo ? await findPullRequest(this.gh, table.githubRepo, branch, table.path) : null;
    if (!found || found.open || (await prDetails(this.gh, found.url, table.path))?.state !== "merged") return task;
    setPr(this.db, task.id, found.url, null);
    return { ...task, prUrl: found.url };
  }

  /** The task's known pull request, when it was merged on GitHub already. */
  private async mergedPr(task: TaskInfo, table: TableInfo): Promise<PrDetails | null> {
    if (!task.prUrl) return null;
    const pr = await prDetails(this.gh, task.prUrl, table.path);
    if (pr?.state !== "merged") return null;
    await this.fetchMerged(task, table, pr);
    return pr;
  }

  /**
   * Auto-merge (opt-in per table, A12): the final recheck before merging. Merges only
   * the commit the task's latest passed check was made on, only when GitHub's own checks
   * on it all passed (or there are none), GitHub says the PR merges cleanly, and the base
   * branch hasn't moved since that check. If it moved, the base is brought into the branch
   * and the check command runs on the two together first (see takeInBase). Anything else
   * leaves it for you, said once in the log. Returns true when it merged.
   */
  private async autoMerge(table: TableInfo, task: TaskInfo, pr: PrDetails): Promise<boolean> {
    const say = (text: string) => {
      if (this.autoMergeSaid.first(task.id, text)) this.note(task, text);
    };
    /**
     * Said once, and the others at this table don't wait for this one any longer. The phone was
     * told that Roundtable merges it, so it hears of this too, unless it knew (`known`).
     */
    const leave = (text: string, known = false) => {
      this.endTurn(table.id, task.id);
      if (!known && this.autoMergeSaid.get(task.id) !== text && !this.inLog(task, text)) this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
      say(text);
      return false;
    };
    if (uncommittedRun(this.db, task.id)) return leave("Auto-merge is on, but git refused to commit this task's last changes, so the pull request lacks them. It waits for you.");
    const latest = listChecks(this.db, task.id)[0] ?? null;
    if (!latest || latest.pass !== true) return leave("Auto-merge is on, but this task's last check didn't pass, so it waits for you to merge.", true);
    if (this.stopped.get(task.id) === latest.id || this.mergeRefused(task.id, pr.headSha)) return false;
    const unseen = latest.checker === "chair" ? unseenCode(latest.unseen) : [];
    if (unseen.length > 0) return leave(`Auto-merge is on, but the changes were too long to show the Chair all of ${fileList(unseen)}. It waits for you: look at those files, then merge it yourself.`, true);
    const repo = parsePrUrl(task.prUrl ?? "")?.repo;
    const head = pr.headSha;
    if (!repo || !head) return false;
    if (pr.baseRef && pr.baseRef !== table.baseBranch) return leave(`Auto-merge is on, but the pull request goes into ${pr.baseRef}, not ${table.baseBranch}. It waits for you.`);
    if (latest.commitSha && latest.commitSha !== head) {
      return leave(`Auto-merge is on, but the pull request has commits that weren't checked here (it is at ${head.slice(0, 7)}, the check was on ${latest.commitSha.slice(0, 7)}). It waits for you: merge it yourself, or send feedback for another round.`);
    }
    const ci = await ciState(this.gh, repo, head, table.path);
    if (!ci) {
      say("Auto-merge: GitHub didn't say how its checks went on this commit. Roundtable asks again.");
      return false;
    }
    this.ciSeen.set(task.id, { sha: head, at: Date.now(), state: ci.state });
    if (ci.state === "pending") {
      say("Auto-merge: waiting for GitHub's checks to finish.");
      return false;
    }
    if (ci.state === "failed") return leave(`Auto-merge is on, but GitHub's checks failed (${ci.failing.slice(0, 5).join(", ")}), so it won't merge. Send feedback for another round, or merge it yourself.`);
    const expected = this.expectCi.get(task.id);
    if (ci.state === "none" && expected?.sha === head) {
      if (Date.now() < expected.until) {
        say("Auto-merge: waiting for GitHub's checks to start on the new commit.");
        return false;
      }
      if (!table.checkCommand) return leave("Auto-merge is on, but GitHub's checks never started on the new commit, so nothing has tested it. It waits for you.");
    }
    if (ci.state === "none" && Date.now() - (this.headSeen.get(task.id)?.at ?? 0) < (this.opts.ciWaitMs ?? CI_WAIT_MS)) {
      say("Auto-merge: GitHub shows no checks on this commit yet. Roundtable gives them a few minutes to start.");
      return false;
    }
    // "clean": mergeable and every rule met. "has_hooks" is clean with hooks. "unknown" means GitHub is still working it out.
    if (pr.mergeableState === "unknown" || pr.mergeableState === null) return false;
    if (pr.mergeableState !== "clean" && pr.mergeableState !== "has_hooks") {
      const why: Record<string, string> = {
        dirty: "it conflicts with the base branch",
        behind: "the base branch moved on and GitHub wants it updated first",
        blocked: "a branch rule (like a required review) blocks it",
        unstable: "some of GitHub's checks aren't passing",
        draft: "it's a draft",
      };
      return leave(`Auto-merge is on, but ${why[pr.mergeableState] ?? `GitHub says it can't merge yet (${pr.mergeableState})`}. It waits for you.`);
    }

    // GitHub is fine with it. What is left takes git, and then the merge: the task is busy until then.
    if (!this.unchanged(task)) return false;
    let merged = false;
    await this.hold(task, async (signal, goOn) => {
      const wt = taskWorktree(this.db, task.id);
      const folder = wt.path && existsSync(wt.path) ? wt.path : null;
      const base = await this.runs.withTableLock(table.id, () => fetchBase(folder ?? table.path, table.baseBranch));
      if ("error" in base) return say(`Auto-merge: couldn't fetch ${table.baseBranch} to see whether it moved since the check (${base.error}). Roundtable tries again.`);
      const moved = !(await containsCommit(folder ?? table.path, head, base.sha));
      // A check from before Roundtable saved commits: it stands for this commit only if the task's folder is there too.
      const known = latest.commitSha !== null || (folder !== null && (await headSha(folder)) === head);
      if (!known) return void leave("Auto-merge is on, but Roundtable can't tell whether the commit on GitHub is the one that was checked. It waits for you to merge.");

      // Every auto-merge is looked through too. What you chose to push may be merged.
      if (!this.pushedAnyway(task.id)) {
        const secrets = await secretsInMerge(folder ?? table.path, head, base.sha);
        if (secrets === null) return say("Auto-merge: Roundtable couldn't look through this pull request for secrets. It tries again.");
        if (secrets.length > 0) return void leave(`Auto-merge is on, but this pull request holds what looks like a secret (${secrets.slice(0, 5).map(holdLine).join("; ")}). It waits for you: send feedback to have it taken out, or merge it yourself.`);
      }

      const untested = moved && !table.checkCommand && ci.state === "none";
      if ((moved && !untested) || (latest.commitSha === null && table.checkCommand)) {
        // Pull requests are brought up to date one at a time: each merge moves the base for the others.
        if (this.turnTaken(table.id, task.id)) return;
        if (!folder || !wt.branch) return void leave(`Auto-merge is on, but ${table.baseBranch} moved on since the check, and this task has no folder left to test the two together in. It waits for you.`);
        const times = this.updates.get(latest.id) ?? 0;
        if (times >= MAX_BASE_UPDATES) {
          return void leave(`Auto-merge: ${table.baseBranch} keeps moving. Roundtable brought it into this pull request ${times} times and it moved on each time, so it waits for you to merge.`);
        }
        this.turns.set(table.id, { taskId: task.id, at: Date.now() });
        const taken = await this.takeInBase(table, task, latest, { path: folder, branch: wt.branch }, signal, goOn, () => getTable(this.db, table.id)?.autoMerge === true);
        if (taken.outcome === "ready") {
          if (taken.changed) this.updates.set(latest.id, times + 1);
          this.expectCi.delete(task.id);
          if (ci.state !== "none") this.expectCi.set(task.id, { sha: taken.sha, until: Date.now() + CI_START_MS });
          say(`Auto-merge: ${taken.text} Roundtable merges it once GitHub says it's fine.`);
        } else if (taken.outcome === "failed") leave(taken.text);
        // GitHub hasn't seen the conflict yet. Once it has, the next look sends it to the seat.
        else if (taken.outcome === "conflicts" && !taken.resumed) await abortMerge(folder);
        if (taken.outcome !== "ready") this.endTurn(table.id, task.id);
        return;
      }

      const asking = await changesAskedBy(this.gh, task.prUrl ?? "", table.path);
      if (!asking) return say("Auto-merge: GitHub didn't say whether somebody asked for changes. Roundtable asks again.");
      if (asking.length > 0) return void leave(`Auto-merge is on, but ${asking.slice(0, 5).join(", ")} ${asking.length === 1 ? "asks" : "ask"} for changes on GitHub. It waits for you: send feedback for another round, or merge it yourself.`);

      const method = await mergeMethod(this.gh, task.prUrl ?? "", table.path);
      // The last look: nothing between here and the merge waits for anything.
      const fresh = getTable(this.db, table.id);
      if (signal.aborted || !fresh?.autoMerge || fresh.baseBranch !== table.baseBranch || getTask(this.db, task.id)?.state !== "review" || listChecks(this.db, task.id)[0]?.id !== latest.id) return;
      const busy = this.active.get(task.id);
      if (busy) busy.tooLate = true;
      const result = await mergePr(this.gh, task.prUrl ?? "", head, table.path, method);
      const tested = untested ? ` ${table.baseBranch} moved on since the check, and this table has no check command and GitHub runs no checks, so nothing has tested the two together.` : "";
      say(
        result.merged
          ? `Auto-merge: the check passed, GitHub's checks are ${ci.state === "none" ? "not set up (none to wait for)" : "green"}, and GitHub says it merges cleanly with no conflicts (${pr.mergeableState}, commit ${head.slice(0, 7)}).${tested} ${result.message}`
          : `Auto-merge failed. ${result.message}${result.down ? ". Roundtable tries again." : ""}`,
      );
      if (result.merged) {
        const left = await this.leftOver(table, task, pr);
        merged = await this.markMerged(table, task, head, left.commits);
        return;
      }
      this.endTurn(table.id, task.id);
      if (result.down) return;
      const tries = this.mergeTries.get(task.id)?.sha === head ? (this.mergeTries.get(task.id)?.tries ?? 0) + 1 : 1;
      this.mergeTries.set(task.id, { sha: head, tries: result.final ? MAX_MERGE_TRIES : tries });
      if (!result.final && tries < MAX_MERGE_TRIES) return;
      const text = `Auto-merge stops here for this commit, so it waits for you to merge. ${result.message}`;
      if (this.gaveUpSaid.first(task.id, `${head} ${text}`)) {
        this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
        this.note(task, text);
      }
      this.showPrState(task, "blocked");
    });
    return merged;
  }

  /** Did you press "Push it anyway" for this task? */
  private pushedAnyway(taskId: number): boolean {
    return this.db.prepare("SELECT 1 FROM run_events e JOIN runs r ON r.id = e.run_id WHERE r.task_id = ? AND e.kind = 'status' AND instr(e.data, ?) > 0 LIMIT 1").get(taskId, PUSHED_ANYWAY) !== undefined;
  }

  /** Did GitHub refuse to merge this very commit for good, or too often? */
  private mergeRefused(taskId: number, sha: string | null): boolean {
    const last = this.mergeTries.get(taskId);
    return last !== undefined && last.sha === sha && last.tries >= MAX_MERGE_TRIES;
  }

  private endTurn(tableId: number, taskId: number): void {
    if (this.turns.get(tableId)?.taskId === taskId) this.turns.delete(tableId);
  }

  /** Is another pull request of this table up to date already, waiting only for its command or for GitHub? */
  private turnTaken(tableId: number, taskId: number): boolean {
    const turn = this.turns.get(tableId);
    if (!turn || turn.taskId === taskId) return false;
    if (this.active.has(turn.taskId)) return true;
    if (Date.now() - turn.at < TURN_MS && getTask(this.db, turn.taskId)?.state === "review") return true;
    this.turns.delete(tableId);
    return false;
  }

  /**
   * Merges the latest base into a task's branch in its worktree and runs the table's check
   * command on the result (no AI usage). "ready": both went well, and nothing is pushed yet.
   * "stopped": it was stopped, or the command failed, which sends the task to Needs you with
   * the output. Unless it is "ready" or left with conflicts, the folder is as it was.
   */
  private async tryWithBase(
    table: TableInfo,
    task: TaskInfo,
    check: CheckInfo | null,
    worktree: string,
    signal: AbortSignal,
    o: { from: "review" | "checking" | "needs_you"; goOn?: () => void; wanted?: () => boolean; mergedHead?: string | null; runCommand?: boolean },
  ): Promise<WithBase> {
    const before = await headSha(worktree);
    if (!before) return { outcome: "failed", text: "git can't read the task's folder. It waits for you." };
    const passed = check?.pass === true ? check : null;
    const merge = await this.runs.withTableLock(table.id, () => mergeBaseIntoBranch(worktree, table.baseBranch, o.mergedHead));
    if (merge.outcome === "failed") return { outcome: "failed", text: `Roundtable couldn't merge ${table.baseBranch} into the branch: ${merge.message}` };
    if (merge.outcome === "conflicts") return { ...merge, outcome: "conflicts", from: merge.from ?? table.baseBranch };
    // Commits added on GitHub are on the pull request already; ones that are only here never went through a check.
    const branch = taskWorktree(this.db, task.id).branch;
    const known = branch && (await wasPushed(worktree, branch)) ? `refs/remotes/origin/${branch}` : null;
    if (o.from === "review" && passed?.commitSha && !(await onlyBaseMerges(worktree, passed.commitSha, table.baseBranch, known))) {
      await resetTracked(worktree, before);
      return { outcome: "failed", text: "The task's folder has commits that weren't checked, so Roundtable leaves this pull request to you. Send feedback for another round, or merge it yourself." };
    }

    const head = await headSha(worktree);
    const stop = async () => {
      if (!signal.aborted && (o.wanted?.() ?? true)) return false;
      await resetTracked(worktree, before);
      if (o.from === "review" && signal.aborted && signal.reason !== GIVE_WAY) {
        if (check) this.stopped.set(task.id, check.id);
        this.note(task, `Stopped bringing ${table.baseBranch} into the branch. The pull request is as it was, and waits for you.`);
      }
      return true;
    };
    if (!head || (await stop())) return { outcome: "stopped" };

    // The branch had the latest base already, and this very commit passed: nothing to do.
    if (head === before && passed?.commitSha === head) return { outcome: "ready", before, sha: head, changed: false, tested: false, text: `The branch has the latest ${table.baseBranch} already.` };

    const merged = `Merged origin/${table.baseBranch} into the branch with no conflicts`;
    if (!table.checkCommand) return { outcome: "ready", before, sha: head, changed: true, tested: false, text: `${merged}. This table has no check command, so only GitHub's checks can test the two together.` };
    if (o.runCommand === false) return { outcome: "ready", before, sha: head, changed: true, tested: false, text: `${merged}.` };

    o.goOn?.();
    this.note(task, `Merged origin/${table.baseBranch} into the branch. Running the check command on the two together: ${table.checkCommand}`);
    const command = await this.runner.run({ table, worktree, signal, say: (text) => this.note(task, text) });
    if ((await stop()) || command.kind === "stopped") return { outcome: "stopped" };
    const fine = command.kind === "ran" && command.passed;
    if (!fine) await resetTracked(worktree, before);
    if (fine) return { outcome: "ready", before, sha: head, changed: true, tested: true, text: `${merged} and ran the check command on the two together: it passed.` };

    const blocked = command.kind === "blocked";
    const text = blocked ? command.why : `With the latest ${table.baseBranch} merged in, the check command \`${command.line}\` fails.`;
    createCheck(this.db, {
      taskId: task.id,
      runId: task.runId,
      round: Math.max(1, task.round),
      checker: "chair",
      command: command.line,
      commandPassed: false,
      commandOutput: command.output,
      ...(blocked ? { pass: null, error: text } : { pass: false, problems: [text] }),
      commitSha: head,
    });
    this.note(task, `${text} Nothing was pushed or merged. It waits for you${blocked ? "" : ": send feedback to have it fixed, or approve it anyway"}.`);
    moveTaskIf(this.db, task.id, o.from, "needs_you");
    return { outcome: "stopped" };
  }

  /** Brings the latest base into a pull request in Review: merge, check command, push. The passed check then stands for the new commit. */
  private async takeInBase(table: TableInfo, task: TaskInfo, check: CheckInfo | null, wt: { path: string; branch: string }, signal: AbortSignal, goOn: () => void, wanted?: () => boolean): Promise<WithBase> {
    const taken = await this.tryWithBase(table, task, check, wt.path, signal, { from: "review", goOn, ...(wanted ? { wanted } : {}) });
    if (taken.outcome !== "ready" || !taken.changed) return taken;
    // You can merge or close it on GitHub while this goes on: then there is nothing to update, and the next look sees it.
    const pr = await prDetails(this.gh, task.prUrl ?? "", table.path);
    if (pr && pr.state !== "open") {
      await resetTracked(wt.path, taken.before);
      return { outcome: "stopped" };
    }
    const busy = this.active.get(task.id);
    if (busy) busy.tooLate = true;
    const result = await publishBranch({
      worktree: wt.path,
      branch: wt.branch,
      baseBranch: table.baseBranch,
      githubRepo: table.githubRepo,
      title: prTitle(task),
      body: "",
      gh: this.gh,
      pushOnly: true,
    });
    if (busy) busy.tooLate = false;
    if (result.hold) {
      // The merge stays: what you decide about is exactly these commits.
      setPushHold(this.db, task.id, result.hold);
      for (const m of result.messages) this.note(task, m);
      this.note(task, heldText(result.hold));
      moveTaskIf(this.db, task.id, "review", "needs_you");
      return { outcome: "stopped" };
    }
    if (result.outcome === "failed") {
      await resetTracked(wt.path, taken.before);
      // Said once and left there: another try at every look would run the check command again and again.
      if (check) this.stopped.set(task.id, check.id);
      const text = `Roundtable merged ${table.baseBranch} into the branch, but couldn't push it, so the pull request is as it was. ${result.messages.join(" ")} It waits for you: fix that and send feedback, or merge it on GitHub.`;
      if (this.gaveUpSaid.first(task.id, `${taken.before} ${text}`)) this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
      return { outcome: "failed", text };
    }
    // Only what was tested counts as checked: a push that had to take in other commits doesn't.
    if (check?.pass === true && (await headSha(wt.path)) === taken.sha && (!check.commitSha || (await onlyBaseMerges(wt.path, check.commitSha, table.baseBranch)))) setCheckedCommit(this.db, check.id, taken.sha);
    return { ...taken, text: `${taken.text} ${result.messages.join(" ")}` };
  }

  /**
   * A PR that conflicts with its base branch ("dirty"), or that GitHub wants updated
   * first ("behind"), usually because another task's PR was merged. Roundtable
   * merges origin/<base> into the task's branch in its worktree. With no conflicts
   * it runs the check command on the result and pushes that merge itself. With conflicts
   * it sends the task back to its seat (resuming its session) with the conflicted files
   * listed; the usual check then runs and pushes the result, and the next look at the PR
   * shows whether GitHub now says it merges cleanly. After MAX_CONFLICT_FIXES tries it
   * leaves it to you.
   */
  private async fixConflict(table: TableInfo, task: TaskInfo, state: "dirty" | "behind"): Promise<void> {
    const say = (text: string) => {
      if (this.conflictSaid.first(task.id, text)) this.note(task, text);
    };
    const what = state === "dirty" ? `the pull request conflicts with ${table.baseBranch}` : `the pull request has to be updated with ${table.baseBranch} first`;
    const wt = taskWorktree(this.db, task.id);
    const { path: folder, branch } = wt;
    if (!folder || !branch) return say(`GitHub says ${what}, and this task has no worktree left to fix it in. Fix it on GitHub, or send feedback.`);
    if (!task.seat || !isAutomaticSeat(task.seat) || !this.starter) return say(`GitHub says ${what}. Fix it on GitHub, or send feedback.`);
    const latest = listChecks(this.db, task.id)[0] ?? null;
    if (latest && this.stopped.get(task.id) === latest.id) return;
    const tries = conflictTries(this.db, task.id);
    if (tries >= MAX_CONFLICT_FIXES) {
      const text = `GitHub still says ${what}, after ${tries} tries to fix it. It waits for you: fix it on GitHub, or send feedback.`;
      if (this.conflictSaid.get(task.id) !== text) this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
      return say(text);
    }

    // With auto-merge on, one pull request at a time is brought up to date: each merge moves the base for the others.
    if (table.autoMerge && this.turnTaken(table.id, task.id)) return;
    if (table.autoMerge) this.turns.set(table.id, { taskId: task.id, at: Date.now() });

    const seat = task.seat;
    const round = Math.max(1, task.round) + 1;
    let sendBack = false;
    await this.hold(task, async (signal, goOn) => {
      const gone = await this.folderBack(table, task);
      if (gone) {
        this.endTurn(table.id, task.id);
        return say(`GitHub says ${what}. ${gone} Fix it on GitHub.`);
      }
      const taken = await this.takeInBase(table, task, latest, { path: folder, branch }, signal, goOn);
      if (taken.outcome !== "ready" || !taken.changed) this.endTurn(table.id, task.id);
      if (taken.outcome === "failed") return say(`GitHub says ${what}. ${taken.text}`);
      if (taken.outcome === "stopped") return;
      if (taken.outcome === "ready" && !taken.changed) {
        const since = this.stuck.get(task.id);
        if (since?.sha !== taken.sha) this.stuck.set(task.id, { sha: taken.sha, at: Date.now() });
        else if (Date.now() - since.at >= STUCK_MS) {
          const text = `GitHub still ${state === "dirty" ? `says that the pull request conflicts with ${table.baseBranch}` : `wants the pull request updated with ${table.baseBranch} first`}, although it has the latest ${table.baseBranch}. It waits for you: look at it on GitHub, or send feedback.`;
          if (this.conflictSaid.get(task.id) !== text) this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
          return say(text);
        }
        return say(`GitHub says ${what}. ${taken.text} GitHub may need a moment to notice.`);
      }
      if (taken.outcome === "ready") {
        this.conflictSaid.delete(task.id);
        this.note(task, `GitHub said ${what}. ${taken.text} GitHub checks the pull request again now; Roundtable looks at it again within a minute.`);
        return;
      }
      if (signal.aborted) {
        // Your feedback finds the merge in progress and lists the files itself; Stop leaves it to you.
        if (latest && signal.reason !== GIVE_WAY) this.stopped.set(task.id, latest.id);
        return;
      }
      try {
        checkStart(this.db, task.id);
        await this.starter?.ready(task.id);
      } catch (err) {
        if (!(err instanceof RunError)) throw err;
        if (!taken.resumed) await abortMerge(folder);
        this.endTurn(table.id, task.id);
        return say(`GitHub says ${what}, in ${taken.files.join(", ")}. ${seatLabel(seat)} can't start on it: ${err.message.replace(/\.$/, "")}. Roundtable sends it once ${seatLabel(seat)} can start. Or fix it on GitHub.`);
      }
      // Conflicts: the merge stays in progress in the worktree, and the seat finishes it.
      createCheck(this.db, { taskId: task.id, runId: task.runId, round: Math.max(1, task.round), checker: "chair", source: "check", pass: false, feedback: conflictFeedback(taken.from, taken.files, taken) });
      this.db.prepare(`UPDATE tasks SET round = ?, updated_at = ${NOW} WHERE id = ?`).run(round, task.id);
      this.note(
        task,
        `GitHub says ${what}. Roundtable merged origin/${taken.from} into the branch; these files conflict: ${fileList(taken.files)}. Sending it back to ${seatLabel(seat)} to resolve them (try ${tries + 1} of ${MAX_CONFLICT_FIXES}). Once it's all settled, it's checked and pushed as usual.`,
      );
      this.conflictSaid.delete(task.id);
      sendBack = true;
    });
    if (!sendBack) return;
    try {
      this.starter.start(task.id, undefined, { resume: true, round });
    } catch (err) {
      this.note(task, err instanceof LimitWait ? err.message : `Couldn't start the fix: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.tasksChanged(table.id);
  }

  /**
   * File waiting: the seat finished with a `## Waiting on files` block, naming files
   * another unmerged task is changing. Instead of a check, the task goes back to To do
   * (not queued), waiting for those tasks; its work stays on its branch. When their work
   * was merged while the seat was busy, it goes on with it at once. Returns true when no
   * check follows. Files nobody else is changing are ignored, and so is a task that would
   * wait on one that waits on it, also through others.
   */
  private async waitForFiles(task: TaskInfo, table: TableInfo, runId: number, signal: AbortSignal): Promise<boolean> {
    // Claude Code can answer more than once in a run (after work in the background).
    const text = listRunEvents(this.db, runId, 0, -1).flatMap((e) => (e.kind === "result" && e.ok ? [e.text] : [])).join("\n\n");
    const wt = taskWorktree(this.db, task.id).path;
    const waits = extractWaitingOnFiles(text, [wt ?? "", table.path]);
    if (waits.length === 0) return false;
    const owners = await fileOwners(this.db, table, task.id, waits.map((w) => w.path));
    const all = [...new Set([...owners.values()].flat())];
    const blockers = all.filter((id) => !wouldCycle(this.db, task.id, [id]));
    const say = (t: string) => this.log(task.id, runId, { kind: "status", text: t });
    const mine = (w: FileWait) => (owners.get(w.path) ?? []).some((id) => blockers.includes(id));
    const landed = wt ? await this.changedOnBase(table, wt, runId) : [];
    const here = waits.filter((w) => !mine(w) && namesOneOf(w.path, landed));
    // Stop while git was looked at: nothing is set up that would start the task again.
    if (signal.aborted) return false;
    const names = (list: FileWait[]) => list.map((w) => w.path).join(", ");
    if (blockers.length === 0 && here.length > 0 && wt) return this.goOnWithFiles(task, table, runId, waits, here, wt, signal);
    if (blockers.length === 0) {
      const why = all.length > 0 ? `${all.map((id) => `task ${id}`).join(" and ")} waits for this one, so waiting would never end` : `no other unmerged task is changing ${waits.length === 1 ? "it" : "them"}`;
      say(`The seat set aside ${names(waits)}, but ${why}. Checking as usual; send feedback if it should finish them.`);
      return false;
    }
    const kept = waits.filter((w) => mine(w) || here.includes(w));
    const round = Math.max(1, task.round) + 1;
    this.db.transaction(() => {
      const add = this.db.prepare("INSERT OR IGNORE INTO task_deps (task_id, depends_on) VALUES (?, ?)");
      for (const id of blockers) add.run(task.id, id);
      untellRun(this.db, runId);
      createCheck(this.db, { taskId: task.id, runId, round: Math.max(1, task.round), checker: "chair", source: "check", pass: false, feedback: waitFeedback({ owners: blockers, baseBranch: table.baseBranch, waits: kept, now: "waiting" }) });
      this.db.prepare(`UPDATE tasks SET state = 'todo', queued = 0, round = ?, updated_at = ${NOW} WHERE id = ? AND state = 'checking'`).run(round, task.id);
    })();
    say(
      `Waiting for ${blockers.map((id) => `task ${id}`).join(" and ")} to be merged before changing ${names(kept)}. The rest of this task's work is saved on its branch; it picks up again by itself once that is merged.`,
    );
    // Nothing starts a failed task again by itself, so waiting for one needs you.
    const failed = blockers.filter((id) => getTask(this.db, id)?.state === "failed").map((id) => `task ${id}`);
    if (failed.length > 0) {
      const text = `It waits for ${failed.join(" and ")}, which stopped halfway in the same files. Start ${failed.length === 1 ? "that one" : "those"} again, or this task never goes on.`;
      say(text);
      this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
    }
    this.tasksChanged(table.id);
    return true;
  }

  /** Files that changed on the base branch since this run started from its commit. */
  private async changedOnBase(table: TableInfo, worktree: string, runId: number): Promise<string[]> {
    const from = runBaseSha(this.db, runId);
    if (!from) return [];
    await this.runs.withTableLock(table.id, () => fetchBase(worktree, table.baseBranch));
    return filesOnBase(worktree, from, await baseRef(worktree, table.baseBranch));
  }

  /** The work a seat waited for was merged while it was busy: bring it in and start the next round. */
  private async goOnWithFiles(task: TaskInfo, table: TableInfo, runId: number, waits: FileWait[], here: FileWait[], worktree: string, signal: AbortSignal): Promise<boolean> {
    const round = Math.max(1, task.round);
    const { base, mergedHead } = await this.baseFor(task, table);
    const merge = await this.runs.withTableLock(table.id, () => mergeBaseIntoBranch(worktree, base, mergedHead));
    if (merge.outcome === "failed" || signal.aborted) {
      if (merge.outcome === "conflicts" && !merge.resumed) await abortMerge(worktree);
      if (!signal.aborted) this.note(task, `The seat set aside ${waits.map((w) => w.path).join(", ")}, and the work it waited for is on ${base} now, but that couldn't be merged in: ${merge.message}. Checking as usual; send feedback if it should finish them.`);
      return false;
    }
    const missing = waits.filter((w) => !here.includes(w)).map((w) => w.path);
    const note = waitFeedback({ owners: [], baseBranch: base, waits, now: missing.length > 0 ? { missing } : "here" });
    untellRun(this.db, runId);
    createCheck(this.db, { taskId: task.id, runId, round, checker: "chair", source: "check", pass: false, feedback: merge.outcome === "conflicts" ? `${note}\n\n${conflictFeedback(merge.from ?? base, merge.files, merge)}` : note });
    this.note(task, `The seat set aside ${waits.map((w) => w.path).join(", ")}, and the work it waited for was merged meanwhile. Merged ${base} into the branch; round ${round + 1} finishes ${waits.length === 1 ? "it" : "them"}.`);
    try {
      this.runs.start(task.id, undefined, { resume: true, round: round + 1, keep: true });
    } catch (err) {
      moveTaskIf(this.db, task.id, "checking", "needs_you");
      this.log(task.id, runId, { kind: "error", text: `Couldn't start round ${round + 1}: ${err instanceof Error ? err.message : String(err)}` });
    }
    return true;
  }

  /** Waiting tasks whose blockers are all Done: merge the base into their branch and queue them. Never throws: the next look tries again. */
  private async releaseWaiting(table: TableInfo): Promise<void> {
    try {
      await this.releaseNow(table);
    } catch (err) {
      console.error(`Couldn't look at the waiting tasks of ${table.name}:`, err instanceof Error ? err.message : err);
    }
  }

  private async releaseNow(table: TableInfo): Promise<void> {
    for (const { id } of listTasks(this.db, table.id)) {
      const tasks = listTasks(this.db, table.id);
      const state = new Map(tasks.map((t) => [t.id, t.state]));
      const t = tasks.find((x) => x.id === id);
      if (!t || t.state !== "todo" || t.queued || this.isBusy(t.id)) continue;
      if (!t.dependsOn.every((d) => state.get(d) === "done" || !state.has(d))) continue;
      const latest = this.db.prepare("SELECT id, run_id, feedback FROM checks WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(t.id) as { id: number; run_id: number | null; feedback: string | null } | undefined;
      if (!latest?.feedback?.startsWith(WAIT_FEEDBACK)) continue;
      // Its blockers were deleted or taken off: only a task that still waits goes on by itself.
      if (t.dependsOn.length === 0 && !latest.feedback.split("\n")[0]?.includes(NOT_HERE_YET)) continue;
      const { path: wt, branch } = taskWorktree(this.db, t.id);
      // Busy while its files change, so it isn't started in the middle of the merge.
      await this.hold(t, async (signal) => {
        if (wt && branch) {
          await this.folderBack(tableFor(this.db, t) ?? table, t);
          const before = (latest.run_id === null ? null : runBaseSha(this.db, latest.run_id)) ?? (await headSha(wt));
          const { base, mergedHead } = await this.baseFor(t, tableFor(this.db, t) ?? table);
          const merge = await this.runs.withTableLock(table.id, () => mergeBaseIntoBranch(wt, base, mergedHead));
          if (merge.outcome === "failed" && merge.offline) {
            // Without that work the seat would only build on the old files.
            if (this.waitSaid.first(t.id, merge.message)) this.note(t, `What it waited for is done, but Roundtable couldn't get it from GitHub: ${merge.message}. It tries again by itself. Press Start to go on without it.`);
            return;
          }
          this.waitSaid.delete(t.id);
          const { owners, waits } = readWaitFeedback(latest.feedback ?? "");
          const gone = owners.filter((d) => state.get(d) !== "done");
          const allGone = owners.length > 0 && gone.length === owners.length;
          const landed = before && merge.outcome !== "failed" ? await filesOnBase(wt, before, await baseRef(wt, base)) : [];
          const missing = waits.filter((w) => !namesOneOf(w.path, landed)).map((w) => w.path);
          const now = merge.outcome === "failed" ? { problem: merge.message } : missing.length === 0 ? "here" : { missing };
          const note = waitFeedback({ owners, baseBranch: base, waits, now, gone });
          this.db.prepare("UPDATE checks SET feedback = ? WHERE id = ?").run(merge.outcome === "conflicts" ? `${note}\n\n${conflictFeedback(merge.from ?? base, merge.files, merge)}` : note, latest.id);
          const none = missing.length > 0 && missing.length === waits.length;
          this.note(
            t,
            allGone
              ? `There is nothing left to wait for. ${merge.outcome === "failed" ? `Couldn't merge ${base} into the branch (${merge.message}); starting anyway.` : `Merged ${base} into the branch; picking the task up again.`}`
              : merge.outcome === "failed"
                ? `What it waited for is done. Couldn't merge ${base} into the branch (${merge.message}); starting anyway, and the seat is told that the work may be missing.`
                : none
                  ? `What it waited for is done, but ${base} has no new change in ${missing.join(", ")}. Picking the task up again with the files as they are.`
                  : `What it waited for is merged. Merged ${base} into the branch; picking the task up again.`,
          );
        }
        if (!signal.aborted) this.db.prepare(`UPDATE tasks SET queued = 1, updated_at = ${NOW} WHERE id = ? AND state = 'todo'`).run(t.id);
      });
    }
  }

  /** After a conflict fix, with auto-merge off: say once that GitHub now says it merges cleanly. */
  private cleanAfterFix(task: TaskInfo): void {
    const fixed = this.db.prepare("SELECT 1 FROM checks WHERE task_id = ? AND feedback LIKE ? LIMIT 1").get(task.id, `${CONFLICT_FEEDBACK}%`);
    if (!fixed) return;
    const text = "No conflicts now: GitHub says the pull request merges cleanly. Merge it on GitHub (or turn on Auto-merge for this table).";
    if (this.conflictSaid.first(task.id, text)) this.note(task, text);
  }

  // ---- internals ----

  private guard(taskId: number): TaskInfo {
    const task = getTask(this.db, taskId);
    if (!task) throw new RunError("No such task", 404);
    if (this.active.has(taskId) || task.running) throw new RunError("This task is busy right now. Wait for it to finish.", 409);
    return task;
  }

  private begin(taskId: number, runId: number): void {
    setCheckLater(this.db, taskId, null);
    const abort = new AbortController();
    const done = this.check(taskId, runId, abort.signal)
      .catch((err: unknown) => {
        const text = savingProblem(err) ?? `The check broke: ${err instanceof Error ? err.message : String(err)}`;
        this.log(taskId, runId, { kind: "error", text });
        this.saver.save(() => {
          if (moveTaskIf(this.db, taskId, "checking", "needs_you")) this.notChecked(taskId, runId, text);
        });
      })
      .finally(async () => {
        await this.saver.idle();
        this.active.delete(taskId);
        const task = getTask(this.db, taskId);
        if (task) this.tasksChanged(task.tableId);
      });
    this.active.set(taskId, { done, abort, kind: "check" });
  }

  /** Says on the run's check why it has no verdict: the card then offers Check again. */
  private notChecked(taskId: number, runId: number, why: string): void {
    const latest = listChecks(this.db, taskId)[0];
    const id = latest?.runId === runId && latest.source === "check" ? latest.id : createCheck(this.db, { taskId, runId, round: Math.max(1, getTask(this.db, taskId)?.round ?? 1), checker: "chair" }).id;
    if (id !== latest?.id || (latest.pass === null && !latest.error)) setVerdict(this.db, id, { pass: null, error: why });
  }

  private async check(taskId: number, runId: number, signal: AbortSignal): Promise<void> {
    // Called from the end of the run itself: let it finish first, so a next round can start.
    await this.runs.whenDone(taskId);
    await this.notesBack;
    const task = getTask(this.db, taskId);
    const run = getRun(this.db, runId);
    let table = task ? tableFor(this.db, task) : null;
    if (!task || !run || !table) return;
    const say = (text: string) => this.log(taskId, runId, { kind: "status", text });
    const stopped = () => {
      if (!signal.aborted) return false;
      moveTaskIf(this.db, taskId, "checking", "failed");
      say("Stopped the check. Start the task again when you're ready.");
      return true;
    };

    const before = listChecks(this.db, taskId)[0];
    if (before?.runId === runId && before.source === "check" && before.pass === true) {
      // Cut off after the check had passed: only what comes after it is left.
      say("This work passed its check already.");
      await this.publish(task, table, runId, before, "checking");
      return;
    }
    // The Chair can be back long after the round, and by then somebody may have deleted the folder.
    const gone = await this.folderBack(table, task);
    if (gone) {
      this.notChecked(taskId, runId, gone);
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `The check can't run. ${gone}` });
      return;
    }
    if (stopped() || (await this.waitForFiles(task, table, runId, signal)) || stopped()) return;

    const round = run.round;
    const worktree = run.worktreePath ?? taskWorktree(this.db, taskId).path;
    say(`Checking ${roundOf(round, table.maxRounds)}.`);
    const commitSha = worktree ? await headSha(worktree) : null;

    // A folder with its own .git isn't in the branch: checking it would test files the pull request doesn't have.
    const nested = worktree ? ((await nestedRepos(worktree)) ?? []).filter((n) => n.kind === "repo").map((n) => n.path) : [];
    if (nested.length > 0) {
      const names = fileList(nested);
      say(`${names} ${nested.length === 1 ? "has its" : "have their"} own .git inside, so none of ${nested.length === 1 ? "its" : "their"} files are in the branch. The check can't start like this.`);
      createCheck(this.db, { taskId, runId, round, checker: "chair", pass: false, feedback: nestedFeedback(nested) });
      if (!isAutomaticSeat(run.seat) || failedRounds(this.db, taskId) >= table.maxRounds) {
        moveTaskIf(this.db, taskId, "checking", "needs_you");
        say(`It waits in Needs you. Send feedback to have the .git inside ${names} removed.`);
        return;
      }
      say(`Sending it back to ${seatLabel(run.seat)} for round ${round + 1}.`);
      this.nextRound(taskId, runId, { resume: true, round: round + 1 });
      return;
    }

    // 1. The project's own check command (no AI usage).
    let command: CommandOutcome | null = null;
    if (table.checkCommand && worktree) {
      command = await this.runner.run({ table, worktree, signal, say, tryBase: firstTry(this.db, taskId) });
      if (command.kind === "blocked" && !signal.aborted) {
        // Nothing here says the work is wrong, so it costs no round and no Chair call.
        const why = clip(redactSecrets(command.why), 3000);
        const left = worktree ? await folderLeft(worktree) : null;
        if (stopped()) return;
        setFolderLeft(this.db, taskId, left);
        createCheck(this.db, { taskId, runId, round, checker: "me", command: command.line, commandPassed: false, commandOutput: command.output || null, error: why, commitSha });
        moveTaskIf(this.db, taskId, "checking", "needs_you");
        this.log(taskId, runId, { kind: "error", text: why });
        return;
      }
      if (command.kind !== "ran" || stopped()) return void stopped();
    } else if (!table.checkCommand) {
      say("No check command is set for this table, so no tests run and only the Checker looks at it. Set one in Table settings.");
    }

    let checker = task.checker ?? table.checker;
    if (checker === "chair" && !(CHAIR_SEAT_IDS as readonly string[]).includes(table.chairSeat)) {
      say(`The ${SEAT_INFO[table.chairSeat].name} can't check work yet, so you are the Checker for this one.`);
      checker = "me";
    }
    const left = worktree ? await folderLeft(worktree) : null;
    if (stopped()) return;
    setFolderLeft(this.db, taskId, left);
    const check = createCheck(this.db, {
      taskId,
      runId,
      round,
      checker,
      command: command?.line ?? null,
      commandPassed: command ? command.passed : null,
      commandOutput: command?.output ?? null,
      commitSha,
    });

    // 2a. Checker = Me: the task waits for Approve or feedback.
    if (checker === "me") {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say("Waiting for you: Approve opens the pull request, or send feedback for another round.");
      return;
    }

    // 2b. Checker = the Chair.
    const chair = SEAT_INFO[table.chairSeat].name;
    /** The Chair's seat is out of usage: the work waits for it, and you can decide without it. */
    const waitForChair = (reason: string) => {
      const why = `${reason} Roundtable checks this by itself once it's back.`;
      setVerdict(this.db, check.id, { pass: null, error: why });
      setCheckLater(this.db, taskId, runId);
      this.log(taskId, runId, { kind: "error", text: `${why} Or look it over yourself: Approve, or send feedback.` });
      moveTaskIf(this.db, taskId, "checking", "needs_you");
    };
    const out = this.limits?.out(table.chairSeat);
    if (out) return waitForChair(`The Chair (${chair}) is out of usage until ${whenText(out.until)}.`);
    say(`The Chair is checking the work (${table.checkModel}).`);
    const diff = worktree ? await branchDiff(worktree, table.baseBranch) : { stat: "", patch: "", truncated: false, cut: [] };
    if (stopped()) return;
    if (!diff) {
      const error = "Git couldn't say what the branch changes, so the Chair had nothing to check.";
      setVerdict(this.db, check.id, { pass: null, error });
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `${error} Look it over yourself: Approve, or send feedback.` });
      return;
    }
    setUnseen(this.db, check.id, diff.cut);
    if (diff.cut.length > 0) say(`The changes are too long for one check, so the Chair doesn't see all of ${fileList(diff.cut)}.${unseenCode(diff.cut).length > 0 ? " Look at those yourself before you merge." : ""}`);
    const verdict = await this.askChair(table, { table, task, round, seat: run.seat, summary: run.summary, command, diff, leftOut: worktree ? leftOutFiles(worktree) : [], notes: latestNotes(this.db, table.id, 0), ...notesForChair(noteRows(this.db, taskId), check.id) }, signal);
    if (stopped()) return;
    const limit = verdict.ok ? null : (this.limits?.markOut(table.chairSeat, verdict.error) ?? null);
    if (limit) return waitForChair(`The Chair couldn't check it: ${limit}`);
    if (!verdict.ok) {
      const error = clip(redactSecrets(verdict.error), 1500);
      setVerdict(this.db, check.id, { pass: null, error });
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `The Chair couldn't check it: ${error} Look it over yourself: Approve, check it again, or send feedback.` });
      return;
    }
    // The settings may have changed while the command and the Chair were at work.
    table = tableFor(this.db, task) ?? table;
    const v = verdict.value;
    const problems = [...v.problems];
    let pass = v.pass;
    // The Chair was asked about this already (askChair) and stands by it.
    const nothingToChange = contradicts(v, command);
    if (v.minor.length > 0) say(`The Chair's small notes (not a reason to fail): ${v.minor.map((m) => `- ${m}`).join(" ")}`);
    if (pass && command && !command.passed) {
      pass = false;
      problems.push(`The check command \`${command.line}\` failed.`);
    }
    setVerdict(this.db, check.id, { pass, problems, feedback: v.feedback_for_seat || null });
    recordOutcome(this.db, runId, pass ? "pass" : "fail_check", { commandPassed: command ? command.passed : null, problems: problems.length });

    // 3. Pass: push and open the PR.
    if (pass) {
      say("The Chair says it passes.");
      await this.publish(task, table, runId, getCheck(this.db, check.id), "checking");
      return;
    }

    // 4. Fail: back to the same seat, resuming its session, unless the rounds are used up.
    const list = problems.length > 0 ? ` ${problems.map((p) => `- ${p}`).join(" ")}` : "";
    say(`The check failed in round ${round}.${list}`);
    if (nothingToChange) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say("The Chair said twice that nothing needs to change, so another round wouldn't fix it. It waits for you: Approve, or send feedback.");
      return;
    }
    const refused = refusedFiles(this.db, run, [...problems, v.feedback_for_seat].join("\n"));
    if (refused.length > 0) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`${seatLabel(run.seat)} protects ${fileList(refused)} and doesn't change ${refused.length === 1 ? "it" : "them"} without asking, which it can't do here, so another round wouldn't fix this. Give the task to another AI, or approve it and make that change yourself.`);
      return;
    }
    if (!isAutomaticSeat(run.seat)) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`${seatLabel(run.seat)} can't be sent feedback by itself. Send feedback below to start another round with it, or Approve anyway.`);
      return;
    }
    // Rounds that waited for a file or fixed a conflict don't count against the table's limit.
    const failed = failedRounds(this.db, taskId);
    if (failed >= table.maxRounds) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      const which = failed === round ? `That was ${roundOf(round, table.maxRounds)}` : `The work failed its check ${failed === 1 ? "once" : `${failed} times`}, and this table allows ${table.maxRounds}`;
      say(`${which}, so it stops here and waits for you, with the Chair's notes.`);
      return;
    }
    say(`Sending the feedback back to ${seatLabel(run.seat)} for round ${round + 1}.`);
    // escalate: the parts Roundtable picks go one step up (more effort, then a stronger model).
    this.nextRound(taskId, runId, { resume: true, round: round + 1, escalate: true });
  }

  /** Sends a checked task back for another round. Its seat may be out of usage: then it waits, or another seat takes it over. */
  private nextRound(taskId: number, runId: number, opts: StartOptions & { round: number }): void {
    try {
      if (this.starter) this.starter.nextRound(taskId, opts);
      else this.runs.start(taskId, undefined, opts);
    } catch (err) {
      if (err instanceof LimitWait) return this.log(taskId, runId, { kind: "status", text: err.message });
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `Couldn't start round ${opts.round}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** Asks the Chair for a verdict; an answer that doesn't fit gets one more try (like planning). */
  private async askChair(table: TableInfo, req: CheckRequest, signal: AbortSignal): Promise<Checked<CheckVerdict>> {
    const ask = (input: string) =>
      this.call({
        input,
        seat: table.chairSeat === "codex" ? "codex" : "claude",
        model: table.checkModel,
        // Hard tasks get a closer look when the table leaves the check effort to Roundtable.
        effort: checkEffortFor(req.task.difficulty, table.checkEffort),
        cwd: path.join(this.opts.dataDir, "chair", String(table.id)),
        timeoutMs: this.opts.timeoutMs ?? 180_000,
        signal,
      });
    const first = await ask(checkPrompt(req));
    if (!first.ok) return first;
    const read = readCheckAnswer(first.text);
    if (read.ok && passWithProblems(read.value, req.command)) {
      const second = await ask(checkPrompt(req, { answer: first.text, problem: "pass is true, but problems isn't empty. If something in problems means that a \"done when\" item isn't met or something is broken, fail the work and say what the seat must change. If it is only a small thing, put it in minor and pass with an empty problems list." }));
      if (!second.ok) return second;
      const settled = readCheckAnswer(second.text);
      if (settled.ok && !passWithProblems(settled.value, req.command)) return settled;
      const { problems } = settled.ok ? settled.value : read.value;
      return { ok: false, error: `The Chair said twice that it passes, and also listed what is wrong with it: ${problems.map((p) => `- ${p}`).join(" ")}` };
    }
    if (read.ok && !contradicts(read.value, req.command)) return read;
    if (read.ok) {
      // A fail with nothing to fix. Only the Chair can say which half it meant.
      const second = await ask(checkPrompt(req, { answer: first.text, problem: "pass is false, but feedback_for_seat says that nothing needs to change. If the work meets the \"done when\" list, pass it. If it doesn't, say exactly what the seat must change." }));
      const settled = second.ok ? readCheckAnswer(second.text) : null;
      return settled?.ok ? settled : read;
    }
    const retry: Retry = { answer: first.text, problem: read.error };
    const second = await ask(checkPrompt(req, retry));
    if (!second.ok) return second;
    const again = readCheckAnswer(second.text);
    return again.ok ? again : { ok: false, error: `The Chair's answer didn't fit the check format, twice. Last problem: ${again.error}` };
  }

  /**
   * Pushes the branch and opens the PR, then moves the task to Review. A failed push leaves
   * it in Needs you: then the answer says why, for the card of who pressed Approve.
   */
  private async publish(task: TaskInfo, table: TableInfo, runId: number | null, check: CheckInfo | null, from: "checking" | "needs_you", pushAnyway?: string): Promise<string | null> {
    const say = (text: string) => (runId ? this.log(task.id, runId, { kind: "status", text }) : undefined);
    const wt = taskWorktree(this.db, task.id);
    const busy = this.active.get(task.id);
    /** Stop after the pass: the work is fine, so it waits for your word instead of for a new run. */
    const stopped = () => {
      if (!busy?.abort.signal.aborted) return false;
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      say("Stopped, so nothing more goes to GitHub. The work waits in Needs you: Approve sends it, feedback starts another round.");
      return true;
    };
    if (stopped()) return null;
    if (!wt.path || !wt.branch) {
      setTaskResult(this.db, task.id, "nothing");
      moveTaskIf(this.db, task.id, from, "review");
      say("This task has no branch to push. It waits in Review: move it to Done when you've used the result.");
      return null;
    }
    if (await refreshGithubRepo(this.db, table)) {
      table = tableFor(this.db, task) ?? table;
      this.bus.publish({ type: "table", tableId: table.id });
    }
    const gone = await this.folderBack(table, task);
    if (gone) {
      moveTaskIf(this.db, task.id, "checking", "needs_you");
      say(`Nothing was pushed. ${gone}`);
      return `Nothing was pushed. ${gone}`;
    }
    if (!task.prUrl && (await wasPushed(wt.path, wt.branch))) task = await this.withLostPr(task, table, wt.branch);
    const merged = await this.mergedPr(task, table);
    if (stopped()) return null;
    const after = merged ? await this.goOnAfterMerge(table, { ...task, state: from }, check, wt.path, merged, from) : true;
    if (after !== true) return after;
    if (stopped()) return null;
    const result = await publishBranch({
      worktree: wt.path,
      branch: wt.branch,
      baseBranch: table.baseBranch,
      githubRepo: table.githubRepo,
      title: prTitle(task),
      body: this.prText(task, table, check, runId),
      gh: this.gh,
      pushAnyway: pushAnyway ?? null,
      pr: getTask(this.db, task.id)?.prUrl ?? null,
      opened: (url) => setPr(this.db, task.id, url, "open"),
      ...(busy ? { signal: busy.abort.signal, tooLate: () => void (busy.tooLate = true) } : {}),
    });
    // Why it failed and what to do about it are one line: the phone shows only the last one.
    const why = result.outcome === "failed" ? result.messages.at(-1) : undefined;
    for (const m of why === undefined ? result.messages : result.messages.slice(0, -1)) say(m);
    if (result.outcome === "stopped") {
      stopped();
      return null;
    }
    // The look before a push can join commits into one. With the same files, it is still what was checked.
    const pushed = check?.pass === true && check.commitSha ? await headSha(wt.path) : null;
    if (check?.commitSha && pushed && pushed !== check.commitSha && (await sameFiles(wt.path, check.commitSha, pushed))) setCheckedCommit(this.db, check.id, pushed);
    if (result.prUrl) setPr(this.db, task.id, result.prUrl, "open");
    else if (result.outcome === "pushed" || result.outcome === "local") {
      // Nothing says that the pull request from before holds this work, and once it is merged
      // the task would count as merged. If it is still open, a later look finds it again.
      this.dropPr(task.id);
      const sha = result.refused ? await headSha(wt.path) : null;
      if (sha) this.prRefused.set(task.id, sha);
    }
    if (result.outcome === "failed") {
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      say(`${why ? `${why} ` : ""}${result.feedbackFirst ? "It waits in Needs you for your feedback." : "It waits in Needs you. Fix that, then press Approve to push again."}`);
      return result.messages.join("\n");
    }
    setPushHold(this.db, task.id, result.hold ?? null);
    if (result.outcome === "held") {
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      if (result.hold) say(heldText(result.hold));
      return null;
    }
    setTaskResult(this.db, task.id, result.outcome);
    moveTaskIf(this.db, task.id, from, "review");
    if (result.outcome === "pr") {
      say(
        table.autoMerge
          ? "It waits in Review. Auto-merge is on: once GitHub's checks pass and it merges cleanly, Roundtable merges it."
          : "It waits in Review. Merge the pull request on GitHub; Roundtable moves the task to Done once it's merged.",
      );
    }
    else if (result.outcome === "nothing") say("It waits in Review. Move it to Done when you've used the result.");
    else say("It waits in Review. Move it to Done once you've merged the branch.");
    return null;
  }

  /**
   * The task's pull request was merged on GitHub while this round went on. With nothing
   * newer on the branch the task is Done. Otherwise the latest base is merged in, so that a
   * new pull request holds only the newer work. True = go on and push that. A text says why
   * it now waits for you; null = nothing more to do or say.
   */
  private async goOnAfterMerge(table: TableInfo, task: TaskInfo, check: CheckInfo | null, worktree: string, pr: PrDetails, from: "checking" | "needs_you"): Promise<true | string | null> {
    const own = pr.headSha ? await commitsNotIn(worktree, "HEAD", pr.headSha, pr.baseRef ?? table.baseBranch) : null;
    const elsewhere = await this.goesElsewhere(task, pr);
    if (own === 0 && elsewhere) {
      this.showPrState(task, "merged", elsewhere);
      setTaskResult(this.db, task.id, "pr");
      this.note(task, `This round added nothing. ${elsewhereText(table, task, elsewhere)}`);
      moveTaskIf(this.db, task.id, from, "review");
      return null;
    }
    if (own === 0) {
      this.note(task, `Pull request ${prName(task)} was merged on GitHub meanwhile, and this round added nothing to it.`);
      await this.markMerged(table, task, pr.headSha);
      return null;
    }
    this.note(task, `Pull request ${prName(task)} was merged on GitHub meanwhile. The newer work goes into a new pull request, on top of the latest ${table.baseBranch}.`);
    const signal = this.active.get(task.id)?.abort.signal ?? new AbortController().signal;
    // Your Approve stands for the work as it is; without it, the two together have to pass the check command.
    const taken = await this.tryWithBase(table, task, check, worktree, signal, { from, mergedHead: mergedInto(pr, table.baseBranch), runCommand: from === "checking" });
    if (taken.outcome === "ready") {
      if (check?.pass === true && taken.changed) setCheckedCommit(this.db, check.id, taken.tested || !table.checkCommand ? taken.sha : null);
      this.note(task, taken.text);
      // The old link would say "merged" about work that isn't.
      this.dropPr(task.id);
      return true;
    }
    if (taken.outcome === "stopped") {
      if (signal.aborted && moveTaskIf(this.db, task.id, "checking", "failed")) this.note(task, "Stopped the check. Start the task again when you're ready.");
      return null;
    }
    if (taken.outcome === "conflicts") await abortMerge(worktree);
    const why =
      taken.outcome === "conflicts"
        ? `The newer work conflicts with ${taken.from} in ${taken.files.join(", ")}. It waits for you: send feedback, and the seat gets these files to sort out.`
        : taken.text;
    this.note(task, why);
    moveTaskIf(this.db, task.id, "checking", "needs_you");
    return why;
  }

  private prText(task: TaskInfo, table: TableInfo, check: CheckInfo | null, runId: number | null): string {
    const note = runId ? (getRun(this.db, runId)?.note ?? null) : null;
    const failed = listChecks(this.db, task.id).find((c) => c.runId === runId && c.checker === "chair" && c.pass !== null && noteKind(c) === "chair");
    const body = prBody(task, check, note, table.maxRounds, { checkCommand: table.checkCommand, found: failed?.pass === false ? failed.problems : [] });
    return withoutOwnFolders(body, [taskWorktree(this.db, task.id).path, table.path]);
  }

  /** Forgets the task's pull request, and what was said about it. */
  private dropPr(taskId: number): void {
    setPr(this.db, taskId, null, null);
    for (const said of [this.autoMergeSaid, this.conflictSaid, this.mergedSaid, this.closedSaid, this.gaveUpSaid]) said.delete(taskId);
  }

  /**
   * Makes the task's folder again from its branch when somebody deleted it: the branch holds
   * all the committed work. Returns what is wrong when that can't be done, else null.
   */
  private async folderBack(table: TableInfo, task: TaskInfo): Promise<string | null> {
    const existing = taskWorktree(this.db, task.id);
    const { path: folder, branch } = existing;
    if (!folder || !branch || existsSync(folder)) return null;
    const there = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], { cwd: table.path });
    if (there.code !== 0) return `The task's folder is gone, and so is its branch ${branch} in your project.`;
    try {
      await this.runs.withTableLock(table.id, () => prepareWorktree({ repoPath: table.path, baseBranch: table.baseBranch, dataDir: this.opts.dataDir, tableId: table.id, taskId: task.id, title: task.title, existing }));
    } catch (err) {
      return `The task's folder is gone, and Roundtable couldn't make it again from ${branch}: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.note(task, `The task's folder was gone. Roundtable made it again from ${branch}.`);
    return null;
  }

  /** A line in the task's latest run log. */
  private note(task: TaskInfo, text: string): void {
    if (task.runId) this.log(task.id, task.runId, { kind: "status", text });
  }

  /** Does the task's latest run log say this already, maybe from before a restart? */
  private inLog(task: TaskInfo, text: string): boolean {
    return this.db.prepare("SELECT 1 FROM run_events WHERE run_id = ? AND kind = 'status' AND json_extract(data, '$.text') = ? LIMIT 1").get(task.runId, text) !== undefined;
  }

  private log(taskId: number, runId: number, event: RunEventData): void {
    this.saver.save(() => {
      addRunEvent(this.db, runId, event);
      const task = getTask(this.db, taskId);
      if (task) this.bus.publish({ type: "run", tableId: task.tableId, taskId, runId });
    });
  }

  private tasksChanged(tableId: number): void {
    this.bus.publish({ type: "tasks", tableId });
  }
}

