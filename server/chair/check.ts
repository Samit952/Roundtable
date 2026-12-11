// The check loop (A8): after a run finishes, run the table's check command, let
// the Checker (the Chair, or the user) judge it, then either push the branch and
// open the pull request (pass) or send the feedback back to the same seat,
// resuming its session (fail), up to the table's max rounds. It also watches
// open pull requests and moves merged ones to Done. Roundtable never merges.
import path from "node:path";
import type { Database } from "better-sqlite3";
import { SEAT_INFO, isAutomaticSeat, type CheckInfo, type RunEventData, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { createCheck, getCheck, listChecks, setVerdict } from "../db/checks.js";
import { addRunEvent, getRun, moveTaskIf, taskWorktree } from "../db/runs.js";
import { getTable, listTables } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { branchDiff, prState, publishBranch, realGh, removeWorktree, type GhRunner } from "../git/github.js";
import { RunError, type RunManager } from "../runs/manager.js";
import type { Starter } from "../runs/starter.js";
import { clip } from "../seats/claude-stream.js";
import { findClaude } from "../seats/claude.js";
import { redactSecrets } from "../secrets.js";
import { installIfNeeded, runShell } from "./check-command.js";
import { checkPrompt, type CheckRequest, type Retry } from "./prompts.js";
import { claudeChairCall, type ChairCall } from "./runner.js";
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
  /** How often open pull requests are looked at (ms). Default 3 minutes. */
  pollMs?: number;
};

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** The pull request's text (A12): task, done-when, check results, the seat's note, and the Roundtable line. */
export function prBody(task: TaskInfo, check: CheckInfo | null, note: string | null, maxRounds: number): string {
  const lines = ["## Task", "", task.details.trim() || task.title, "", "## Done when", ""];
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- [x] ${c}`);
  else lines.push("- The task above is done and nothing else is broken.");
  lines.push("", `## Check (round ${check?.round ?? task.round} of ${maxRounds})`, "");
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
  private timer: NodeJS.Timeout | null = null;
  private starter: Starter | null = null;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly runs: RunManager,
    private readonly opts: CheckLoopOptions,
  ) {
    this.call = opts.call ?? claudeChairCall(findClaude);
    this.gh = opts.gh === undefined ? realGh() : opts.gh;
  }

  /** Hooks the loop up: finished runs come here, and user feedback can restart handoff seats. */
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
   */
  async approve(taskId: number): Promise<TaskInfo> {
    const task = this.guard(taskId);
    if (task.state !== "needs_you") throw new RunError("Only a task in Needs you can be approved here.", 400);
    const table = getTable(this.db, task.tableId);
    if (!table) throw new RunError("No such table", 404);
    const runId = task.runId;
    const latest = listChecks(this.db, taskId)[0] ?? null;
    if (latest && latest.pass === null) setVerdict(this.db, latest.id, { checker: "me", pass: true, problems: [], feedback: null });
    const check = latest ? getCheck(this.db, latest.id) : null;
    const abort = new AbortController();
    const done = this.publish(task, table, runId, check, "needs_you");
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
   * Feedback from the user (Needs you or Review → Working): saved as a check,
   * then the next round starts with it in TASK.md (resuming the session for
   * automatic seats; a new handoff for the others).
   */
  feedback(taskId: number, text: string): TaskInfo {
    const words = text.trim();
    if (!words) throw new RunError("Write what should change first", 400);
    if (words.length > 8000) throw new RunError("Keep the feedback under 8,000 characters", 400);
    const task = this.guard(taskId);
    if (task.state !== "needs_you" && task.state !== "review") throw new RunError("Feedback goes to a task in Needs you or Review.", 400);
    if (!task.seat) throw new RunError("Pick a seat first", 400);
    if (!this.starter) throw new RunError("Runs aren't available here", 400);
    const round = Math.max(1, task.round) + 1;
    createCheck(this.db, { taskId, runId: task.runId, round: Math.max(1, task.round), checker: "me", source: "user", pass: false, feedback: redactSecrets(words) });
    this.db.prepare(`UPDATE tasks SET round = ?, updated_at = ${NOW} WHERE id = ?`).run(round, taskId);
    const started = isAutomaticSeat(task.seat) ? this.runs.start(taskId, undefined, { resume: true, round }) : this.starter.start(taskId);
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
    this.timer = setInterval(() => void this.tick(), this.opts.pollMs ?? 3 * 60_000);
    this.timer.unref();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.active.values()) a.abort.abort();
  }

  /** One look at every task in Review with a pull request (also called by tests). Merged → Done, and the worktree goes. */
  async tick(): Promise<number> {
    let merged = 0;
    for (const table of listTables(this.db)) {
      for (const task of listTasks(this.db, table.id)) {
        if (task.state !== "review" || !task.prUrl || this.active.has(task.id)) continue;
        try {
          const state = await prState(this.gh, task.prUrl, table.path);
          if (state === "merged" && moveTaskIf(this.db, task.id, "review", "done")) {
            merged++;
            this.note(task, "The pull request was merged on GitHub. Done.");
            const wt = taskWorktree(this.db, task.id).path;
            if (wt) {
              const r = await removeWorktree(table.path, wt, this.opts.dataDir);
              this.note(task, r.message);
              if (r.removed) this.db.prepare("UPDATE tasks SET worktree_path = NULL WHERE id = ?").run(task.id);
            }
            this.tasksChanged(table.id);
          } else if (state === "closed" && !this.closedSeen.has(task.id)) {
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

    const round = run.round;
    const worktree = run.worktreePath ?? taskWorktree(this.db, taskId).path;
    const mode = SEAT_INFO[run.seat].mode;
    say(`Checking round ${round} of ${table.maxRounds}.`);

    // 1. The project's own check command (no AI usage). Chat-app answers change no code, so it's skipped for them.
    let command: { line: string; passed: boolean; output: string } | null = null;
    if (table.checkCommand && worktree && mode !== "handoff") {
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
    if (checker === "chair" && table.chairSeat !== "claude") {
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
    const verdict = await this.askChair(table, { table, task, round, seat: run.seat, summary: run.summary, command, diff }, signal);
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
    if (pass && command && !command.passed) {
      pass = false;
      problems.push(`The check command \`${command.line}\` failed.`);
    }
    setVerdict(this.db, check.id, { pass, problems, feedback: v.feedback_for_seat || null });

    // 3. Pass: push and open the PR.
    if (pass) {
      say("The Chair says it passes.");
      await this.publish(task, table, runId, getCheck(this.db, check.id), "checking");
      return;
    }

    // 4. Fail: back to the same seat, resuming its session, unless the rounds are used up.
    const list = problems.length > 0 ? ` ${problems.map((p) => `- ${p}`).join(" ")}` : "";
    say(`The check failed in round ${round}.${list}`);
    if (!isAutomaticSeat(run.seat)) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`${SEAT_INFO[run.seat].name} can't be sent feedback by itself. Send feedback below to start another round with it, or Approve anyway.`);
      return;
    }
    if (round >= table.maxRounds) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      say(`That was round ${round} of ${table.maxRounds}, so it stops here and waits for you, with the Chair's notes.`);
      return;
    }
    say(`Sending the feedback back to ${SEAT_INFO[run.seat].name} for round ${round + 1}.`);
    try {
      this.runs.start(taskId, undefined, { resume: true, round: round + 1 });
    } catch (err) {
      moveTaskIf(this.db, taskId, "checking", "needs_you");
      this.log(taskId, runId, { kind: "error", text: `Couldn't start round ${round + 1}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** Asks the Chair for a verdict; an answer that doesn't fit gets one more try (like planning). */
  private async askChair(table: TableInfo, req: CheckRequest, signal: AbortSignal): Promise<Checked<CheckVerdict>> {
    const ask = (input: string) =>
      this.call({ input, model: table.checkModel, cwd: path.join(this.opts.dataDir, "chair", String(table.id)), timeoutMs: this.opts.timeoutMs ?? 180_000, signal });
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
  private async publish(task: TaskInfo, table: TableInfo, runId: number | null, check: CheckInfo | null, from: "checking" | "needs_you"): Promise<void> {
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
    });
    for (const m of result.messages) say(m);
    if (result.prUrl) this.db.prepare(`UPDATE tasks SET pr_url = ?, updated_at = ${NOW} WHERE id = ?`).run(result.prUrl, task.id);
    if (result.outcome === "failed") {
      if (from === "checking") moveTaskIf(this.db, task.id, "checking", "needs_you");
      say("It waits in Needs you. Fix the problem above, then press Approve to push again.");
      return;
    }
    moveTaskIf(this.db, task.id, from, "review");
    if (result.outcome === "pr") say("It waits in Review. Merge the pull request on GitHub; Roundtable moves the task to Done once it's merged.");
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

