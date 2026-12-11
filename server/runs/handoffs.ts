// Seats Roundtable can't drive (A5, A7): the Gemini app and ChatGPT (handoff),
// and the Antigravity app (hands-on). Starting one makes the task's worktree and
// puts the task in Working, "waiting for you". There is no process: the run
// stays `running` until the user pastes the answer back (handoff) or the
// work shows up as commits (hands-on). Because it has no process, a restart
// loses nothing, and these runs don't count as `running` on a task card.
import type { Database } from "better-sqlite3";
import {
  SEAT_INFO,
  HANDOFF_URLS,
  type HandoffResponse,
  type OpenAppResponse,
  type RunEventData,
  type RunInfo,
  type SeatId,
  type TaskInfo,
} from "../../shared/types.js";
import {
  addNote,
  addRunError,
  addRunEvent,
  createRun,
  endRun,
  getRun,
  latestNotes,
  moveTaskIf,
  runBaseSha,
  setRunChanges,
  setRunWorktree,
  setTaskWorktree,
  taskWorktree,
  waitingRunFor,
  waitingRuns,
} from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask, listTasks } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { changedFiles, commitLeftovers, headSha, prepareWorktree, writeRoundtableFile } from "../git/worktrees.js";
import { openInAntigravity, quietStep, type QuietState } from "../seats/agyApp.js";
import { clip, extractForTheTeam } from "../seats/claude-stream.js";
import { buildHandoffPrompt, taskFiles } from "../seats/handoff.js";
import { redactSecrets } from "../secrets.js";
import { RunError, checkStart, type RunManager } from "./manager.js";
import { contextMarkdown, taskMarkdown } from "./task-files.js";

/** The biggest answer that can be pasted back (characters). */
export const MAX_PASTE = 200_000;

export type HandoffManagerOptions = {
  dataDir: string;
  /** How long a hands-on branch must stay unchanged before the run counts as finished (ms). Default 5 minutes. */
  quietMs?: number;
  /** How often the branches are looked at (ms). */
  pollMs?: number;
  /** Opens a folder in the Antigravity app. Tests swap in a fake. */
  openApp?: (folder: string) => Promise<OpenAppResponse>;
};

