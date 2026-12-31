// After a crash Roundtable is gone, but an AI it started may still work in the task's
// folder. It has to end before the task is picked up again, or two AIs change the same
// files. Only what is surely that AI is ended (system/processes.ts).
import type { CutOffRun } from "../db/runs.js";
import { killTree } from "../system/ending.js";
import { exists, isSavedSeat, listProcessesNow, marked, type Proc } from "../system/processes.js";

/** "none": nothing is left. "ended": it was still there. "unknown": something is there, and it may be the AI. */
export type OldProgram = "none" | "ended" | "unknown";

/** The mark a run's programs carry (RUN_MARK): this run in this folder, and no other. */
export function runMark(runId: number, worktree: string): string {
  return `${runId} ${worktree}`;
}

/** How long a killed program may take to be gone (ms). */
const GONE_MS = 5000;

function waitGone(pids: number[]): boolean {
  const until = Date.now() + GONE_MS;
  while (pids.some(exists)) {
    if (Date.now() > until) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  return true;
}

export function endOldPrograms(runs: CutOffRun[], list: () => Proc[] | null = listProcessesNow, platform: NodeJS.Platform = process.platform): Map<number, OldProgram> {
  const found = new Map<number, OldProgram>(runs.map((r) => [r.id, "none"]));
  const mayLive = runs.filter((r) => (r.pid !== null && (exists(r.pid) || platform === "win32")) || (platform === "linux" && r.worktreePath));
  if (mayLive.length === 0) return found;
  const procs = list();
  for (const run of mayLive) {
    const there = run.pid !== null && exists(run.pid);
    if (procs === null) {
      if (there) found.set(run.id, "unknown");
      continue;
    }
    const p = procs.find((x) => x.pid === run.pid);
    // Runs from before the start was saved: it can't be older than its run.
    const savedAt = run.pidAt ? Date.parse(run.pidAt) : Math.max(p?.startedAt ?? 0, Date.parse(run.startedAt));
    const seat = there ? isSavedSeat(p, savedAt) : "no";
    const more = run.worktreePath ? marked(procs, runMark(run.id, run.worktreePath), Date.parse(run.startedAt)).map((x) => x.pid) : [];
    // Windows ends the cmd.exe of a .cmd program (npm's codex.cmd) together with Roundtable, but not what
    // that one started. Its child is the AI, and still names it as its parent.
    const below = platform === "win32" ? procs.filter((x) => x.parent === run.pid && isSavedSeat(x, savedAt) === "yes").map((x) => x.pid) : [];
    const ours = [...new Set([...(seat === "yes" && run.pid !== null ? [run.pid] : []), ...below, ...more])];
    for (const pid of ours) killTree(pid);
    if (ours.length > 0) found.set(run.id, waitGone(ours) ? "ended" : "unknown");
    else if (seat === "unknown") found.set(run.id, "unknown");
  }
  return found;
}
