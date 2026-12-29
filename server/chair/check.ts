// The check loop (A8): after a run finishes, run the table's check command, let
// the Checker (the Chair, or the user) judge it, then either push the branch and
// open the pull request (pass) or send the feedback back to the same seat,
// resuming its session (fail), up to the table's max rounds. It also watches
// open pull requests and moves merged ones to Done. A PR that conflicts with the
// base branch is fixed by itself (see fixConflict). Roundtable merges only with
// the table's auto-merge opt-in, after a final recheck (see autoMerge).
import path from "node:path";
import type { Database } from "better-sqlite3";
import { SEAT_INFO, isAutomaticSeat, seatLabel, type CheckInfo, type PushHold, type RunEventData, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { createCheck, getCheck, listChecks, setVerdict } from "../db/checks.js";
import { addRunEvent, getRun, moveTaskIf, setPushHold, taskWorktree, uncommittedRun } from "../db/runs.js";
import { getTable, listTables } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { holdFeedback } from "../git/before-push.js";
import { baseRef, branchDiff, ciState, mergeBaseIntoBranch, mergePr, parsePrUrl, prDetails, publishBranch, realGh, removeWorktree, type GhRunner, type PrDetails } from "../git/github.js";
import { fileList, keepLeftOut, leftOutFiles } from "../git/left-out.js";
import { nestedFeedback, nestedRepos } from "../git/nested.js";
import { mergeOwnBranch, wasPushed } from "../git/remote-branch.js";
import { RunError, type RunManager } from "../runs/manager.js";
import type { Starter } from "../runs/starter.js";
import { clip } from "../seats/claude-stream.js";
import { findClaude } from "../seats/claude.js";
import { findCodex } from "../seats/codex.js";
import { redactSecrets } from "../secrets.js";
import { installIfNeeded, runShell } from "./check-command.js";
import { fileOwners } from "../runs/context.js";
import { CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, conflictFeedback, conflictTries } from "../runs/conflicts.js";
import { extractWaitingOnFiles, roundOf, type FileWait } from "../runs/task-files.js";
import { checkPrompt, type CheckRequest, type Retry } from "./prompts.js";
import { seatChairCall, type ChairCall } from "./runner.js";
import { CHAIR_SEAT_IDS } from "../../shared/models.js";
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
  /** How often open pull requests are looked at (ms). Default 30 seconds. */
  pollMs?: number;
};

/**
 * How often Roundtable asks GitHub about PRs in Review. Roundtable runs on your own
 * computer, so GitHub can't call it (a webhook needs a public address); it asks
 * instead, and also whenever the page gets focus. Each look is one or two
 * `gh api` calls per PR in Review, far under GitHub's 5,000 an hour.
 */
export const POLL_MS = 30_000;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Words a Chair uses when its own feedback says the files are fine as they are. */
export const NO_CHANGES_NEEDED = /\bno (?:file |code |further |more )?changes? (?:is |are )?(?:needed|required|necessary)\b|\bnothing (?:needs|has) to (?:change|be changed)\b/i;

// The conflict feedback lives in runs/conflicts.ts (the run manager reads it too); re-exported for the tests.
export { CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, conflictFeedback };

/** What to do about a stopped push. */
function heldText(hold: PushHold): string {
  return hold.items.some((i) => i.kind === "secret")
    ? "It waits in Needs you. Send feedback to have it taken out of the files; the push then goes through, without the earlier commits. If it isn't a real secret, choose Push it anyway."
    : "It waits in Needs you. Send feedback to have it fixed, or choose Push it anyway to send the branch without it.";
}

/** The start of the feedback a task waiting on another's files gets, so a waiting task can be found. */
export const WAIT_FEEDBACK = "You set some files aside because another task was changing them.";

/** What a waiting task is told when it picks up again. */
export function waitFeedback(owners: number[], baseBranch: string, waits: FileWait[]): string {
  const who = owners.map((id) => `task ${id}`).join(" and ");
  return [
    `${WAIT_FEEDBACK} ${who[0]?.toUpperCase() ?? ""}${who.slice(1)} ${owners.length === 1 ? "is" : "are"} merged now, and Roundtable merged ${baseBranch} into your branch, so that work is here. Finish what you set aside:`,
    ...waits.map((w) => `- ${w.path}: ${w.need}`),
    "",
    "Build on what is in those files now; keep the other task's changes.",
  ].join("\n");
}