export class HandoffManager {
  /** Worktree set-up in flight, per task. */
  private readonly preparing = new Map<number, Promise<void>>();
  private readonly quiet = new Map<number, QuietState>();
  private readonly finishing = new Set<number>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    private readonly runs: RunManager,
    private readonly opts: HandoffManagerOptions,
  ) {}

  /** Is a task of a seat Roundtable doesn't drive waiting for the user? */
  isWaiting(taskId: number): boolean {
    return waitingRunFor(this.db, taskId) !== null;
  }

  /** Whenever the worktree set-up for a task has finished (tests). */
  async whenReady(taskId: number): Promise<void> {
    await this.preparing.get(taskId);
  }

  /** Moves the task to Working and makes its worktree in the background. The page then shows what the user must do. */
  start(taskId: number, pickedSeat?: SeatId): { task: TaskInfo; run: RunInfo } {
    if (this.runs.isActive(taskId) || this.preparing.has(taskId)) throw new RunError("This task is already running", 409);
    const { task, seat } = checkStart(this.db, taskId, pickedSeat);
    if (SEAT_INFO[seat].mode === "automatic") throw new RunError(`${SEAT_INFO[seat].name} runs by itself; Start works through the run manager.`, 400);

    const run = this.db.transaction(() => {
      // An earlier handoff run nobody answered (the task was moved by hand) is over.
      this.db.prepare("UPDATE runs SET status = 'stopped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE task_id = ? AND status = 'running'").run(taskId);
      this.db
        .prepare("UPDATE tasks SET seat = ?, state = 'working', chair_fills = 0, queued = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
        .run(seat, taskId);
      return createRun(this.db, { taskId, seat, round: Math.max(1, task.round) });
    })();

    this.log(run, task.tableId, { kind: "status", text: `Starting ${SEAT_INFO[seat].name}.` });
    const prep = this.prepare(run, task.tableId, seat).finally(() => {
      if (this.preparing.get(taskId) === prep) this.preparing.delete(taskId);
    });
    this.preparing.set(taskId, prep);
    this.tasksChanged(task.tableId);
    const fresh = getTask(this.db, taskId);
    if (!fresh) throw new RunError("No such task", 404);
    return { task: fresh, run };
  }

  /** The copy-ready prompt of a handoff task that is waiting for its answer. */
  async handoff(taskId: number): Promise<HandoffResponse> {
    await this.preparing.get(taskId);
    const { task, run, worktree } = this.waiting(taskId, "handoff");
    const table = getTable(this.db, task.tableId);
    if (!table) throw new RunError("No such table", 404);
    const busy = listTasks(this.db, task.tableId).filter((t) => t.state === "working");
    const context = contextMarkdown({ table, taskId, notes: latestNotes(this.db, task.tableId), busy });
    const files = await taskFiles(worktree, task);
    const prompt = buildHandoffPrompt({ seat: run.seat, task, context, files, projectName: table.name });
    return { seat: run.seat, prompt, files: files.map((f) => f.path), openUrl: HANDOFF_URLS[run.seat] ?? null, answered: false };
  }

  /** The pasted answer: saved as a file and a note, and the task goes to Needs you (until the check loop, Step 9). */
  paste(taskId: number, text: string): { task: TaskInfo; run: RunInfo } {
    const answer = text.trim();
    if (!answer) throw new RunError("Paste the answer first", 400);
    if (answer.length > MAX_PASTE) throw new RunError(`That answer is too long (over ${MAX_PASTE.toLocaleString("en")} characters). Paste the part that matters.`, 400);
    const { task, run, worktree } = this.waiting(taskId, "handoff");
    const clean = redactSecrets(answer);

    const rel = `results/run-${run.id}.md`;
    writeRoundtableFile(worktree, rel, `# ${SEAT_INFO[run.seat].name}: answer for task ${task.id}, ${task.title}\n\n${clean}\n`);
    this.log(run, task.tableId, { kind: "status", text: `Saved the answer to .roundtable/${rel}.` });

    const note = extractForTheTeam(clean) || firstLines(clean, 5);
    addNote(this.db, { tableId: task.tableId, taskId, runId: run.id, seat: run.seat, text: clip(note, 1500) });
    this.log(run, task.tableId, { kind: "note", text: clip(note, 1500) });
    this.bus.publish({ type: "notes", tableId: task.tableId });

    endRun(this.db, run.id, { status: "finished", exitCode: 0, summary: clip(clean, 4000) });
    moveTaskIf(this.db, taskId, "working", "needs_you");
    this.log(run, task.tableId, { kind: "status", text: "Got the answer. The task waits in Needs you: look it over." });
    this.tasksChanged(task.tableId);
    return this.result(taskId, run.id);
  }

  /** "I'm done" for a hands-on task: commits what is left and finishes the run. */
  async finish(taskId: number): Promise<{ task: TaskInfo; run: RunInfo }> {
    await this.preparing.get(taskId);
    const { run, worktree } = this.waiting(taskId, "hands-on");
    await this.finishHandsOn(run, worktree, "You said you were done.");
    return this.result(taskId, run.id);
  }

  /** Opens the task's folder in the Antigravity app. The folder comes from the database, never from the page. */
  async openApp(taskId: number): Promise<OpenAppResponse> {
    await this.preparing.get(taskId);
    const { worktree } = this.waiting(taskId, "hands-on");
    return (this.opts.openApp ?? openInAntigravity)(worktree);
  }

  /** Cancels a waiting handoff or hands-on task. Returns false if nothing was waiting. */
  stop(taskId: number): boolean {
    const run = waitingRunFor(this.db, taskId);
    if (!run) return false;
    const task = getTask(this.db, taskId);
    endRun(this.db, run.id, { status: "stopped" });
    moveTaskIf(this.db, taskId, "working", "failed");
    this.quiet.delete(run.id);
    if (task) {
      this.log(run, task.tableId, { kind: "status", text: "Cancelled. The worktree keeps what was done; starting again works in the same folder." });
      this.tasksChanged(task.tableId);
    }
    return true;
  }

  /**
   * On startup: waiting runs have no process to lose, so they carry on. Only a
   * run cut off while its worktree was being made has nothing to wait in.
   */
  recover(): number {
    let n = 0;
    for (const run of waitingRuns(this.db)) {
      if (run.worktreePath) continue;
      const text = "Roundtable stopped while it was getting this task's folder ready. Start the task again.";
      addRunError(this.db, run.id, text);
      addRunEvent(this.db, run.id, { kind: "error", text });
      endRun(this.db, run.id, { status: "interrupted", error: text });
      moveTaskIf(this.db, run.taskId, "working", "failed");
      n++;
    }
    return n;
  }

  /** Starts looking at hands-on branches every `pollMs`. */
  watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.opts.pollMs ?? 30_000);
    this.timer.unref();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * One look at every waiting run (also called by tests with a fake clock).
   * Hands-on runs finish once their branch has new commits and stays quiet.
   * A run whose task was moved out of Working by hand is over.
   */
  async tick(now = Date.now()): Promise<void> {
    for (const run of waitingRuns(this.db)) {
      try {
        const task = getTask(this.db, run.taskId);
        if (!task || task.state !== "working") {
          endRun(this.db, run.id, { status: "stopped" });
          this.quiet.delete(run.id);
          continue;
        }
        if (SEAT_INFO[run.seat].mode !== "hands-on" || !run.worktreePath || this.preparing.has(run.taskId) || this.finishing.has(run.id)) continue;
        const head = await headSha(run.worktreePath);
        const base = runBaseSha(this.db, run.id);
        if (!head || !base || head === base) {
          this.quiet.delete(run.id);
          continue;
        }
        const step = quietStep(this.quiet.get(run.id), head, now, this.opts.quietMs ?? 5 * 60_000);
        this.quiet.set(run.id, step.next);
        if (step.done) await this.finishHandsOn(run, run.worktreePath, "New commits appeared and then stayed quiet.");
      } catch (err) {
        console.error(`Couldn't check the Antigravity app run ${run.id}:`, err instanceof Error ? err.message : err);
      }
    }
  }

  // ---- internals ----

  /** The waiting run of a task, with its worktree, or an error saying what is wrong. */
  private waiting(taskId: number, mode: "handoff" | "hands-on"): { task: TaskInfo; run: RunInfo; worktree: string } {
    const task = getTask(this.db, taskId);
    if (!task) throw new RunError("No such task", 404);
    const run = waitingRunFor(this.db, taskId);
    if (!run || task.state !== "working" || SEAT_INFO[run.seat].mode !== mode) {
      throw new RunError(mode === "handoff" ? "This task isn't waiting for a pasted answer. Start it first." : "This task isn't waiting for the Antigravity app. Start it first.", 409);
    }
    const worktree = run.worktreePath ?? taskWorktree(this.db, taskId).path;
    if (!worktree) throw new RunError("The task's folder isn't ready yet. Try again in a moment.", 409);
    return { task, run, worktree };
  }

  private result(taskId: number, runId: number): { task: TaskInfo; run: RunInfo } {
    const task = getTask(this.db, taskId);
    const run = getRun(this.db, runId);
    if (!task || !run) throw new RunError("No such task", 404);
    return { task, run };
  }

  private async prepare(run: RunInfo, tableId: number, seat: SeatId): Promise<void> {
    const taskId = run.taskId;
    try {
      const task = getTask(this.db, taskId);
      const table = getTable(this.db, tableId);
      if (!task || !table) throw new Error("The task or its table was deleted");
      this.log(run, tableId, { kind: "status", text: "Getting the worktree ready." });
      const wt = await this.runs.withTableLock(tableId, () =>
        prepareWorktree({
          repoPath: table.path,
          baseBranch: table.baseBranch,
          dataDir: this.opts.dataDir,
          tableId,
          taskId,
          title: task.title,
          existing: taskWorktree(this.db, taskId),
        }),
      );
      for (const note of wt.notes) this.log(run, tableId, { kind: "status", text: note });
      setTaskWorktree(this.db, taskId, wt.path, wt.branch);
      setRunWorktree(this.db, run.id, { path: wt.path, branch: wt.branch, baseSha: await headSha(wt.path) });

      if (SEAT_INFO[seat].mode === "hands-on") {
        // The Antigravity app's own agent can read these two files, like the automatic seats do.
        writeRoundtableFile(wt.path, "TASK.md", taskMarkdown(task, { seat, branch: wt.branch, round: run.round, maxRounds: table.maxRounds }));
        const busy = listTasks(this.db, tableId).filter((t) => t.state === "working");
        writeRoundtableFile(wt.path, "CONTEXT.md", contextMarkdown({ table, taskId, notes: latestNotes(this.db, tableId), busy }));
        this.log(run, tableId, { kind: "status", text: "Wrote .roundtable/TASK.md and CONTEXT.md. Open the folder in the Antigravity app and work there, then commit on the branch." });
      } else {
        this.log(run, tableId, { kind: "status", text: `Ready. Copy the prompt, paste it into ${SEAT_INFO[seat].name}, then paste its answer back here.` });
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      addRunError(this.db, run.id, text);
      this.log(run, tableId, { kind: "error", text });
      endRun(this.db, run.id, { status: "failed" });
      moveTaskIf(this.db, taskId, "working", "failed");
    } finally {
      this.tasksChanged(tableId);
    }
  }

  /** Commits what is left, records the changes, saves a note and moves the task on. */
  private async finishHandsOn(run: RunInfo, worktree: string, why: string): Promise<void> {
    if (this.finishing.has(run.id)) return;
    this.finishing.add(run.id);
    try {
      const task = getTask(this.db, run.taskId);
      if (!task) return;
      const { tableId } = task;
      const commit = await commitLeftovers(worktree, `rt(${run.seat}): ${task.title}`);
      if (commit.committed) this.log(run, tableId, { kind: "status", text: `Committed the leftover changes (${commit.sha}).` });
      else if (commit.reason === "failed") {
        addRunError(this.db, run.id, `Couldn't commit the leftover changes: ${commit.error}`);
        this.log(run, tableId, { kind: "error", text: `Couldn't commit the leftover changes: ${commit.error}` });
      }
      const head = await headSha(worktree);
      const base = runBaseSha(this.db, run.id);
      const files = base && head ? await changedFiles(worktree, base, head) : [];
      setRunChanges(this.db, run.id, { headSha: head, files });
      const changed = files.length === 0 ? "No files changed." : `Changed ${files.length === 1 ? "1 file" : `${files.length} files`}.`;
      this.log(run, tableId, { kind: "status", text: `${why} ${changed}` });

      const names = files.slice(0, 8).map((f) => f.path).join(", ");
      const note = `Worked by hand in the Antigravity app on "${task.title}". ${changed}${files.length > 0 ? ` ${names}${files.length > 8 ? ", and more" : ""}.` : ""}`;
      addNote(this.db, { tableId, taskId: task.id, runId: run.id, seat: run.seat, text: note });
      this.bus.publish({ type: "notes", tableId });

      if (endRun(this.db, run.id, { status: "finished", exitCode: 0 })) {
        moveTaskIf(this.db, task.id, "working", "needs_you");
        this.log(run, tableId, { kind: "status", text: "Finished. The task waits in Needs you: look over the changes." });
      }
      this.quiet.delete(run.id);
      this.tasksChanged(tableId);
    } finally {
      this.finishing.delete(run.id);
    }
  }

  private log(run: Pick<RunInfo, "id" | "taskId">, tableId: number, event: RunEventData): void {
    try {
      addRunEvent(this.db, run.id, event);
    } catch (err) {
      console.error("Couldn't save a run event:", err);
      return;
    }
    this.bus.publish({ type: "run", tableId, taskId: run.taskId, runId: run.id });
  }

  private tasksChanged(tableId: number): void {
    this.bus.publish({ type: "tasks", tableId });
  }
}

/** The first few non-empty lines, for a note when the answer has no "For the team" block. */
export function firstLines(text: string, n: number): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, n)
    .join("\n");
}
