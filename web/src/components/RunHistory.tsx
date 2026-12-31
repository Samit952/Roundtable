// Every run of a task, newest first: what happened, the branch, the files it
// changed, its "For the team" note, any error, and the full saved log.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EFFORT_NAMES, modelLabel } from "../../../shared/models.ts";
import { seatLabel, type RunInfo, type RunStatus, type TokenUsage } from "../../../shared/types.ts";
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

const count = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** "41k in (30k cached), 6k out", from what the CLI reported. */
function tokenText(t: TokenUsage | null): string | null {
  if (!t || (t.input === null && t.output === null)) return null;
  const parts: string[] = [];
  if (t.input !== null) parts.push(`${count(t.input)} in${t.cached ? ` (${count(t.cached)} cached)` : ""}`);
  if (t.output !== null) parts.push(`${count(t.output)} out`);
  return parts.join(", ");
}

function took(run: RunInfo): string | null {
  if (!run.endedAt) return null;
  const ms = new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;
}

function RunDetail({ run, number, open }: { run: RunInfo; number: number; open: boolean }) {
  const duration = took(run);
  // A log is loaded and drawn only while its run is open.
  const [showLog, setShowLog] = useState(open);
  return (
    <details className="run" open={open} data-status={run.status} onToggle={(e) => setShowLog(e.currentTarget.open)}>
      <summary className="run__head">
        <span className="run__title">Run {number}</span>
        <span className="run-status" data-status={run.status}>
          {STATUS_TEXT[run.status]}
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
          <dd>{seatLabel(run.seat)}</dd>
          <dt>Model</dt>
          <dd>
            {modelLabel(run.seat, run.model)}
            {run.effort ? `, ${EFFORT_NAMES[run.effort].toLowerCase()} effort` : ""}
            {run.routeWhy && <span className="drawer__empty"> · {run.routeWhy}</span>}
          </dd>
          {tokenText(run.tokens) && (
            <>
              <dt>Tokens</dt>
              <dd>{tokenText(run.tokens)}</dd>
            </>
          )}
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
                {run.moreFiles > 0 && <li className="drawer__empty">and {run.moreFiles} more</li>}
              </ul>
            ) : (
              <span className="drawer__empty">{run.status === "running" ? "Counted when the run ends" : "No files changed"}</span>
            )}
          </dd>
        </dl>
        {run.note && (
          <div className="runlog__note">
            <span className="runlog__note-head">For the team</span>
            <p>{run.note}</p>
          </div>
        )}
        {showLog && <RunLog runId={run.id} running={run.status === "running"} label={`Log of run ${number}`} />}
      </div>
    </details>
  );
}

export function RunHistory({ taskId, hasRuns }: { taskId: number; hasRuns: boolean }) {
  const runs = useTaskRuns(taskId, hasRuns);
  if (!hasRuns) return <p className="drawer__empty">Nothing has run yet. Press Start and the live log shows here.</p>;
  // The runs that are here already stay on the screen when a refresh fails.
  if (runs.error && !runs.data) {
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