/** The pull request's text (A12): task, done-when, check results, the seat's note, and the Roundtable line. */
export function prBody(task: TaskInfo, check: CheckInfo | null, note: string | null, maxRounds: number): string {
  const lines = ["## Task", "", task.details.trim() || task.title, "", "## Done when", ""];
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- [x] ${c}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("", `## Check (${roundOf(check?.round ?? task.round, maxRounds)})`, "");
  if (check?.command) lines.push(`- Check command \`${check.command}\`: ${check.commandPassed ? "passed" : "failed"}`);
  else lines.push("- No check command is set for this project.");
  if (check?.checker === "chair" && check.pass) lines.push("- The Chair checked the work against the list above: passed.");
  else lines.push("- Approved by you in Roundtable.");
  if (note?.trim()) lines.push("", "## For the team", "", note.trim());
  lines.push("", "---", "Made with [Roundtable](https://github.com/Samit952/Roundtable).");
  return redactSecrets(lines.join("\n"));
}

export class CheckLoop {
  private readonly call: ChairCall;
  private readonly gh: GhRunner;
  private readonly active = new Map<number, { done: Promise<void>; abort: AbortController }>();
  private readonly closedSeen = new Set<number>();
  /** The last auto-merge line logged per task, so each reason is said once. */
  private readonly autoMergeSaid = new Map<number, string>();
  /** The last conflict line logged per task, so each is said once. */
  private readonly conflictSaid = new Map<number, string>();
  private ticking: Promise<number> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private starter: Starter | null = null;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly runs: RunManager,
    private readonly opts: CheckLoopOptions,
  ) {
    this.call = opts.call ?? seatChairCall({ claude: findClaude, codex: findCodex });
    this.gh = opts.gh === undefined ? realGh() : opts.gh;
  }

  /** Hooks the loop up: finished runs come here. */
  attach(starter: Starter): void {
    this.starter = starter;
    this.runs.setAfterRun((taskId, runId) => this.begin(taskId, runId));
  }

  /** Is a check (or a push) going for this task? Such a task can't be started, moved or deleted. */
  isChecking(taskId: number): boolean {
    return this.active.has(taskId);
  }

  /** Resolves when the task's check has ended (tests). */
  async whenDone(taskId: number): Promise<void> {
    await this.active.get(taskId)?.done;
  }

  /** Stops a check that is going: kills the check command or the Chair's call. The task goes to Failed. */
  stop(taskId: number): boolean {
    const entry = this.active.get(taskId);
    if (!entry) return false;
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
    const table = getTable(this.db, task.tableId);
    if (!table) throw new RunError("No such table", 404);
    const runId = task.runId;
    const approved = async () => {
      // Work git refused before is committed first, or the pull request would lack it.
      await this.runs.commitHeldBack(taskId);
      const latest = listChecks(this.db, taskId)[0] ?? null;
      if (latest && latest.pass === null) setVerdict(this.db, latest.id, { checker: "me", pass: true, problems: [], feedback: null });
      // Your verdict on the run, for learning which seat and model work (run_outcomes).
      if (runId !== null) recordOutcome(this.db, runId, "user_approved");
      const check = latest ? getCheck(this.db, latest.id) : null;
      await this.publish(task, table, runId, check, "needs_you", pushAnyway);
    };
    const abort = new AbortController();
    const done = approved();
    this.active.set(taskId, { done, abort });
    try {
      await done;
    } finally {
      this.active.delete(taskId);
      this.tasksChanged(task.tableId);
    }
    const after = getTask(this.db, taskId);
    if (!after) throw new RunError("No such task", 404);
    return after;
  }

  /**
   * "Commit and check" for a task that waits because git refused the commit: once the
   * cause is fixed, the same work is committed and checked, with no new run.
   */
  async commitAndCheck(taskId: number): Promise<TaskInfo> {
    const task = this.guard(taskId);
    const held = uncommittedRun(this.db, taskId);
    if (task.state !== "needs_you" || !held) throw new RunError("This task has no work waiting to be committed.", 400);
    const done = this.runs.commitHeldBack(taskId);
    this.active.set(taskId, { done: done.catch(() => undefined), abort: new AbortController() });
    try {
      await done;
    } finally {
      this.active.delete(taskId);
      this.tasksChanged(task.tableId);
    }
    if (moveTaskIf(this.db, taskId, "needs_you", "checking")) this.begin(taskId, task.runId ?? held.id);
    this.tasksChanged(task.tableId);
    return getTask(this.db, taskId) ?? task;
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
    let task = this.guard(taskId);
    if (task.state !== "needs_you" && task.state !== "review") throw new RunError("Feedback goes to a task in Needs you or Review.", 400);
    if (!task.seat) throw new RunError("Pick a seat first", 400);
    if (!this.starter) throw new RunError("Runs aren't available here", 400);
    let full = task.pushHold ? `${words}\n\n${holdFeedback(task.pushHold)}` : words;
    const table = getTable(this.db, task.tableId);
    const wt = taskWorktree(this.db, taskId);
    if (table && task.prUrl && wt.path && isAutomaticSeat(task.seat)) {
      this.active.set(taskId, { done: Promise.resolve(), abort: new AbortController() });
      try {
        // Uncommitted work would block the merge. If git still refuses it, the run is told why.
        await this.runs.commitHeldBack(taskId).catch(() => undefined);
        const merge = await mergeBaseIntoBranch(wt.path, table.baseBranch);
        if (merge.outcome === "conflicts") {
          const from = merge.from ?? table.baseBranch;
          full = `${full}\n\n${conflictFeedback(from, merge.files)}`;
          this.note(task, `Merged origin/${from} into the branch first; these files conflict: ${merge.files.join(", ")}. They're listed in the feedback.`);
        } else if (merge.outcome === "merged") {
          this.note(task, `Merged origin/${table.baseBranch} into the branch first, with no conflicts.`);
        } else {
          this.note(task, `Couldn't merge ${table.baseBranch} into the branch first: ${merge.message}`);
        }
      } finally {
        this.active.delete(taskId);
      }
      task = getTask(this.db, taskId) ?? task;
    } else if (table && wt.path && wt.branch && isAutomaticSeat(task.seat) && (await wasPushed(wt.path, wt.branch))) {
      // Pushed without a pull request: what was added to the branch since still comes first.
      this.active.set(taskId, { done: Promise.resolve(), abort: new AbortController() });
      try {
        const own = await mergeOwnBranch(wt.path, wt.branch, await baseRef(wt.path, table.baseBranch));
        if (own.outcome === "conflicts") full = `${full}\n\n${conflictFeedback(wt.branch, own.files)}`;
        if (own.outcome !== "same") this.note(task, own.outcome === "failed" ? `Couldn't bring in what is on GitHub: ${own.message}` : own.message);
      } finally {
        this.active.delete(taskId);
      }
      task = getTask(this.db, taskId) ?? task;
    }
    const round = Math.max(1, task.round) + 1;
    createCheck(this.db, { taskId, runId: task.runId, round: Math.max(1, task.round), checker: "me", source: "user", pass: false, feedback: redactSecrets(full) });
    if (task.runId !== null) recordOutcome(this.db, task.runId, "user_rejected");
    this.db.prepare(`UPDATE tasks SET round = ?, updated_at = ${NOW} WHERE id = ?`).run(round, taskId);
    const started = isAutomaticSeat(task.seat) ? this.runs.start(taskId, undefined, { resume: true, round, keep: true }) : this.starter.start(taskId);
    return started.task;
  }

  /** On startup: a check cut off by a restart has nothing to finish it, so its task waits for the user. */
  recover(): number {
    const stuck = this.db.prepare("SELECT id FROM tasks WHERE state = 'checking'").all() as { id: number }[];
    for (const { id } of stuck) {
      if (!moveTaskIf(this.db, id, "checking", "needs_you")) continue;
      const task = getTask(this.db, id);
      if (task?.runId) addRunEvent(this.db, task.runId, { kind: "error", text: "Roundtable stopped while checking this. Look it over: Approve, send feedback, or start it again." });
    }
    return stuck.length;
  }

  /** Starts looking at open pull requests every `pollMs`. */
  watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.opts.pollMs ?? POLL_MS);
    this.timer.unref();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.active.values()) a.abort.abort();
  }

  /**
   * One look at every task in Review with a pull request: merged → Done (and the
   * worktree goes); with the table's auto-merge on, a PR whose checks are green is
   * merged first. Called by the timer, by the page when it gets focus, and by tests.
   * Looks never overlap: a second call while one runs waits for that one.
   */
  tick(): Promise<number> {
    this.ticking ??= this.lookAtPrs().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async lookAtPrs(): Promise<number> {
    let merged = 0;
    for (const table of listTables(this.db)) {
      await this.releaseWaiting(table);
      for (const task of listTasks(this.db, table.id)) {
        if (task.state !== "review" || !task.prUrl || this.active.has(task.id)) continue;
        try {
          const pr = await prDetails(this.gh, task.prUrl, table.path);
          if (pr?.state === "open" && (pr.mergeableState === "dirty" || pr.mergeableState === "behind")) {
            await this.fixConflict(table, task, pr.mergeableState);
          } else if (pr?.state === "open" && table.autoMerge && (await this.autoMerge(table, task, pr))) {
            merged += (await this.markMerged(table, task)) ? 1 : 0;
          } else if (pr?.state === "open" && !table.autoMerge && (pr.mergeableState === "clean" || pr.mergeableState === "has_hooks")) {
            this.cleanAfterFix(task);
          } else if (pr?.state === "merged") {
            merged += (await this.markMerged(table, task)) ? 1 : 0;
          } else if (pr?.state === "closed" && !this.closedSeen.has(task.id)) {
            this.closedSeen.add(task.id);
            this.note(task, "The pull request was closed without merging. Send feedback to try again, or move the task on by hand.");
          }
        } catch (err) {
          console.error(`Couldn't look at the pull request of task ${task.id}:`, err instanceof Error ? err.message : err);
        }
      }
    }
    return merged;
  }

  /** Review → Done after a merge. The page hears about it at once; the worktree is removed after. */
  private async markMerged(table: TableInfo, task: TaskInfo): Promise<boolean> {
    if (!moveTaskIf(this.db, task.id, "review", "done")) return false;
    this.autoMergeSaid.delete(task.id);
    this.conflictSaid.delete(task.id);
    this.note(task, "The pull request was merged on GitHub. Done.");
    await this.releaseWaiting(table);
    this.tasksChanged(table.id);
    const wt = taskWorktree(this.db, task.id).path;
    if (wt) {
      const nested = await nestedRepos(wt);
      if (nested.length > 0) {
        this.note(task, `Kept the task's folder ${wt}: ${fileList(nested.map((n) => n.path))} ${nested.length === 1 ? "holds" : "hold"} work that isn't in the pull request. Delete it when you don't need it.`);
        return true;
      }
      const leftOut = leftOutFiles(wt);
      if (leftOut.length > 0) {
        const kept = path.join(this.opts.dataDir, "kept", String(table.id), `task-${task.id}`);
        if (!keepLeftOut(wt, leftOut, kept)) {
          this.note(task, `Kept the task's folder ${wt}: it holds files that .gitignore skips, so they aren't in the pull request. Delete it when you don't need them.`);
          return true;
        }
        this.note(task, `The pull request doesn't have ${fileList(leftOut)}, because .gitignore skips ${leftOut.length === 1 ? "it" : "them"}. Kept a copy in ${kept}.`);
      }
      const r = await removeWorktree(table.path, wt, this.opts.dataDir);
      this.note(task, r.message);
      if (r.removed) this.db.prepare("UPDATE tasks SET worktree_path = NULL WHERE id = ?").run(task.id);
    }
    return true;
  }

  /**
   * Auto-merge (opt-in per table, A12): the final recheck before merging. Merges only
   * when the task's latest check passed, GitHub's own checks on the PR's commit all
   * passed (or there are none), and GitHub says the PR merges cleanly. Failing or
   * pending checks, conflicts, or branch rules leave it for you, said once in the log.
   * Returns true when it merged.
   */
  private async autoMerge(table: TableInfo, task: TaskInfo, pr: PrDetails): Promise<boolean> {
    const say = (text: string) => {
      if (this.autoMergeSaid.get(task.id) === text) return;
      this.autoMergeSaid.set(task.id, text);
      this.note(task, text);
    };
    if (uncommittedRun(this.db, task.id)) {
      say("Auto-merge is on, but git refused to commit this task's last changes, so the pull request lacks them. It waits for you.");
      return false;
    }
    const latest = listChecks(this.db, task.id)[0] ?? null;
    if (!latest || latest.pass !== true) {
      say("Auto-merge is on, but this task's last check didn't pass, so it waits for you to merge.");
      return false;
    }
    const repo = parsePrUrl(task.prUrl ?? "")?.repo;
    if (!repo || !pr.headSha) return false;
    const ci = await ciState(this.gh, repo, pr.headSha, table.path);
    if (!ci) return false;
    if (ci.state === "pending") {
      say("Auto-merge: waiting for GitHub's checks to finish.");
      return false;
    }
    if (ci.state === "failed") {
      say(`Auto-merge is on, but GitHub's checks failed (${ci.failing.slice(0, 5).join(", ")}), so it won't merge. Send feedback for another round, or merge it yourself.`);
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
      say(`Auto-merge is on, but ${why[pr.mergeableState] ?? `GitHub says it can't merge yet (${pr.mergeableState})`}. It waits for you.`);
      return false;
    }
    const result = await mergePr(this.gh, task.prUrl ?? "", pr.headSha, table.path);
    say(
      result.merged
        ? `Auto-merge: the check passed, GitHub's checks are ${ci.state === "none" ? "not set up (none to wait for)" : "green"}, and GitHub says it merges cleanly with no conflicts (${pr.mergeableState}, commit ${pr.headSha.slice(0, 7)}). ${result.message}`
        : `Auto-merge failed. ${result.message}`,
    );
    return result.merged;
  }

  /**
   * A PR that conflicts with its base branch ("dirty"), or that GitHub wants updated
   * first ("behind"), usually because another task's PR was merged. Roundtable
   * merges origin/<base> into the task's branch in its worktree. With no conflicts
   * it pushes that merge itself. With conflicts it sends the task back to its seat
   * (resuming its session) with the conflicted files listed; the usual check then
   * runs and pushes the result, and the next look at the PR shows whether GitHub
   * now says it merges cleanly. After MAX_CONFLICT_FIXES tries it leaves it to you.
   */
  private async fixConflict(table: TableInfo, task: TaskInfo, state: "dirty" | "behind"): Promise<void> {
    const say = (text: string) => {
      if (this.conflictSaid.get(task.id) === text) return;
      this.conflictSaid.set(task.id, text);
      this.note(task, text);
    };
    const what = state === "dirty" ? `the pull request conflicts with ${table.baseBranch}` : `GitHub wants the pull request updated with ${table.baseBranch} first`;
    const wt = taskWorktree(this.db, task.id);
    if (!wt.path || !wt.branch) return say(`GitHub says ${what}, and this task has no worktree left to fix it in. Fix it on GitHub, or send feedback.`);
    if (!task.seat || !isAutomaticSeat(task.seat) || !this.starter) return say(`GitHub says ${what}. Fix it on GitHub, or send feedback.`);
    const tries = conflictTries(this.db, task.id);
    if (tries >= MAX_CONFLICT_FIXES) {
      const text = `GitHub still says ${what}, after ${tries} tries to fix it. It waits for you: fix it on GitHub, or send feedback.`;
      if (this.conflictSaid.get(task.id) !== text) this.bus.publish({ type: "waits", tableId: table.id, taskId: task.id, text });
      return say(text);
    }

    const merge = await mergeBaseIntoBranch(wt.path, table.baseBranch);
    if (merge.outcome === "failed") return say(`GitHub says ${what}, and Roundtable couldn't merge ${table.baseBranch} into the branch to fix it: ${merge.message}`);
    if (merge.outcome === "merged") {
      const result = await publishBranch({
        worktree: wt.path,
        branch: wt.branch,
        baseBranch: table.baseBranch,
        githubRepo: table.githubRepo,
        title: task.title.replace(/[\r\n]+/g, " ").trim(),
        body: "",
        gh: this.gh,
      });
      this.conflictSaid.delete(task.id);
      this.note(task, `GitHub said ${what}. Roundtable merged origin/${table.baseBranch} into the branch with no conflicts.`);
      for (const m of result.messages) this.note(task, m);
      if (result.hold) {
        setPushHold(this.db, task.id, result.hold);
        moveTaskIf(this.db, task.id, "review", "needs_you");
        this.note(task, heldText(result.hold));
        this.tasksChanged(table.id);
        return;
      }
      this.note(task, "GitHub checks the pull request again now; Roundtable looks at it again within a minute.");
      return;
    }

    // Conflicts: the merge stays in progress in the worktree, and the seat finishes it.
    const round = Math.max(1, task.round) + 1;
    createCheck(this.db, { taskId: task.id, runId: task.runId, round: Math.max(1, task.round), checker: "chair", source: "check", pass: false, feedback: conflictFeedback(merge.from ?? table.baseBranch, merge.files, { lastTryLeft: merge.resumed ? merge.files : undefined }) });
    this.db.prepare(`UPDATE tasks SET round = ?, updated_at = ${NOW} WHERE id = ?`).run(round, task.id);
    this.note(
      task,
      `GitHub says ${what}. Roundtable merged origin/${merge.from ?? table.baseBranch} into the branch; these files conflict: ${merge.files.join(", ") || "(none listed)"}. Sending it back to ${seatLabel(task.seat)} to resolve them (try ${tries + 1} of ${MAX_CONFLICT_FIXES}). Once no conflict markers are left, it's checked and pushed as usual.`,
    );
    this.conflictSaid.delete(task.id);
    try {
      this.starter.start(task.id, undefined, { resume: true, round });
    } catch (err) {
      this.note(task, `Couldn't start the fix: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.tasksChanged(table.id);
  }

  /**
   * File waiting: the seat finished with a `## Waiting on files` block, naming files
   * another unmerged task is changing. Instead of a check, the task goes back to To do
   * (not queued), waiting for those tasks; its work stays on its branch. Returns true
   * when it waits. Files nobody else is changing are ignored, and so is a task that
   * would wait on one that waits on it.
   */
  private async waitForFiles(task: TaskInfo, table: TableInfo, runId: number): Promise<boolean> {
    const row = this.db.prepare("SELECT data FROM run_events WHERE run_id = ? AND kind = 'result' ORDER BY id DESC LIMIT 1").get(runId) as { data: string } | undefined;
    let text: string;
    try {
      text = row ? String((JSON.parse(row.data) as { text?: unknown }).text ?? "") : "";
    } catch {
      text = "";
    }
    const waits = extractWaitingOnFiles(text, [taskWorktree(this.db, task.id).path ?? "", table.path]);
    if (waits.length === 0) return false;
    const owners = await fileOwners(this.db, table.id, task.id, waits.map((w) => w.path));
    const waitsOnMe = new Set((this.db.prepare("SELECT task_id FROM task_deps WHERE depends_on = ?").all(task.id) as { task_id: number }[]).map((r) => r.task_id));
    const blockers = [...new Set([...owners.values()].flat())].filter((id) => !waitsOnMe.has(id));
    const say = (t: string) => this.log(task.id, runId, { kind: "status", text: t });
    if (blockers.length === 0) {
      say(`The seat set aside ${waits.map((w) => w.path).join(", ")}, but no other unmerged task is changing ${waits.length === 1 ? "it" : "them"}. Checking as usual; send feedback if it should finish them.`);
      return false;
    }
    const kept = waits.filter((w) => (owners.get(w.path) ?? []).some((id) => blockers.includes(id)));
    const round = Math.max(1, task.round) + 1;
    this.db.transaction(() => {
      const add = this.db.prepare("INSERT OR IGNORE INTO task_deps (task_id, depends_on) VALUES (?, ?)");
      for (const id of blockers) add.run(task.id, id);
      createCheck(this.db, { taskId: task.id, runId, round: Math.max(1, task.round), checker: "chair", source: "check", pass: false, feedback: waitFeedback(blockers, table.baseBranch, kept) });
      this.db.prepare(`UPDATE tasks SET state = 'todo', queued = 0, round = ?, updated_at = ${NOW} WHERE id = ? AND state = 'checking'`).run(round, task.id);
    })();
    say(
      `Waiting for ${blockers.map((id) => `task ${id}`).join(" and ")} to be merged before changing ${kept.map((w) => w.path).join(", ")}. The rest of this task's work is saved on its branch; it picks up again by itself once that is merged.`,
    );
    this.tasksChanged(table.id);
    return true;
  }

  /** Waiting tasks whose blockers are all Done: merge the base into their branch and queue them. */
  private async releaseWaiting(table: TableInfo): Promise<void> {
    const tasks = listTasks(this.db, table.id);
    const state = new Map(tasks.map((t) => [t.id, t.state]));
    for (const t of tasks) {
      if (t.state !== "todo" || t.queued || this.active.has(t.id) || t.dependsOn.length === 0) continue;
      if (!t.dependsOn.every((d) => state.get(d) === "done" || !state.has(d))) continue;
      const latest = this.db.prepare("SELECT id, feedback FROM checks WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(t.id) as { id: number; feedback: string | null } | undefined;
      if (!latest?.feedback?.startsWith(WAIT_FEEDBACK)) continue;
      const wt = taskWorktree(this.db, t.id).path;
      if (wt) {
        const merge = await mergeBaseIntoBranch(wt, table.baseBranch);
        if (merge.outcome === "conflicts") {
          this.db.prepare("UPDATE checks SET feedback = ? WHERE id = ?").run(`${latest.feedback}\n\n${conflictFeedback(merge.from ?? table.baseBranch, merge.files)}`, latest.id);
        }
        this.note(t, merge.outcome === "failed" ? `What it waited for is merged. Couldn't merge ${table.baseBranch} into the branch (${merge.message}); starting anyway.` : `What it waited for is merged. Merged ${table.baseBranch} into the branch; picking the task up again.`);
      }
      this.db.prepare(`UPDATE tasks SET queued = 1, updated_at = ${NOW} WHERE id = ? AND state = 'todo'`).run(t.id);
      this.tasksChanged(table.id);
    }
  }

  /** After a conflict fix, with auto-merge off: say once that GitHub now says it merges cleanly. */
  private cleanAfterFix(task: TaskInfo): void {
    const fixed = this.db.prepare("SELECT 1 FROM checks WHERE task_id = ? AND feedback LIKE ? LIMIT 1").get(task.id, `${CONFLICT_FEEDBACK}%`);
    if (!fixed) return;
    const text = "No conflicts now: GitHub says the pull request merges cleanly. Merge it on GitHub (or turn on Auto-merge for this table).";
    if (this.conflictSaid.get(task.id) === text) return;
    this.conflictSaid.set(task.id, text);
    this.note(task, text);
  }

  // ---- internals ----

  private guard(taskId: number): TaskInfo {
    const task = getTask(this.db, taskId);
    if (!task) throw new RunError("No such task", 404);
    if (this.active.has(taskId) || task.running) throw new RunError("This task is busy right now. Wait for it to finish.", 409);
    return task;
  }

  private begin(taskId: number, runId: number): void {
    const abort = new AbortController();
    const done = this.check(taskId, runId, abort.signal)
      .catch((err: unknown) => {
        const text = `The check broke: ${err instanceof Error ? err.message : String(err)}`;
        this.log(taskId, runId, { kind: "error", text });
        moveTaskIf(this.db, taskId, "checking", "needs_you");
      })
      .finally(() => {
        this.active.delete(taskId);
        const task = getTask(this.db, taskId);
        if (task) this.tasksChanged(task.tableId);
      });
    this.active.set(taskId, { done, abort });
  }

  private async check(taskId: number, runId: number, signal: AbortSignal): Promise<void> {
    // Called from the end of the run itself: let it finish first, so a next round can start.
    await this.runs.whenDone(taskId);
    const task = getTask(this.db, taskId);
    const run = getRun(this.db, runId);
    const table = task ? getTable(this.db, task.tableId) : null;
    if (!task || !run || !table) return;
    const say = (text: string) => this.log(taskId, runId, { kind: "status", text });
    const stopped = () => {
      if (!signal.aborted) return false;
      moveTaskIf(this.db, taskId, "checking", "failed");
      say("Stopped the check. Start the task again when you're ready.");
      return true;
    };

    if (await this.waitForFiles(task, table, runId)) return;

    const round = run.round;
    const worktree = run.worktreePath ?? taskWorktree(this.db, taskId).path;
    say(`Checking ${roundOf(round, table.maxRounds)}.`);

    // A folder with its own .git isn't in the branch: checking it would test files the pull request doesn't have.
    const nested = worktree ? (await nestedRepos(worktree)).filter((n) => n.kind === "repo").map((n) => n.path) : [];
    if (nested.length > 0) {
      const names = fileList(nested);
      say(`${names} ${nested.length === 1 ? "has its" : "have their"} own .git inside, so none of ${nested.length === 1 ? "its" : "their"} files are in the branch. The check can't start like this.`);
      createCheck(this.db, { taskId, runId, round, checker: "chair", pass: false, feedback: nestedFeedback(nested) });
      if (!isAutomaticSeat(run.seat) || round >= table.maxRounds) {
        moveTaskIf(this.db, taskId, "checking", "needs_you");
        say(`It waits in Needs you. Send feedback to have the .git inside ${names} removed.`);
        return;
      }
      say(`Sending it back to ${seatLabel(run.seat)} for round ${round + 1}.`);
      try {
        this.runs.start(taskId, undefined, { resume: true, round: round + 1 });
      } catch (err) {
        moveTaskIf(this.db, taskId, "checking", "needs_you");
        this.log(taskId, runId, { kind: "error", text: `Couldn't start round ${round + 1}: ${err instanceof Error ? err.message : String(err)}` });
      }
      return;
    }

    // 1. The project's own check command (no AI usage).
    let command: { line: string; passed: boolean; output: string } | null = null;
    if (table.checkCommand && worktree) {
      const timeoutMs = this.opts.commandTimeoutMs ?? 15 * 60_000;
      const install = table.installFirst ? await installIfNeeded(worktree, timeoutMs) : null;
      if (stopped()) return;
      if (install) say(install.passed ? `Ran ${install.command} first (the worktree had no node_modules).` : `${install.command} failed, so the check command can't run.`);
      if (install && !install.passed) {
        command = { line: install.command, passed: false, output: install.output };
      } else {
        say(`Running the check command: ${table.checkCommand}`);
        const r = await runShell(table.checkCommand, worktree, { timeoutMs, signal });
        if (stopped()) return;
        command = { line: table.checkCommand, passed: r.passed, output: r.output };
        say(r.passed ? "The check command passed." : `The check command failed${r.timedOut ? " (it ran out of time)" : ` (exit code ${r.code ?? "none"})`}.`);
      }
    } else if (!table.checkCommand) {
      say("No check command is set for this table, so only the Checker looks at it.");
    }

    let checker = task.checker ?? table.checker;
    if (checker === "chair" && !(CHAIR_SEAT_IDS as readonly string[]).includes(table.chairSeat)) {
      say(`The ${SEAT_INFO[table.chairSeat].name} can't check work yet, so you are the Checker for this one.`);
      checker = "me";
    }
    const check = createCheck(this.db, {
      taskId,
      runId,
      round,
      checker,
      command: command?.line ?? null,
      commandPassed: command ? command.passed : null,
      commandOutput: command?.output ?? null,
    });

    // 2a. Checker = Me: the task waits for Approve or feedback.
    if (checker === "me") {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say("Waiting for you: Approve opens the pull request, or send feedback for another round.");
      return;
    }

    // 2b. Checker = the Chair.
    say(`The Chair is checking the work (${table.checkModel}).`);
    const diff = worktree ? await branchDiff(worktree, table.baseBranch) : { stat: "", patch: "", truncated: false };
    if (stopped()) return;
    const verdict = await this.askChair(table, { table, task, round, seat: run.seat, summary: run.summary, command, diff, leftOut: worktree ? leftOutFiles(worktree) : [], earlier: this.earlierAsk(taskId, check.id) }, signal);
    if (stopped()) return;
    if (!verdict.ok) {
      const error = clip(redactSecrets(verdict.error), 1500);
      setVerdict(this.db, check.id, { pass: null, error });
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `The Chair couldn't check it: ${error} Look it over yourself: Approve, or send feedback.` });
      return;
    }
    const v = verdict.value;
    const problems = [...v.problems];
    let pass = v.pass;
    if (v.minor.length > 0) say(`The Chair's small notes (not a reason to fail): ${v.minor.map((m) => `- ${m}`).join(" ")}`);
    // A fail whose own feedback says nothing needs to change can't be fixed by another round (the PC test's check 20).
    const nothingToChange = !pass && NO_CHANGES_NEEDED.test(v.feedback_for_seat) && !(command && !command.passed);
    if (nothingToChange && problems.length === 0) {
      pass = true;
      say("The Chair said no changes are needed and listed no problems, so it counts as a pass.");
    }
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
      say("The Chair also said no file changes are needed, so another round wouldn't fix this. It waits for you: Approve, or send feedback.");
      return;
    }
    if (!isAutomaticSeat(run.seat)) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`${seatLabel(run.seat)} can't be sent feedback by itself. Send feedback below to start another round with it, or Approve anyway.`);
      return;
    }
    if (round >= table.maxRounds) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`That was ${roundOf(round, table.maxRounds)}, so it stops here and waits for you, with the Chair's notes.`);
      return;
    }
    say(`Sending the feedback back to ${seatLabel(run.seat)} for round ${round + 1}.`);
    try {
      // escalate: the parts Roundtable picks go one step up (more effort, then a stronger model).
      this.runs.start(taskId, undefined, { resume: true, round: round + 1, escalate: true });
    } catch (err) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `Couldn't start round ${round + 1}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** What the Chair asked for the last time it failed this task (not a conflict, a file wait or your feedback). */
  private earlierAsk(taskId: number, currentCheckId: number): CheckRequest["earlier"] {
    const last = listChecks(this.db, taskId).find(
      (c) => c.id !== currentCheckId && c.source === "check" && c.checker === "chair" && c.pass === false && !c.feedback?.startsWith(CONFLICT_FEEDBACK) && !c.feedback?.startsWith(WAIT_FEEDBACK),
    );
    return last ? { round: last.round, problems: last.problems, feedback: last.feedback } : null;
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
    if (read.ok) return read;
    const retry: Retry = { answer: first.text, problem: read.error };
    const second = await ask(checkPrompt(req, retry));
    if (!second.ok) return second;
    const again = readCheckAnswer(second.text);
    return again.ok ? again : { ok: false, error: `The Chair's answer didn't fit the check format, twice. Last problem: ${again.error}` };
  }

  /** Pushes the branch and opens the PR, then moves the task to Review. A failed push leaves it in Needs you. */
  private async publish(task: TaskInfo, table: TableInfo, runId: number | null, check: CheckInfo | null, from: "checking" | "needs_you", pushAnyway?: string): Promise<void> {
    const say = (text: string) => (runId ? this.log(task.id, runId, { kind: "status", text }) : undefined);
    const wt = taskWorktree(this.db, task.id);
    if (!wt.path || !wt.branch) {
      moveTaskIf(this.db, task.id, from, "review");
      say("This task has no branch to push. It waits in Review: move it to Done when you've used the result.");
      return;
    }
    const note = runId ? (getRun(this.db, runId)?.note ?? null) : null;
    const result = await publishBranch({
      worktree: wt.path,
      branch: wt.branch,
      baseBranch: table.baseBranch,
      githubRepo: table.githubRepo,
      title: task.title.replace(/[\r\n]+/g, " ").trim(),
      body: prBody(task, check, note, table.maxRounds),
      gh: this.gh,
      pushAnyway: pushAnyway ?? null,
    });
    for (const m of result.messages) say(m);
    if (result.prUrl) this.db.prepare(`UPDATE tasks SET pr_url = ?, updated_at = ${NOW} WHERE id = ?`).run(result.prUrl, task.id);
    if (result.outcome === "failed") {
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      say("It waits in Needs you. Fix the problem above, then press Approve to push again.");
      return;
    }
    setPushHold(this.db, task.id, result.hold ?? null);
    if (result.outcome === "held") {
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      if (result.hold) say(heldText(result.hold));
      return;
    }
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
  }

  /** A line in the task's latest run log. */
  private note(task: TaskInfo, text: string): void {
    if (task.runId) this.log(task.id, task.runId, { kind: "status", text });
  }

  private log(taskId: number, runId: number, event: RunEventData): void {
    const task = getTask(this.db, taskId);
    try {
      addRunEvent(this.db, runId, event);
    } catch (err) {
      console.error("Couldn't save a check event:", err);
      return;
    }
    if (task) this.bus.publish({ type: "run", tableId: task.tableId, taskId, runId });
  }

  private tasksChanged(tableId: number): void {
    this.bus.publish({ type: "tasks", tableId });
  }
}

