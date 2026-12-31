// Runs a task with a seat (Claude Code, the Antigravity CLI, the Codex CLI), from worktree to
// commit, and streams its log. One run per task at a time; several tasks can
// run at once, each in its own worktree.
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import {
  SEAT_INFO,
  STARTABLE_SEATS,
  STARTABLE_STATES,
  STATE_LABELS,
  seatLabel,
  type AnySeatId,
  type ChangedFile,
  type RunEventData,
  type RunInfo,
  type SeatId,
  type SeatUsage,
  type StartableSeat,
  type TaskInfo,
} from "../../shared/types.js";
import { isEffort, type Effort } from "../../shared/models.js";
import { recordOutcome } from "../db/outcomes.js";
import { classifyTask } from "../routing/classify.js";
import { routeContext } from "../routing/context.js";
import { noteRefusedModel } from "../routing/refused.js";
import { modelRefused, pickForRun, refusedAdvice, type RunPick } from "../routing/router.js";
import {
  addNote,
  addRunError,
  addRunEvent,
  clearCommitErrors,
  createRun,
  endRun,
  getRun,
  moveTaskIf,
  resumeStreak,
  savedAnswer,
  runningRuns,
  setCommitError,
  setRunPid,
  setRunStopping,
  earlierRuns,
  runBaseSha,
  taskBaseShas,
  setRunChanges,
  setRunModel,
  setRunSession,
  setRunStats,
  setRunWorktree,
  setTaskWorktree,
  taskWorktree,
  uncommittedRun,
} from "../db/runs.js";
import { noteRows, tellRun } from "../db/checks.js";
import { clearLimitStops } from "../db/limits.js";
import { saverFor, savingProblem, type Saver } from "../db/saver.js";
import { followDefaultBranch, getTable, moveTaskBases, tableFor } from "../db/tables.js";
import { LastSaid } from "../db/said.js";
import { getTask } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { refreshGithubRepo } from "../git/address.js";
import { keepHistory } from "../git/own-branch.js";
import { mergesOwnBranch } from "../git/remote-branch.js";
import { BaseBranchGone, changedFiles, commitLeftovers, commitsAhead, headSha, lineCounts, prepareWorktree, writeRoundtableFile, RT_DIR } from "../git/worktrees.js";
import { filesWithMarkers, lastConflicts, unsettledText } from "../git/conflict-files.js";
import { baseRef } from "../git/base.js";
import { fileList, ignoredFiles, leftOutFiles, noteLeftOut } from "../git/left-out.js";
import { MAX_CONFLICT_FIXES, conflictFiles, conflictTries } from "./conflicts.js";
import { AGY_SETTINGS_FILE, agyArgs, agySettings, findAgy, spawnAgy } from "../seats/agy.js";
import { AgyStreamParser } from "../seats/agy-stream.js";
import { CodexStreamParser } from "../seats/codex-stream.js";
import { codexArgs, findCodex, spawnCodex } from "../seats/codex.js";
import { ClaudeStreamParser, LineSplitter, clip, failWord, extractForTheTeam, type SeatResult } from "../seats/claude-stream.js";
import { claudeArgs, findClaude, projectGuides, projectSettings, spawnClaude, type SeatCommand } from "../seats/claude.js";
import { watchSettings } from "../git/shared-settings.js";
import { noteStash, stashProblem } from "../git/stash.js";
import { seatGitEnv } from "../seats/git-env.js";
import { SecretLines, redactSecrets } from "../secrets.js";
import { awakeTimeout, type AwakeTimeout } from "../system/awake.js";
import { watchEnd, type Ending } from "../system/ending.js";
import { buildContext } from "./context.js";
import { heldRound, noteKind, notesForRun, notesText } from "./notes.js";
import { taskMarkdown } from "./task-files.js";
import { endOldPrograms, runMark } from "./old-programs.js";
import { RUN_MARK, endLeftRunning, endLeftRunningNow, type Proc } from "../system/processes.js";
import { LOOK_EVERY, watchFamily, type Known } from "../system/tree-watch.js";
import { goesOn, resumeDecision, sessionGone, type ResumeDecision, type ResumeReason } from "./resume.js";
import { isLimitText } from "../usage/limit-rules.js";

/**
 * What a failed run said that may read as "out of usage" (A10): the error a failed
 * result reports, or without one the program's error output. That can hold anything (the
 * name of a test it ran), so it counts beside a reason only for agy, whose words for a
 * limit aren't known yet. Never the seat's own words
 * from a run that went fine, or its last message: a seat working on rate-limit code
 * says "rate limit" and "429" all the time, and that must not mark it out.
 */
export function limitEvidence(seat: SeatId, result: { ok: boolean; text: string } | null, errors: string): string {
  const reason = result && !result.ok ? result.text : "";
  return reason && seat !== "agy" ? reason : [errors, reason].filter(Boolean).join(" \n");
}

/** The note for a finished run whose reply had no "For the team" block. */
export function fallbackNote(title: string, branch: string, files: string[], unlisted = 0): string {
  const shown = files.slice(0, 8).map((f) => `\`${f}\``).join(", ");
  const more = files.length > 8 ? `, and ${files.length - 8 + unlisted} more` : "";
  const changed = files.length === 0 ? "It changed no files." : `It changed ${shown}${more}.`;
  return `Finished "${title}" on \`${branch}\` (no "For the team" note). ${changed}`;
}

/** What TASK.md says when git refused the commit after the last run and may accept it once the files are fixed. */
export function refusedText(why: string): string {
  return `Git refused to commit your last changes, so they are still uncommitted in this folder. It said:\n\n${why.split("\n").map((l) => `    ${l}`).join("\n")}\n\nFix what it names, so the commit works.`;
}

export class RunError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

/**
 * The checks every start shares: the task
 * and its table exist, a seat is chosen and turned on, and the task's state allows a run.
 */
export function checkStart(db: Database, taskId: number, pickedSeat?: SeatId): { task: TaskInfo; seat: SeatId } {
  const task = getTask(db, taskId);
  if (!task) throw new RunError("No such task", 404);
  const table = getTable(db, task.tableId);
  if (!table) throw new RunError("No such table", 404);
  const seat = task.seat ?? pickedSeat ?? null;
  if (seat === null) throw new RunError("Pick a seat before the task can start", 400);
  if (!table.seats.find((s) => s.seat === seat)?.enabled) throw new RunError("That seat is turned off at this table", 400);
  if (!(STARTABLE_STATES as readonly string[]).includes(task.state)) {
    throw new RunError(`A task in ${STATE_LABELS[task.state]} can't start.`, 400);
  }
  return { task, seat };
}

export type RunManagerOptions = {
  dataDir: string;
  /** Finds the claude program. Tests swap in node + a replay script. */
  findClaude?: () => SeatCommand | null;
  /** Finds the agy program. Tests swap in node + a replay script. */
  findAgy?: () => SeatCommand | null;
  /** Finds the codex program. Tests swap in node + a replay script. */
  findCodex?: () => SeatCommand | null;
  /** How long to gather log events before telling the page (ms). */
  publishDelayMs?: number;
  /** After a wake, how long a run may stay silent before it counts as stuck (ms, A13). */
  stallMs?: number;
  /** How long to wait before a pickup that failed soon after a wake is tried once more (ms). */
  pickupWaitMs?: number;
  /** Lists the programs running on this computer. Tests pass a list of their own. */
  listProcesses?: () => Proc[] | null;
};

/** Why a run picks up where an earlier one was cut off (A13). */
export type Interruption = "restart" | "wake";

/** A run that was cut off when Roundtable last stopped (see recover()). */
export type RecoveredRun = {
  taskId: number;
  tableId: number;
  runId: number;
  seat: AnySeatId;
  /** Why it isn't picked up by itself: the old program may still work in its folder. */
  blocked?: string;
  /** The AI had finished: only saving and checking its work is left. */
  answer?: SeatResult;
};

/** Starts a task again after an interruption. The server passes the starter, so the usage limits still apply. */
export type Resumer = (taskId: number, why: Interruption) => void;

const STOPPED_TEXT = "Stopped. The worktree keeps what was done so far; starting again works in the same folder.";

