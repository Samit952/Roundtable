// Every run of a task, newest first: what happened, the branch, the files it
// changed, its "For the team" note, any error, and the full saved log.
import { useQuery } from "@tanstack/react-query";
import { SEAT_INFO, type RunInfo, type RunStatus } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";
import { formatTime } from "./bits.tsx";
import { RunLog } from "./RunLog.tsx";

const STATUS_TEXT: Record<RunStatus, string> = {
  running: "Running",
  finished: "Finished",
  failed: "Failed",
  stopped: "Stopped by you",
  interrupted: "Cut off by a restart",
};

const FILE_STATUS: Record<string, string> = { A: "added", M: "changed", D: "deleted", R: "renamed", C: "copied", T: "type changed" };

export function useTaskRuns(taskId: number, enabled = true) {
  return useQuery({ queryKey: keys.runs(taskId), queryFn: () => api.taskRuns(taskId), enabled });
}

function took(run: RunInfo): string | null {
  if (!run.endedAt) return null;
  const ms = new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;
}

function RunDetail({ run, number, open }: { run: RunInfo; number: number; open: boolean }) {
  const duration = took(run);
  return (
    <details className="run" open={open} data-status={run.status}>
      <summary className="run__head">
        <span className="run__title">Run {number}</span>
        <span className="run-status" data-status={run.status}>
          {run.status === "running" && SEAT_INFO[run.seat].mode !== "automatic" ? "Waiting for you" : STATUS_TEXT[run.status]}
        </span>
        <span className="run__when">
          {formatTime(run.startedAt)}
          {duration ? `, took ${duration}` : ""}
        </span>
      </summary>
      <div className="run__body">
        {run.error && (
          <div className="notice notice--error" role={run.status === "running" ? undefined : "alert"}>
            <p className="run__error">{run.error}</p>
          </div>
        )}
        <dl className="links">
          <dt>Seat</dt>
          <dd>{SEAT_INFO[run.seat].name}</dd>
          <dt>Branch</dt>
          <dd>{run.branch ? <code className="run__code">{run.branch}</code> : <span className="drawer__empty">Not made yet</span>}</dd>
          <dt>Files</dt>
          <dd>
            {run.files.length > 0 ? (
              <ul className="run__files">
                {run.files.map((f) => (
                  <li key={f.path}>
                    <code className="run__code">{f.path}</code> <span className="run__file-status">{FILE_STATUS[f.status] ?? f.status}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="drawer__empty">{run.status === "running" ? "Counted when the run ends" : "No files changed"}</span>
            )}
          </dd>
        </dl>
        {run.summary && SEAT_INFO[run.seat].mode === "handoff" && (
          <div className="runlog__note">
            <span className="runlog__note-head">The answer you pasted</span>
            <span style={{ whiteSpace: "pre-wrap" }}>{run.summary}</span>
          </div>
        )}
        {run.note && (
          <div className="runlog__note">
            <span className="runlog__note-head">For the team</span>
            {run.note}
          </div>
        )}
        <RunLog runId={run.id} running={run.status === "running"} label={`Log of run ${number}`} />
      </div>
    </details>
  );
}

export function RunHistory({ taskId, hasRuns }: { taskId: number; hasRuns: boolean }) {
  const runs = useTaskRuns(taskId, hasRuns);
  if (!hasRuns) return <p className="drawer__empty">Nothing has run yet. Press Start and the live log shows here.</p>;
  if (runs.error) {
    return (
      <p className="inline-error" role="alert">
        {runs.error instanceof Error ? runs.error.message : "Couldn't load the runs"}
      </p>
    );
  }
  if (!runs.data) return <p className="drawer__empty">Loading the runs.</p>;
  const total = runs.data.length;
  return (
    <div className="runs">
      {runs.data.map((run, i) => (
        <RunDetail key={run.id} run={run} number={total - i} open={i === 0} />
      ))}
    </div>
  );
}