/** The TASK.md of the task's last run. */
function readTask(worktree: string): string | null {
  try {
    return readFileSync(path.join(worktree, RT_DIR, "TASK.md"), "utf8");
  } catch {
    return null;
  }
}

/** After a wake, a run silent this long is stuck: its program is restarted with resume. */
const DEFAULT_STALL_MS = 3 * 60 * 1000;
/** The internet may need a while after a wake. */
const DEFAULT_PICKUP_WAIT_MS = 60 * 1000;
/** With a tool call still going, a run may stay silent this many times longer (15 min by default). */
const TOOL_STALL_FACTOR = 5;

type Active = {
  taskId: number;
  tableId: number;
  runId: number;
  child: ChildProcess | null;
  /** The program going now, to find what it leaves running. */
  program: { pid: number; from: number; folder: string; mark: string; /** Ends the look at what it starts, and says what was seen. */ family: () => Known[] } | null;
  /** Stops the program and hears when it is done. */
  ending: Ending | null;
  stopped: boolean;
  done: Promise<void>;
  /** Resume the seat's last session (a check-loop round), not a fresh one. */
  resume: boolean;
  /** This run picks up after an interruption (A13): resume the session, with "You were interrupted". */
  interrupted: Interruption | null;
  /** A plain start of a task whose last run was cut off: how it goes on with that work. */
  goesOn: ReturnType<typeof goesOn>;
  /** The computer slept while this run was going. */
  slept: boolean;
  /** The program has printed nothing since the last wake. */
  quiet: boolean;
  /** Runs out when it stays quiet too long after a wake. */
  stall: AwakeTimeout | null;
  /** The program going now named its session, and used a tool. */
  opened: boolean;
  worked: boolean;
  /** Tool calls started and not yet answered: a long build or test prints nothing until it ends. */
  toolsOpen: number;
  /** Killed because it went quiet after a wake. */
  wakeStalled: boolean;
  /** Set when a failed run should be resumed once it has fully ended, and after how long. */
  resumeAfter: { why: Interruption; waitMs: number } | null;
  /** The model and effort this run passes to its CLI; null = the CLI's default. */
  model: string | null;
  effort: Effort | null;
};

function newEntry(run: { taskId: number; tableId: number; runId: number }): Active {
  return {
    taskId: run.taskId,
    tableId: run.tableId,
    runId: run.runId,
    child: null,
    program: null,
    ending: null,
    stopped: false,
    done: Promise.resolve(),
    resume: false,
    interrupted: null,
    goesOn: null,
    slept: false,
    quiet: false,
    stall: null,
    opened: false,
    worked: false,
    toolsOpen: 0,
    wakeStalled: false,
    resumeAfter: null,
    model: null,
    effort: null,
  };
}

/** The run a log line belongs to. */
type LogTarget = Pick<Active, "taskId" | "tableId" | "runId">;

/** Called when a run finished well and its task moved to Checking (the check loop, Step 9). */
export type AfterRun = (taskId: number, runId: number) => void;

/**
 * Called when a run failed, with everything it said about why (A10). When that reads
 * as "out of usage" the hook marks the seat out, follows the limit rule and returns a line for the log.
 */
export type LimitHook = (taskId: number, seat: SeatId, text: string) => string | null;

export type StartOptions = {
  /** Resume the seat's last session with the feedback in TASK.md (A8 step 4). */
  resume?: boolean;
  /** The round this run is (default: the task's round, at least 1). */
  round?: number;
  /** Picks up after an interruption (A13): resumes the last session and says "You were interrupted". */
  interrupted?: Interruption;
  /** The check failed last round: the parts Roundtable picks go one step up (effort, then model). */
  escalate?: boolean;
  /** You sent feedback: the run keeps the last run's model and effort, since it resumes that session. */
  keep?: boolean;
};

/** What the manager needs from a seat's output parser (Claude's and agy's both fit). */
interface SeatParser {
  push(chunk: string): RunEventData[];
  end(): RunEventData[];
  readonly result: SeatResult | null;
  readonly lastText: string | null;
}

type RunArgs = { env: NodeJS.ProcessEnv; checkCommand: string | null; skipPermissions: boolean; claudeProject: boolean; resumeId: string | null; model: string | null; effort: Effort | null };

/** Everything that differs between the automatic seats. */
type SeatDriver = {
  name: string;
  find: () => SeatCommand | null;
  parser: () => SeatParser;
  /** Writes seat-specific files into the worktree's .roundtable folder before the run. */
  prepare: (worktree: string, o: { checkCommand: string | null }) => void;
  args: (o: RunArgs) => string[];
  spawn: (cmd: SeatCommand, args: string[], cwd: string, opts: { env: NodeJS.ProcessEnv }) => ChildProcess;
};

/** How a seat's program ended, for settle(). */
type EndedSeat = { exitCode: number | null; result: SeatResult | null; lastText: string | null; stderrTail: string; limitLine: string; elapsedMs: number };

type SeatOutcome = { exitCode: number | null; parser: SeatParser; stderrTail: string; /** The last line of its error output that reads as a usage limit. */ limitLine: string };

/** stderr lines kept per run; a runaway program can't flood the log. */
const MAX_STDERR_LINES = 200;

export class RunManager {
  private readonly active = new Map<number, Active>();
  private readonly tableLocks = new Map<number, Promise<unknown>>();
  private readonly publishTimers = new Map<number, NodeJS.Timeout>();
  private readonly drivers: Record<StartableSeat, SeatDriver>;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly opts: RunManagerOptions,
  ) {
    this.saver = saverFor(db);
    this.waiting = new LastSaid(db, "pickup");
    this.drivers = {
      claude: {
        name: SEAT_INFO.claude.name,
        find: opts.findClaude ?? findClaude,
        parser: () => new ClaudeStreamParser(),
        prepare: () => undefined,
        args: ({ checkCommand, claudeProject, resumeId, model, effort }) => claudeArgs({ checkCommand, projectSettings: claudeProject, resumeSessionId: resumeId, model, effort }),
        spawn: spawnClaude,
      },
      agy: {
        name: SEAT_INFO.agy.name,
        find: opts.findAgy ?? findAgy,
        parser: () => new AgyStreamParser(),
        prepare: (worktree, { checkCommand }) => writeRoundtableFile(worktree, AGY_SETTINGS_FILE, agySettings(checkCommand)),
        args: ({ skipPermissions, resumeId, model, effort }) => agyArgs({ skipPermissions, resumeConversationId: resumeId, model, effort }),
        spawn: spawnAgy,
      },
      codex: {
        name: SEAT_INFO.codex.name,
        find: opts.findCodex ?? findCodex,
        parser: () => new CodexStreamParser(),
        prepare: () => undefined,
        args: ({ skipPermissions, resumeId, model, effort }) => codexArgs({ skipPermissions, resumeSessionId: resumeId, model, effort }),
        spawn: spawnCodex,
      },
    };
  }

  private readonly saver: Saver;
  private afterRun: AfterRun | null = null;
  private limitHook: LimitHook | null = null;
  private resumer: Resumer = (taskId, why) => {
    this.start(taskId, undefined, { interrupted: why });
  };
  /** Each seat's live usage, for the router. Set by the server once usage is wired. */
  private usageReader: (() => Partial<Record<SeatId, SeatUsage | null>> | null) | null = null;
  private wakeLook: () => void = () => undefined;
  /** When the computer last woke up (ms), or 0. */
  private lastWakeAt = 0;
  private readonly timers = new Set<NodeJS.Timeout>();
  /** Tasks in Failed for a moment only: Roundtable picks them up again by itself. */
  private readonly pickups = new Set<number>();
  /** The run a task waits a minute after, before its next pickup. Saved, so a restart in that minute keeps to it. */
  private readonly waiting: LastSaid;

  isActive(taskId: number): boolean {
    return this.active.has(taskId);
  }

  /** The task's run failed, but Roundtable is about to start it again by itself. */
  picksUp(taskId: number): boolean {
    return this.pickups.has(taskId);
  }

  /** Attaches the check loop: finished runs go to Checking and then to it. Without one they wait in Needs you. */
  setAfterRun(fn: AfterRun | null): void {
    this.afterRun = fn;
  }

  /** Attaches the usage limits (Step 10): a failed run that hit its limit follows the table's limit rule. */
  setLimitHook(fn: LimitHook | null): void {
    this.limitHook = fn;
  }

  /**
   * A run finished well (any seat): Working → Checking and on to the check loop,
   * or Working → Needs you when no check loop is attached. Returns where it went.
   */
  finished(taskId: number, runId: number): "checking" | "needs_you" | null {
    if (this.afterRun) {
      if (!moveTaskIf(this.db, taskId, "working", "checking")) return null;
      this.afterRun(taskId, runId);
      return "checking";
    }
    return moveTaskIf(this.db, taskId, "working", "needs_you") ? "needs_you" : null;
  }

  /** Gives the router each seat's live usage, so it picks lighter models on a seat that is filling up. */
  setUsageReader(fn: (() => Partial<Record<SeatId, SeatUsage | null>> | null) | null): void {
    this.usageReader = fn;
  }

  /** How a task is started again after an interruption. The server passes the starter (limits, checks). */
  setResumer(fn: Resumer): void {
    this.resumer = fn;
  }

  /**
   * Looks now whether the computer has just slept (noteWake follows when it did). A lost
   * connection can end a run seconds before the timer that watches for a wake.
   */
  setWakeLook(fn: () => void): void {
    this.wakeLook = fn;
  }

  /** Resolves when the task's current run has fully ended (tests). */
  async whenDone(taskId: number): Promise<void> {
    await this.active.get(taskId)?.done;
  }

  /**
   * Starts a run. Checks and the move to Working happen at once; the worktree,
   * the process and the log follow in the background.
   */
  start(taskId: number, pickedSeat?: SeatId, asked: StartOptions = {}): { task: TaskInfo; run: RunInfo } {
    if (this.active.has(taskId)) throw new RunError("This task is already running", 409);
    const { task, seat } = checkStart(this.db, taskId, pickedSeat);
    const opts = asked.resume === undefined && !asked.interrupted ? { ...asked, ...heldRound(noteRows(this.db, taskId), task.runId) } : asked;

    const folder = taskWorktree(this.db, taskId).path;
    const last = folder !== null && existsSync(folder) ? goesOn(earlierRuns(this.db, taskId), seat) : null;
    // A pickup says itself how it goes on, unless the usage limits moved the task to another AI.
    const on = opts.interrupted && last !== "taken-over" ? null : last;

    const round = opts.round ?? Math.max(1, task.round);
    const pick = this.pickModel(task, seat, opts, on === "resume" || on === "fresh");
    const run = this.db.transaction(() => {
      // Start skips the Chair, so a one-line task stops waiting for it. "Wait" was the answer for
      // the limit that is over now: the next one asks again, or follows the table's rule.
      this.db
        .prepare("UPDATE tasks SET seat = ?, state = 'working', limit_fallback = NULL, chair_fills = 0, queued = 0, push_hold = NULL, result = NULL, round = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
        .run(seat, round, taskId);
      return createRun(this.db, { taskId, seat, round, resumedAfter: opts.interrupted ?? null, model: pick.model, effort: pick.effort, routeWhy: pick.why });
    })();

    const entry: Active = {
      ...newEntry({ taskId, tableId: task.tableId, runId: run.id }),
      resume: opts.resume === true,
      interrupted: opts.interrupted ?? null,
      goesOn: on,
      model: pick.model,
      effort: pick.effort,
    };
    this.active.set(taskId, entry);
    const why = opts.interrupted === "restart" ? " Roundtable stopped while the last run was going, so this one picks up where it left off." : opts.interrupted === "wake" ? " The computer slept while the last run was going, so this one picks up where it left off." : on === "taken-over" ? " The last AI was cut off, so this one goes on with the work in the folder." : on ? " The last run was cut off, so this one goes on where it left off." : "";
    this.log(entry, { kind: "status", text: `Starting ${SEAT_INFO[seat].name}.${why}` });
    this.log(entry, { kind: "status", text: `Model: ${pick.why}` });
    entry.done = this.execute(entry, seat);
    this.tasksChanged(task.tableId);

    const fresh = getTask(this.db, taskId);
    if (!fresh) throw new RunError("No such task", 404);
    return { task: fresh, run };
  }

  /**
   * The model and effort for a run (A8 "routing"): the task's pin, the seat's
   * setting, or the router's pick. A pickup after an interruption, a round you
   * start with feedback, or a conflict fix keeps what the last run used, unless you set another one on the
   * task since; a round after a failed check goes one step up. Never throws: on any problem the run uses the CLI's own defaults.
   */
  private pickModel(task: TaskInfo, seat: SeatId, opts: StartOptions, cutOff = false): RunPick {
    try {
      const last = this.db
        .prepare("SELECT model, effort FROM runs WHERE task_id = ? AND seat = ? ORDER BY id DESC LIMIT 1")
        .get(task.id, seat) as { model: string | null; effort: string | null } | undefined;
      const previous = last ? { model: last.model, effort: isEffort(last.effort) ? last.effort : null } : null;
      const newModel = task.model !== null && task.model !== previous?.model;
      const newEffort = task.effort !== null && task.effort !== previous?.effort;
      // Another model has efforts of its own, so then the usual pick below works out the rest.
      const kept = previous && !newModel ? { ...previous, effort: task.effort ?? previous.effort } : null;
      const since = newEffort ? " The effort is the one you set on the task." : "";
      if ((opts.interrupted || cutOff) && kept) return { ...kept, why: `The same model ${newEffort ? "" : "and effort "}as the run that was cut off.${since}` };
      // Another round in the same session (your feedback, a conflict): never a step down from the last one.
      if ((opts.keep || (opts.resume && !opts.escalate)) && kept) return { ...kept, why: `The same model ${newEffort ? "" : "and effort "}as the last run${opts.keep ? ", with your feedback" : ""}.${since}` };
      const table = getTable(this.db, task.tableId);
      if (!table) return { model: null, effort: null, why: "The CLI's own defaults." };
      const guess = classifyTask(task);
      const shape = { kind: task.kind ?? guess.kind, difficulty: task.difficulty ?? guess.difficulty, model: task.model, effort: task.effort };
      const ctx = routeContext(this.db, table, { seats: [seat], usage: this.usageReader?.() ?? null, exceptTaskId: task.id });
      return pickForRun(seat, shape, ctx, opts.escalate ? previous : null);
    } catch (err) {
      console.error("Couldn't pick a model:", err instanceof Error ? err.message : err);
      return { model: null, effort: null, why: "The CLI's own defaults (Roundtable couldn't pick one)." };
    }
  }

  /** Stops a task's run: kills the whole process tree. Returns false if nothing was running. */
  stop(taskId: number): boolean {
    const entry = this.active.get(taskId);
    if (!entry) return false;
    if (!entry.stopped) {
      entry.stopped = true;
      this.saver.save(() => setRunStopping(this.db, entry.runId));
      this.log(entry, { kind: "status", text: "Stopping." });
      entry.ending?.stop();
    }
    return true;
  }

  /**
   * On startup: runs still marked running were cut off when Roundtable stopped. An AI
   * that still works on one is ended. They are marked interrupted and their tasks Failed,
   * and returned, so resumeAfterRestart() can pick them back up once everything is wired.
   * One you had stopped is only marked stopped.
   */
  recover(): RecoveredRun[] {
    const stale = runningRuns(this.db);
    const old = endOldPrograms(stale, this.opts.listProcesses);
    const recovered: RecoveredRun[] = [];
    for (const run of stale) {
      const left = old.get(run.id);
      if (left === "ended") addRunEvent(this.db, run.id, { kind: "status", text: `${seatLabel(run.seat)} was still working from before Roundtable stopped. Roundtable ended it.` });
      const answer = run.stopping || left === "unknown" ? null : savedAnswer(this.db, run.id);
      if (answer && run.worktreePath && existsSync(run.worktreePath)) {
        // Stays Working: resumeAfterRestart() goes on with it.
        recovered.push({ taskId: run.taskId, tableId: run.tableId, runId: run.id, seat: run.seat, answer });
        continue;
      }
      if (run.stopping) {
        endRun(this.db, run.id, { status: "stopped" });
        addRunEvent(this.db, run.id, { kind: "status", text: STOPPED_TEXT });
      } else {
        const text = "Roundtable stopped while this was running. The worktree keeps the work so far.";
        endRun(this.db, run.id, { status: "interrupted", error: text });
        addRunEvent(this.db, run.id, { kind: "error", text });
        const blocked = left === "unknown" ? `the program from before may still be working in the task's folder (process ${run.pid ?? "unknown"}), and Roundtable couldn't end it. End it yourself, or restart the computer` : null;
        recovered.push({ taskId: run.taskId, tableId: run.tableId, runId: run.id, seat: run.seat, ...(blocked ? { blocked } : {}) });
      }
      moveTaskIf(this.db, run.taskId, "working", "failed");
    }
    // Closed in the minute before a pickup after a wake.
    const waited = this.db.prepare("SELECT task_id AS taskId, CAST(text AS INTEGER) AS runId FROM task_said WHERE about = 'pickup' ORDER BY task_id").all() as { taskId: number; runId: number }[];
    for (const { taskId, runId } of waited) {
      this.waiting.delete(taskId);
      const task = getTask(this.db, taskId);
      if (task?.state === "failed" && task.runId === runId && task.seat) recovered.push({ taskId, tableId: task.tableId, runId, seat: task.seat });
    }
    return recovered;
  }

  /**
   * Picks the runs recover() found back up (A13): each resumes its seat's session
   * with "You were interrupted", unless the resume rules say no. Returns how many started.
   */
  resumeAfterRestart(recovered: RecoveredRun[]): number {
    let started = 0;
    for (const r of recovered) {
      if (r.answer) {
        if (this.finishAnswered(r, r.answer)) started++;
        continue;
      }
      const decision: ResumeDecision = r.blocked ? { resume: false, why: r.blocked } : this.resumable(r.taskId, "restart");
      if (!decision.resume) {
        this.note(r, `Not picking it back up: ${decision.why}. Start the task again to carry on.`);
        continue;
      }
      try {
        this.resumer(r.taskId, "restart");
        if (this.active.has(r.taskId)) started++;
        this.note(r, "Picking it back up in a new run.");
      } catch (err) {
        this.note(r, `Couldn't pick it back up: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return started;
  }

  /** The AI had finished when Roundtable stopped: its work is saved and checked now, without running it again. */
  private finishAnswered(r: RecoveredRun, answer: SeatResult): boolean {
    const run = getRun(this.db, r.runId);
    const seat = run ? STARTABLE_SEATS.find((s) => s === run.seat) : undefined;
    if (!run || !seat || this.active.has(r.taskId)) return false;
    const entry: Active = { ...newEntry(r), model: run.model, effort: run.effort };
    this.active.set(r.taskId, entry);
    this.log(entry, { kind: "status", text: `${seatLabel(run.seat)} had finished when Roundtable stopped, so its work is saved and checked now.` });
    entry.done = this.execute(entry, seat, answer);
    return true;
  }

  /** Should this task's interrupted run be picked back up? Reads the task, its worktree and its resume streak. */
  resumable(taskId: number, reason: ResumeReason, sinceWakeMs?: number, stopped = false): ResumeDecision {
    const task = getTask(this.db, taskId);
    if (!task) return { resume: false, why: "the task was deleted" };
    const wt = taskWorktree(this.db, taskId).path;
    return resumeDecision({
      reason,
      taskState: task.state,
      stopped,
      attempts: resumeStreak(this.db, taskId),
      hasWorktree: wt !== null && existsSync(wt),
      ...(sinceWakeMs !== undefined ? { sinceWakeMs } : {}),
    });
  }

  /**
   * The computer just woke up (A13). Runs that were going while it slept either
   * die (their failure is resumed, see execute) or go quiet: one that prints
   * nothing for a while after the wake is restarted with resume.
   */
  noteWake(at = Date.now()): void {
    this.lastWakeAt = at;
    for (const entry of this.active.values()) {
      if (entry.stopped) continue;
      this.log(entry, { kind: "status", text: "The computer woke up from sleep. Watching that this run is still going." });
      entry.slept = true;
      entry.quiet = true;
      this.watchQuiet(entry, 0);
    }
  }

  /** Ends the run's program when it stays quiet too long. Another wake starts the wait again. */
  private watchQuiet(entry: Active, waited: number): void {
    const stallMs = this.opts.stallMs ?? DEFAULT_STALL_MS;
    entry.stall?.clear();
    entry.stall = awakeTimeout(stallMs, () => {
      // Not started yet (still getting the worktree ready), or it printed something: it's fine.
      if (this.active.get(entry.taskId) !== entry || entry.stopped || !entry.child || !entry.quiet) return;
      // A tool call is still going (a long build or test run prints nothing until it ends):
      // give it longer before calling the run stuck.
      if (entry.toolsOpen > 0 && waited + stallMs < stallMs * TOOL_STALL_FACTOR) return this.watchQuiet(entry, waited + stallMs);
      entry.wakeStalled = true;
      this.log(entry, { kind: "status", text: "No output since the computer woke up. Restarting it so it picks up where it left off." });
      entry.ending?.stop();
    });
  }

  /** On shutdown: kill every seat process. Their runs are picked up by recover() next start. */
  shutdown(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const entry of this.active.values()) {
      entry.stopped = true;
      entry.stall?.clear();
      entry.ending?.stop();
    }
    const to = Date.now();
    endLeftRunningNow([...this.active.values()].flatMap((e) => (e.program ? [{ ...e.program, known: e.program.family(), to }] : [])));
  }

  // ---- internals ----

  /** `answer`: the seat had finished before a restart, so only what comes after it is left. */
  private async execute(entry: Active, seat: StartableSeat, answer?: SeatResult): Promise<void> {
    const { taskId, tableId, runId } = entry;
    const driver = this.drivers[seat];
    try {
      const task = getTask(this.db, taskId);
      const table = task && tableFor(this.db, task);
      if (!task || !table) throw new Error("The task or its table was deleted");

      const { path: folder, branch } = taskWorktree(this.db, taskId);
      if (answer && folder && branch) {
        const wt = { path: folder, branch, startPoint: await baseRef(folder, table.baseBranch) };
        return await this.settle(entry, seat, task, wt, { exitCode: 0, result: answer, lastText: answer.text, stderrTail: "", limitLine: "", elapsedMs: 0 }, readTask(folder), []);
      }

      this.log(entry, { kind: "status", text: "Getting the worktree ready." });
      if ((await refreshGithubRepo(this.db, table)) || !existsSync(table.path)) this.bus.publish({ type: "table", tableId });
      const prepare = (baseBranch: string) =>
        this.withTableLock(tableId, () => prepareWorktree({ repoPath: table.path, baseBranch, dataDir: this.opts.dataDir, tableId, taskId, title: task.title, existing: taskWorktree(this.db, taskId) }));
      let base = table.baseBranch;
      const wt = await prepare(base).catch((err: unknown) => {
        if (!(err instanceof BaseBranchGone)) throw err;
        const tables = getTable(this.db, tableId)?.baseBranch ?? base;
        if (tables !== base) {
          this.log(entry, { kind: "status", text: `GitHub has no branch called ${base} anymore, so this task goes into ${tables} now.` });
          moveTaskBases(this.db, tableId, base, tables);
          return prepare((base = tables));
        }
        if (!err.now || !followDefaultBranch(this.db, tableId, err.now)) throw err;
        moveTaskBases(this.db, tableId, base, err.now);
        this.log(entry, { kind: "status", text: `GitHub has no branch called ${table.baseBranch} anymore, so this table uses its default branch now: ${err.now}.` });
        this.bus.publish({ type: "table", tableId });
        return prepare((base = err.now));
      });
      for (const note of wt.notes) this.log(entry, { kind: "status", text: note });
      const tables = getTable(this.db, tableId)?.baseBranch ?? base;
      if (tables !== base) this.log(entry, { kind: "status", text: `This task started from ${base}, so its pull request goes there. New tasks start from ${tables}.` });
      setTaskWorktree(this.db, taskId, wt.path, wt.branch, base);
      const refused = await this.commitEarlier(entry, task, wt.path);
      if (refused?.setup) return this.commitRefused(entry, refused.error, { ran: false });
      setRunWorktree(this.db, runId, { path: wt.path, branch: wt.branch, baseSha: await headSha(wt.path) });
      this.tasksChanged(tableId);
      if (entry.stopped) return this.endStopped(entry);

      // A check-loop round, a pickup after an interruption (A13) or after waiting for files resumes
      // the seat's last session (claude --resume, agy --conversation, codex resume).
      const waited = noteRows(this.db, taskId).some((n) => noteKind(n) === "wait" && !n.told);
      const cutOff = entry.goesOn === null ? entry.interrupted !== null : entry.goesOn !== "taken-over";
      const resumeId = entry.goesOn !== "fresh" && (entry.resume || cutOff || waited) ? this.lastSession(taskId, runId, seat) : null;
      const round = getRun(this.db, runId)?.round ?? 1;
      /** Writes TASK.md with the notes this session hasn't had; a fresh session hasn't had any. Returns them. */
      const writeTask = (fresh: boolean): string | null => {
        const notes = notesForRun(noteRows(this.db, taskId, seat), fresh);
        const feedback = [notesText(notes), refused && refusedText(refused.error)].filter(Boolean).join("\n\n") || null;
        writeRoundtableFile(wt.path, "TASK.md", taskMarkdown(task, { seat, branch: wt.branch, round, maxRounds: table.maxRounds, feedback, interrupted: cutOff, takenOver: entry.goesOn === "taken-over", leftOut: leftOutFiles(wt.path), guides: seat === "claude" && !table.claudeProject ? projectGuides(wt.path) : [] }));
        tellRun(this.db, runId, notes);
        return feedback;
      };
      let feedback = writeTask(resumeId === null);
      writeRoundtableFile(wt.path, "CONTEXT.md", await buildContext(this.db, tableId, taskId));
      this.log(entry, { kind: "status", text: "Wrote .roundtable/TASK.md and CONTEXT.md." });

      const own = seat === "claude" && !table.claudeProject ? projectSettings(wt.path) : [];
      if (own.length > 0) this.log(entry, { kind: "status", text: `This project has Claude Code settings of its own (${own.join(", ")}). Their hooks, MCP servers and permissions stay off, because they can start programs without asking. If you trust the project and Claude needs them, turn on Claude's project settings in Table settings.` });

      const cmd = driver.find();
      if (!cmd) throw new Error(`${driver.name} isn't installed, or Roundtable can't find it. Check the setup list on the welcome page.`);
      const settings = { ...this.tableSettings(tableId), env: { ...(await seatGitEnv(wt.path)), [RUN_MARK]: runMark(runId, wt.path) } };
      await noteStash(wt.path, writeRoundtableFile);
      driver.prepare(wt.path, { checkCommand: settings.checkCommand });
      if (resumeId) {
        const what = cutOff ? 'with "You were interrupted"' : waited ? "with the files it waited for" : "with the check's feedback";
        this.log(entry, { kind: "status", text: `Resuming the seat's last session ${what}.` });
      } else if (cutOff) {
        this.log(entry, { kind: "status", text: "No session to resume, so the seat starts a fresh one in the same worktree. TASK.md says it was interrupted." });
      }
      const runSeat = (o: RunArgs) =>
        watchSettings(wt.path, driver.name, (text) => this.log(entry, { kind: "error", text }), () => this.runSeat(entry, driver, cmd, wt.path, o));
      const ignoredBefore = await ignoredFiles(wt.path);
      const startedAt = Date.now();
      let outcome = await runSeat({ ...settings, resumeId, model: entry.model, effort: entry.effort });
      if (entry.stopped) return this.endStopped(entry);
      if ((entry.model || entry.effort) && Date.now() - startedAt < 90_000 && !(outcome.exitCode === 0 && outcome.parser.result?.ok)) {
        const said = `${outcome.stderrTail} ${outcome.parser.result?.text ?? ""}`;
        if (modelRefused(said)) {
          // The CLI doesn't know this model or effort (an older CLI, another plan): run again with its own defaults.
          // Don't pick that model again: this account's plan doesn't have it (a free agy plan has Hydrogen only).
          const modelGone = entry.model !== null && !/effort/i.test(said);
          if (modelGone && entry.model) noteRefusedModel(seat, entry.model);
          const onTask = getTask(this.db, taskId)?.model === entry.model;
          const yours = modelGone && (onTask || table.seats.find((s) => s.seat === seat)?.model === entry.model);
          const text = yours && entry.model
            ? `${driver.name} runs again with its own defaults, because it refused ${refusedAdvice(seat, entry.model, onTask)}`
            : `${driver.name} refused the model or effort Roundtable picked, so it runs again with its own defaults.${modelGone ? ` Roundtable won't pick ${entry.model} for ${driver.name} again until it restarts.` : ""}`;
          this.log(entry, { kind: "status", text });
          entry.model = null;
          entry.effort = null;
          setRunModel(this.db, runId, { model: null, effort: null, routeWhy: "The CLI refused the picked model, so it ran with its own defaults." });
          outcome = await runSeat({ ...settings, resumeId, model: null, effort: null });
          if (entry.stopped) return this.endStopped(entry);
        }
      }
      const saidWhy = [outcome.stderrTail, outcome.parser.result?.ok ? "" : outcome.parser.result?.text].filter(Boolean).join(" \n");
      if (resumeId && !(outcome.exitCode === 0 && outcome.parser.result?.ok) && sessionGone({ said: saidWhy, opened: entry.opened, worked: entry.worked, limit: isLimitText(limitEvidence(seat, outcome.parser.result, `${outcome.limitLine} \n${outcome.stderrTail}`)), ended: entry.wakeStalled })) {
        // The session is gone (cleaned up, another computer): start fresh, the feedback is in TASK.md.
        const kept = cutOff ? "TASK.md says it was interrupted" : "The feedback is in TASK.md";
        feedback = writeTask(true);
        this.log(entry, { kind: "status", text: `Couldn't resume the last session, so the seat starts a fresh one. ${kept}.` });
        outcome = await runSeat({ ...settings, resumeId: null, model: entry.model, effort: entry.effort });
        if (entry.stopped) return this.endStopped(entry);
      }
      const { exitCode, parser, stderrTail, limitLine } = outcome;
      await this.settle(entry, seat, task, wt, { exitCode, result: parser.result, lastText: parser.lastText, stderrTail, limitLine, elapsedMs: Date.now() - startedAt }, feedback, ignoredBefore);
    } catch (err) {
      if (entry.stopped) this.endStopped(entry);
      else {
        const problem = savingProblem(err);
        this.fail(entry, problem ? `${problem} What this run did is safe in the task's folder. Press Retry to go on.` : err instanceof Error ? err.message : String(err));
        this.saver.save(() => this.endFailed(entry));
        await this.saver.idle();
        this.afterWakeFailure(entry);
      }
    } finally {
      entry.stall?.clear();
      await this.saver.idle();
      this.active.delete(taskId);
      this.flushPublish(entry);
      this.tasksChanged(tableId);
      if (entry.resumeAfter) this.resumeLater(entry, entry.resumeAfter);
    }
  }

  /** The seat's program has ended: commits its work, notes what it did, and moves the task on. */
  private async settle(entry: Active, seat: StartableSeat, task: TaskInfo, wt: { path: string; branch: string; startPoint: string }, ended: EndedSeat, feedback: string | null, ignoredBefore: string[]): Promise<void> {
    const { taskId, tableId, runId } = entry;
    const driver = this.drivers[seat];
    const { exitCode, result, lastText, stderrTail, limitLine } = ended;

    if (result && result.denied.length > 0) {
      const names = [...new Set(result.deniedWhat ?? result.denied)];
      this.log(entry, { kind: "status", text: `Not allowed: ${names.slice(0, 5).join(", ")}${names.length > 5 ? `, and ${names.length - 5} more` : ""}. Seats may read and edit the files in their folder and run git, npm, node and the check command.` });
    }
    const taken = await stashProblem(wt.path, writeRoundtableFile);
    if (taken) {
      const finished = exitCode === 0 && result?.ok === true;
      setCommitError(this.db, runId, taken);
      endRun(this.db, runId, { status: finished ? "finished" : "failed", exitCode, summary: result?.text ? clip(redactSecrets(result.text), 4000) : null });
      this.fail(entry, `Nothing was committed, checked or pushed. ${taken}`);
      moveTaskIf(this.db, taskId, "working", "needs_you");
      return;
    }
    const commit = await commitLeftovers(wt.path, `rt(${seat}): ${task.title}`, wt.branch);
    // A conflict fix that left markers behind isn't finished, whatever the seat says:
    // it is never checked or pushed (that only cost a Chair check and pushed nothing).
    const mergeLeft = !commit.committed && commit.reason === "failed" ? (commit.conflicts ?? []) : [];
    // The seat may have committed the merge itself, markers and all.
    const asked = mergeLeft.length === 0 ? conflictFiles(feedback) : [];
    const start = runBaseSha(this.db, runId);
    const committedLeft = asked.length > 0 ? await filesWithMarkers(wt.path, [...asked, ...lastConflicts(wt.path)], [wt.startPoint], start ? [start] : []) : [];
    const kept = commit.committed || commit.reason === "clean" ? await keepHistory(wt.path, wt.startPoint, taskBaseShas(this.db, taskId), `rt(${seat}): ${task.title}`) : null;
    if (kept) this.log(entry, { kind: "status", text: kept });
    if (commit.moved) this.log(entry, { kind: "status", text: commit.moved });
    if (commit.committed) this.log(entry, { kind: "status", text: `Committed the leftover changes (${commit.sha}).` });
    if (commit.leftOut) this.log(entry, { kind: "status", text: `Left ${commit.leftOut.join(", ")} out of the commit: .env files stay on this computer, and the pull request doesn't have them.` });
    if (commit.packages) this.log(entry, { kind: "status", text: `Left ${commit.packages.join(", ")} out of the commit: installed packages don't belong in one. Add node_modules to .gitignore.` });
    if (commit.reserved) this.log(entry, { kind: "status", text: `Left ${commit.reserved.join(", ")} out of the commit: Windows reserves that name, so git can't save the file.` });
    const refusedNow = !commit.committed && commit.reason === "failed" && mergeLeft.length === 0 ? commit.error : null;
    if (refusedNow === null && mergeLeft.length === 0) clearCommitErrors(this.db, taskId);
    const hidden = await noteLeftOut(wt.path, ignoredBefore);
    if (hidden.length > 0) this.log(entry, { kind: "status", text: `Not in the commit, because .gitignore skips ${hidden.length === 1 ? "it" : "them"}: ${fileList(hidden)}. If the project needs ${hidden.length === 1 ? "it" : "them"}, send feedback to move ${hidden.length === 1 ? "it" : "them"} or to change .gitignore.` });
    const finished = exitCode === 0 && result?.ok === true;
    const { files, more } = await this.recordChanges(entry, wt.path, wt.branch, wt.startPoint, refusedNow !== null);
    await this.recordStats(entry, wt.path, wt.startPoint, result, ended.elapsedMs);
    if (entry.stopped) {
      // Stop came while the work was being saved: it is kept, and nothing is checked or sent on.
      if (refusedNow !== null) setCommitError(this.db, runId, refusedNow);
      return this.endStopped(entry);
    }
    // A run that broke off (out of usage, a crash) says nothing about the conflict: it fails like any other, below.
    if (finished && (mergeLeft.length > 0 || committedLeft.length > 0)) {
      const left = (!commit.committed && commit.reason === "failed" && commit.unsettled) || unsettledText({ markers: committedLeft, undecided: [] }) || "";
      this.conflictLeft(entry, task, driver.name, left, mergeLeft.length > 0, await mergesOwnBranch(wt.path, wt.branch), exitCode, result.text);
      return;
    }

    // The shared note (A9): the seat's own "For the team" block, or, when a run that
    // finished left none, a plain one built from what it changed, so the others still hear about it.
    const said = extractForTheTeam(result?.text || lastText || "");
    const note = said ?? (finished ? fallbackNote(task.title, wt.branch, files.map((f) => f.path), more) : null);
    if (note && getRun(this.db, runId)?.note) {
      // Saved before a restart cut this off.
    } else if (note) {
      addNote(this.db, { tableId, taskId, runId, seat, text: note });
      this.log(entry, { kind: "note", text: note });
      if (!said) this.log(entry, { kind: "status", text: 'No "For the team" note in the reply, so Roundtable wrote a short one from the files it changed.' });
      this.bus.publish({ type: "notes", tableId });
    } else {
      this.log(entry, { kind: "status", text: 'No "For the team" note in the reply, so no shared note was saved.' });
    }

    const summary = result?.text ? clip(redactSecrets(result.text), 4000) : null;
    if (exitCode === 0 && result?.ok && refusedNow !== null) {
      this.commitRefused(entry, refusedNow, { ran: true, exitCode, summary });
    } else if (exitCode === 0 && result?.ok) {
      endRun(this.db, runId, { status: "finished", exitCode, summary });
      clearLimitStops(this.db, taskId);
      // Working → Checking (A7): the check loop takes it from here, or you are the check.
      const went = this.finished(taskId, runId);
      if (went === "needs_you") this.log(entry, { kind: "status", text: "Finished. The task waits in Needs you: look over the changes." });
    } else {
      const said = result && !result.ok && result.text ? ` It said: ${clip(redactSecrets(result.text), 400)}` : "";
      const tail = !result && stderrTail ? ` Last output: ${stderrTail}` : "";
      const why = !result
        ? `${driver.name} ended without finishing (exit code ${exitCode ?? "none"}).${tail}`
        : result.ok
          ? `${driver.name} exited with code ${exitCode ?? "none"}.`
          : `${driver.name} reported an error${failWord(result.subtype)}.${said}`;
      this.fail(entry, why);
      if (refusedNow !== null) {
        setCommitError(this.db, runId, refusedNow);
        this.fail(entry, `Git refused to commit what it left, so that is only in ${wt.path}: ${refusedNow}`);
      } else if (mergeLeft.length > 0) setCommitError(this.db, runId, `Conflict markers are still in ${mergeLeft.slice(0, 10).join(", ")}, so the merge isn't done.`);
      endRun(this.db, runId, { status: "failed", exitCode, summary });
      moveTaskIf(this.db, taskId, "working", "failed");
      const hitLimit = this.checkLimit(entry, seat, limitEvidence(seat, result, `${limitLine} \n${stderrTail}`));
      this.afterWakeFailure(entry);
      // A sleep that cut a run off says nothing about its model.
      if (hitLimit || (!entry.wakeStalled && !entry.resumeAfter)) recordOutcome(this.db, runId, hitLimit ? "limit" : "fail_run");
    }
  }

  /** Picks a run up again once it has fully ended, unless you did something with the task meanwhile. */
  private resumeLater(entry: Active, o: { why: Interruption; waitMs: number }): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.pickups.delete(entry.taskId);
      try {
        this.waiting.delete(entry.taskId);
        if (o.waitMs > 0 && (getTask(this.db, entry.taskId)?.runId !== entry.runId || !this.resumable(entry.taskId, "restart").resume)) return;
        this.resumer(entry.taskId, o.why);
      } catch (err) {
        console.error("Couldn't resume an interrupted run:", err instanceof Error ? err.message : err);
      } finally {
        if (!this.active.has(entry.taskId)) this.tasksChanged(entry.tableId);
      }
    }, o.waitMs);
    this.timers.add(timer);
  }

  /**
   * Work an earlier run left that git refused to commit: try again before the seat
   * starts, so it lands even when only the cause was fixed. Returns git's reason when
   * it still says no, null when there is nothing left to commit.
   */
  private async commitEarlier(entry: Active, task: TaskInfo, worktree: string): Promise<{ error: string; setup: boolean } | null> {
    if (!uncommittedRun(this.db, entry.taskId)) return null;
    const commit = await commitLeftovers(worktree, `rt(${task.seat ?? "claude"}): ${task.title}`, taskWorktree(this.db, entry.taskId).branch);
    if (!commit.committed && commit.reason === "failed") return commit.conflicts ? null : { error: commit.error, setup: commit.setup === true };
    clearCommitErrors(this.db, entry.taskId);
    if (commit.committed) this.log(entry, { kind: "status", text: `Committed what the last run left (${commit.sha}).` });
    return null;
  }

  /**
   * Git won't commit the seat's work (a hook, signing, no name and email). A check would
   * test files the pull request lacks, so the task waits in Needs you with git's reason.
   */
  private commitRefused(entry: Active, why: string, o: { ran: boolean; exitCode?: number | null; summary?: string | null }): void {
    const { taskId, runId } = entry;
    setCommitError(this.db, runId, why);
    endRun(this.db, runId, { status: o.ran ? "finished" : "failed", exitCode: o.exitCode ?? null, summary: o.summary ?? null });
    const what = o.ran ? "the finished work" : "the work from the last run";
    this.fail(entry, `Git refused to commit ${what}, so nothing was checked or pushed. It is safe in ${taskWorktree(this.db, taskId).path ?? "the task's folder"}. Fix the cause, then press "Commit and check". Git said: ${why}`);
    moveTaskIf(this.db, taskId, "working", "needs_you");
  }

  /**
   * Commits work that git refused before, for Approve and "Commit and check". Does
   * nothing when all of it is committed; throws with git's reason when it still says no.
   */
  async commitHeldBack(taskId: number): Promise<void> {
    const held = uncommittedRun(this.db, taskId);
    const task = getTask(this.db, taskId);
    if (!held || !task) return;
    const line = { taskId, tableId: task.tableId, runId: held.id };
    const { path: worktree, branch } = taskWorktree(this.db, taskId);
    if (!worktree || !branch || !existsSync(worktree)) throw new RunError("The task's folder is gone, so its work can't be committed. Start the task again.", 409);
    const commit = await commitLeftovers(worktree, `rt(${held.seat}): ${task.title}`, branch);
    if (!commit.committed && commit.reason === "failed") {
      setCommitError(this.db, held.id, commit.error);
      this.log(line, { kind: "error", text: `Git still refuses to commit the work: ${commit.error}` });
      throw new RunError(`Git still refuses to commit the work. It said: ${commit.error}`, 409);
    }
    clearCommitErrors(this.db, taskId);
    this.log(line, { kind: "status", text: commit.committed ? `Committed the work (${commit.sha}).` : "The work is committed." });
    const base = runBaseSha(this.db, held.id);
    const head = await headSha(worktree);
    const table = tableFor(this.db, task);
    if (base && head && table) setRunChanges(this.db, held.id, { headSha: head, ...(await changedFiles(worktree, base, head, await baseRef(worktree, table.baseBranch))) });
  }

  /**
   * A conflict fix ended with something not settled (`left` says what). Nothing is checked or
   * pushed. With the merge still open and a PR to watch, the task goes back to Review,
   * where the next look at the PR sends it back for the next try (or leaves it to you
   * after MAX_CONFLICT_FIXES). A conflict GitHub doesn't show (`unseen`), markers that were
   * committed, or a task with no PR, wait in Needs you: pushing that would put the markers on GitHub.
   */
  private conflictLeft(entry: Active, task: TaskInfo, seatName: string, left: string, mergeOpen: boolean, unseen: boolean, exitCode: number | null, text: string | null): void {
    const { taskId, runId } = entry;
    const summary = text ? clip(redactSecrets(text), 4000) : null;
    endRun(this.db, runId, { status: "failed", exitCode, summary });
    recordOutcome(this.db, runId, "fail_run");
    if (mergeOpen && !unseen && task.prUrl && moveTaskIf(this.db, taskId, "working", "review")) {
      const tries = conflictTries(this.db, taskId);
      const next =
        tries < MAX_CONFLICT_FIXES
          ? `Roundtable sends it back for try ${tries + 1} of ${MAX_CONFLICT_FIXES} at its next look at the pull request (within a minute).`
          : `That was try ${tries} of ${MAX_CONFLICT_FIXES}, so it waits for you: fix it on GitHub, or send feedback.`;
      this.fail(entry, `${seatName} finished, but ${left}, so the merge isn't done. Nothing was checked or pushed, and the pull request is as it was. ${next}`);
      if (tries >= MAX_CONFLICT_FIXES) {
        this.bus.publish({ type: "waits", tableId: task.tableId, taskId, text: `The pull request still conflicts with the base branch after ${tries} tries to fix it (${left}). Fix it on GitHub, or send feedback in Roundtable.` });
      }
      return;
    }
    // The unfinished merge is uncommitted work too: Approve has to commit it first, and can't while markers are left.
    if (mergeOpen) setCommitError(this.db, runId, `${left.charAt(0).toUpperCase()}${left.slice(1)}, so the merge isn't done.`);
    const how = mergeOpen ? "the merge isn't done" : "they were committed with the markers in";
    this.fail(entry, `${seatName} finished, but ${left}, so ${how}. Nothing was checked or pushed. Send feedback to try again${task.prUrl ? ", or fix it on GitHub" : ""}.`);
    moveTaskIf(this.db, taskId, "working", "needs_you");
  }

  /**
   * A run failed. If the computer slept while it was going and it died soon after
   * the wake, or went quiet, mark it to be resumed (A13). Never throws.
   */
  private afterWakeFailure(entry: Active): void {
    try {
      this.wakeLook();
      const sleptThrough = entry.slept;
      // A pickup that fails too: the internet may not be back yet, so the next one waits a little.
      const pickup = entry.interrupted === "wake" && this.lastWakeAt > 0;
      if (!entry.wakeStalled && !sleptThrough && !pickup) return;
      const reason: ResumeReason = entry.wakeStalled ? "wake-stalled" : "wake-failed";
      const decision = this.resumable(entry.taskId, reason, Date.now() - this.lastWakeAt, entry.stopped);
      if (decision.resume) {
        const waitMs = sleptThrough || entry.wakeStalled ? 0 : (this.opts.pickupWaitMs ?? DEFAULT_PICKUP_WAIT_MS);
        entry.resumeAfter = { why: "wake", waitMs };
        this.pickups.add(entry.taskId);
        if (waitMs > 0) this.waiting.set(entry.taskId, String(entry.runId));
        const text = waitMs === 0 ? "The computer slept during this run, so Roundtable picks it back up in a new run." : "This failed soon after the computer woke up, maybe because the internet isn't back yet. Roundtable waits a minute and tries once more.";
        this.log(entry, { kind: "status", text });
      } else {
        this.log(entry, { kind: "status", text: `${pickup ? "This picked up a run the computer slept through" : "The computer slept during this run"}. Not picking it back up: ${decision.why}.` });
      }
    } catch (err) {
      console.error("Couldn't check whether to resume a run:", err instanceof Error ? err.message : err);
    }
  }

  /** Adds a line to a run that has already ended (recover/resume), and tells the page. */
  private note(r: RecoveredRun, text: string): void {
    addRunEvent(this.db, r.runId, { kind: "status", text });
    this.bus.publish({ type: "run", tableId: r.tableId, taskId: r.taskId, runId: r.runId });
  }

  /** A failed run that hit its usage limit: the limit hook takes it from here. Never throws. True = it was a limit. */
  private checkLimit(entry: Active, seat: SeatId, text: string): boolean {
    if (!this.limitHook) return false;
    try {
      const line = this.limitHook(entry.taskId, seat, text);
      if (line) this.log(entry, { kind: "status", text: line });
      return line !== null;
    } catch (err) {
      console.error("Usage limit hook failed:", err instanceof Error ? err.message : err);
      return false;
    }
  }

  /** Saves what the run used (tokens, turns, time) and how many lines it changed. Never throws. */
  private async recordStats(entry: Active, worktree: string, startPoint: string, result: SeatResult | null, elapsedMs: number): Promise<void> {
    try {
      const head = await headSha(worktree);
      const base = runBaseSha(this.db, entry.runId);
      const lines = base && head ? await lineCounts(worktree, base, head, startPoint) : null;
      setRunStats(this.db, entry.runId, {
        usage: result?.usage ?? null,
        turns: result?.turns ?? null,
        durationMs: result?.durationMs ?? elapsedMs,
        linesAdded: lines?.added ?? null,
        linesRemoved: lines?.removed ?? null,
      });
    } catch (err) {
      console.error("Couldn't save the run's stats:", err instanceof Error ? err.message : err);
    }
  }

  /** Logs an error and saves it on the run, so the drawer can show it after a reload. */
  private fail(entry: Active, text: string): void {
    this.saver.save(() => addRunError(this.db, entry.runId, text));
    this.log(entry, { kind: "error", text });
  }

  /** Saves which files the run changed, and logs the commit count. */
  private async recordChanges(entry: Active, worktree: string, branch: string, startPoint: string, uncommitted = false): Promise<{ files: ChangedFile[]; more: number }> {
    const head = await headSha(worktree);
    const base = runBaseSha(this.db, entry.runId);
    const changes = base && head ? await changedFiles(worktree, base, uncommitted ? null : head, startPoint) : { files: [], more: 0 };
    setRunChanges(this.db, entry.runId, { headSha: head, ...changes });
    const total = changes.files.length + changes.more;
    const ahead = await commitsAhead(worktree, startPoint);
    const commits = ahead === null ? "" : ` ${branch} has ${ahead === 0 ? "no new commits" : ahead === 1 ? "1 new commit" : `${ahead} new commits`}.`;
    const changed = total === 0 ? "This run changed no files." : `This run changed ${total === 1 ? "1 file" : `${total} files`}.`;
    this.log(entry, { kind: "status", text: `${changed}${commits}` });
    return changes;
  }

  /** Runs the seat's program to its end, ends what it left running, and waits until all it said is saved. */
  private async runSeat(entry: Active, driver: SeatDriver, cmd: SeatCommand, cwd: string, settings: RunArgs): Promise<SeatOutcome> {
    entry.program = { pid: 0, from: Date.now(), folder: cwd, mark: runMark(entry.runId, cwd), family: () => [] };
    const outcome = await this.startSeat(entry, driver, cmd, cwd, settings);
    const left = await endLeftRunning({ ...entry.program, known: entry.program.family(), to: Date.now() });
    if (left.length > 0) this.log(entry, { kind: "status", text: `Ended what ${driver.name} left running: ${left.slice(0, 3).map((p) => clip(p.command ?? `process ${p.pid}`, 120)).join(", ")}${left.length > 3 ? `, and ${left.length - 3} more` : ""}.` });
    entry.program = null;
    await this.saver.idle();
    return outcome;
  }

  /** Spawns the seat's program, streams its output into the log, and resolves with its exit code. */
  private startSeat(
    entry: Active,
    driver: SeatDriver,
    cmd: SeatCommand,
    cwd: string,
    settings: RunArgs,
  ): Promise<SeatOutcome> {
    const parser = driver.parser();
    const lastErr: string[] = [];
    let limitLine = "";
    return new Promise((done) => {
      const resolve = (exitCode: number | null) => done({ exitCode, parser, stderrTail: clip(redactSecrets(lastErr.join(" ")), 400), limitLine });
      let child: ChildProcess;
      try {
        child = driver.spawn(cmd, driver.args(settings), cwd, { env: settings.env });
      } catch (err) {
        this.fail(entry, `Couldn't start ${driver.name}: ${(err as Error).message}`);
        resolve(null);
        return;
      }
      entry.child = child;
      entry.quiet = false;
      // These say how this program is doing, not one before it.
      entry.opened = false;
      entry.worked = false;
      entry.toolsOpen = 0;
      entry.wakeStalled = false;
      const { pid } = child;
      if (pid !== undefined) {
        if (entry.program) Object.assign(entry.program, { pid, family: watchFamily(pid, entry.program.from, LOOK_EVERY.seat) });
        const at = new Date().toISOString();
        this.saver.save(() => setRunPid(this.db, entry.runId, pid, at));
      }
      const take = (events: RunEventData[]) => {
        entry.quiet = false;
        for (const e of events) {
          if (e.kind === "session") this.saver.save(() => setRunSession(this.db, entry.runId, e.sessionId));
          if (e.kind === "session") entry.opened = true;
          if (e.kind === "tool") {
            entry.toolsOpen++;
            entry.worked = true;
          }
          else if (e.kind === "tool_result") entry.toolsOpen = Math.max(0, entry.toolsOpen - 1);
          this.log(entry, e);
          if (e.kind === "rate_limit") this.bus.publish({ type: "usage" });
        }
      };
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => take(parser.push(chunk)));

      const errLines = new LineSplitter();
      const secretLines = new SecretLines();
      let errCount = 0;
      const takeErr = (lines: string[]) => {
        for (const l of lines) {
          const text = secretLines.hide(l);
          const line = text?.trim().slice(0, 2_000);
          if (!text || !line) continue;
          lastErr.push(line);
          if (lastErr.length > 3) lastErr.shift();
          if (isLimitText(line)) limitLine = line;
          if (errCount++ >= MAX_STDERR_LINES) continue;
          this.log(entry, { kind: "stderr", text: clip(text, 600) });
        }
      };
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        entry.quiet = false;
        takeErr(errLines.push(chunk));
      });

      let settled = false;
      child.on("error", (err) => {
        this.fail(entry, `${driver.name} failed to run: ${err.message}`);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      });
      entry.ending = watchEnd(child, (code, leftBehind) => {
        take(parser.end());
        takeErr(errLines.end());
        this.saver.save(() => setRunPid(this.db, entry.runId, null));
        entry.child = null;
        if (leftBehind && !entry.stopped && !entry.wakeStalled) this.log(entry, { kind: "status", text: `A program ${driver.name} started was still running. Roundtable ended it and goes on.` });
        if (!settled) {
          settled = true;
          resolve(code);
        }
      });
      // Stop was pressed while it was starting.
      if (entry.stopped) entry.ending.stop();
    });
  }

  private endFailed(entry: Active): void {
    endRun(this.db, entry.runId, { status: "failed" });
    moveTaskIf(this.db, entry.taskId, "working", "failed");
  }

  private endStopped(entry: Active): void {
    this.saver.save(() => {
      endRun(this.db, entry.runId, { status: "stopped" });
      moveTaskIf(this.db, entry.taskId, "working", "failed");
    });
    this.log(entry, { kind: "status", text: STOPPED_TEXT });
  }

  /** The session id of the task's latest earlier run by this seat (to resume it). */
  private lastSession(taskId: number, runId: number, seat: SeatId): string | null {
    const row = this.db
      .prepare("SELECT session_id FROM runs WHERE task_id = ? AND id <> ? AND seat = ? AND session_id IS NOT NULL ORDER BY id DESC LIMIT 1")
      .get(taskId, runId, seat) as { session_id: string } | undefined;
    return row?.session_id ?? null;
  }

  /** The table's check command, and its "skip all permission prompts" opt-in (A14 rule 5; only agy reads it so far). */
  private tableSettings(tableId: number): { checkCommand: string | null; skipPermissions: boolean; claudeProject: boolean } {
    const row = this.db.prepare("SELECT check_command, skip_permissions, claude_project FROM tables WHERE id = ?").get(tableId) as
      | { check_command: string | null; skip_permissions: number; claude_project: number }
      | undefined;
    return { checkCommand: row?.check_command ?? null, skipPermissions: row?.skip_permissions === 1, claudeProject: row?.claude_project === 1 };
  }

  /** Git setup for one table runs one at a time (worktree add takes repo-wide locks). */
  withTableLock<T>(tableId: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.tableLocks.get(tableId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.tableLocks.set(
      tableId,
      next.catch(() => undefined),
    );
    return next;
  }

  private log(entry: LogTarget, event: RunEventData): void {
    this.saver.save(() => {
      addRunEvent(this.db, entry.runId, event);
      this.schedulePublish(entry);
    });
  }

  /** Many events can arrive at once; the page hears about them in small batches. */
  private schedulePublish(entry: LogTarget): void {
    if (this.publishTimers.has(entry.runId)) return;
    const timer = setTimeout(() => {
      this.publishTimers.delete(entry.runId);
      this.bus.publish({ type: "run", tableId: entry.tableId, taskId: entry.taskId, runId: entry.runId });
    }, this.opts.publishDelayMs ?? 100);
    this.publishTimers.set(entry.runId, timer);
  }

  private flushPublish(entry: Active): void {
    const timer = this.publishTimers.get(entry.runId);
    if (timer) clearTimeout(timer);
    this.publishTimers.delete(entry.runId);
    this.bus.publish({ type: "run", tableId: entry.tableId, taskId: entry.taskId, runId: entry.runId });
  }

  private tasksChanged(tableId: number): void {
    this.bus.publish({ type: "tasks", tableId });
  }
}
