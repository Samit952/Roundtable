// The check loop on the page (Step 9, A8): the table's check settings on the
// right panel, and in the task drawer what the last check found, Approve and
// feedback, the task's own Checker, and the check history.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PLAN_MODELS, SEAT_INFO, type CheckInfo, type Checker, type PlanModel, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useUpdateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { formatTime } from "./bits.tsx";

const MODEL_NAMES: Record<PlanModel, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" };
const CHECKER_NAMES: Record<Checker, string> = { chair: "The Chair", me: "Me" };

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

export function useTaskChecks(taskId: number, enabled = true) {
  return useQuery({ queryKey: keys.checks(taskId), queryFn: () => api.taskChecks(taskId), enabled });
}

// ---- Right panel: the table's settings ----

export function CheckSettings({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const [command, setCommand] = useState(table.checkCommand ?? "");
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateTable>[1]) => api.updateTable(table.id, patch),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });
  const dirty = command.trim() !== (table.checkCommand ?? "");

  return (
    <div className="check-settings">
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ checkCommand: command.trim() || null });
        }}
      >
        <label className="field__label" htmlFor="check-command">
          Check command
        </label>
        <div className="field__row">
          <input
            id="check-command"
            className="input"
            value={command}
            placeholder="npm.cmd run check"
            spellCheck={false}
            onChange={(e) => setCommand(e.target.value)}
          />
          <button type="submit" className="btn btn--small" disabled={!dirty || save.isPending}>
            {save.isPending ? "Saving" : "Save"}
          </button>
        </div>
        <span className="field__help">Runs in the task’s folder after every run. Costs no AI usage.</span>
      </form>
      <div className="check-settings__row">
        <label className="field">
          <span className="field__label">Checked by</span>
          <select className="input select" value={table.checker} onChange={(e) => save.mutate({ checker: e.target.value as Checker })}>
            <option value="chair">The Chair</option>
            <option value="me">Me</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">Rounds</span>
          <select className="input select" value={table.maxRounds} onChange={(e) => save.mutate({ maxRounds: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Checks with</span>
          <select
            className="input select"
            value={(PLAN_MODELS as readonly string[]).includes(table.checkModel) ? table.checkModel : "sonnet"}
            disabled={table.checker === "me"}
            onChange={(e) => save.mutate({ checkModel: e.target.value as PlanModel })}
          >
            {PLAN_MODELS.map((m) => (
              <option key={m} value={m}>
                {MODEL_NAMES[m]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {save.error && (
        <p className="inline-error" role="alert">
          {message(save.error)}
        </p>
      )}
    </div>
  );
}

// ---- Task drawer ----

function verdictText(c: CheckInfo): string {
  if (c.source === "user") return "Your feedback";
  if (c.pass === true) return c.checker === "me" ? "Approved by you" : "Passed";
  if (c.pass === false) return "Failed";
  if (c.error) return "No verdict";
  return "Waiting for you";
}

/** Needs you / Review: what the last check found, Approve, and feedback for another round. */
export function CheckPanel({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const qc = useQueryClient();
  const checks = useTaskChecks(task.id);
  const latest = checks.data?.find((c) => c.source === "check");
  const [text, setText] = useState("");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
    void qc.invalidateQueries({ queryKey: keys.checks(task.id) });
    void qc.invalidateQueries({ queryKey: keys.runs(task.id) });
  };
  const approve = useMutation({ mutationFn: () => api.approveTask(task.id), onSuccess: refresh });
  const feedback = useMutation({ mutationFn: () => api.sendFeedback(task.id, text), onSuccess: () => (setText(""), refresh()) });
  const seatName = task.seat ? SEAT_INFO[task.seat].name : "the seat";
  const busy = approve.isPending || feedback.isPending;

  return (
    <section className="task-view__part" aria-labelledby="tv-check">
      <h3 id="tv-check">{task.state === "review" ? "Review" : "Your call"}</h3>
      {latest && task.state === "needs_you" && (
        <div className={latest.pass === false || latest.error ? "notice notice--error" : "notice notice--ask"}>
          <p className="run-bar__text">
            {latest.error
              ? `The Chair couldn’t check round ${latest.round}: ${latest.error}`
              : latest.pass === false
                ? `Round ${latest.round} failed the check${latest.round >= table.maxRounds ? `, and that was the last of ${table.maxRounds}` : ""}.`
                : latest.checker === "me"
                  ? `Round ${latest.round} is ready for you to check${latest.commandPassed === false ? ". The check command failed" : latest.commandPassed ? ". The check command passed" : ""}.`
                  : `Round ${latest.round} passed the check.`}
          </p>
          {latest.problems.length > 0 && (
            <ul className="criteria">
              {latest.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {task.state === "review" && (
        <p className="run-bar__text">
          {task.prUrl ? (
            <>
              The pull request is open.{" "}
              <a href={task.prUrl} target="_blank" rel="noopener noreferrer">
                Open it on GitHub
              </a>
              . Merge it there; the task moves to Done by itself.
            </>
          ) : (
            "No pull request for this one. Move it to Done when you’ve used the result."
          )}
        </p>
      )}

      {task.state === "needs_you" && (
        <div className="actions">
          <button type="button" className="btn btn--primary btn--small" disabled={busy} aria-busy={approve.isPending ? "true" : undefined} onClick={() => approve.mutate()}>
            {approve.isPending ? "Opening the pull request" : "Approve"}
          </button>
          <span className="run-bar__text">Pushes the branch and opens the pull request.</span>
        </div>
      )}
      {approve.error && (
        <p className="inline-error" role="alert">
          {message(approve.error)}
        </p>
      )}

      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          feedback.mutate();
        }}
      >
        <label className="field__label" htmlFor="check-feedback">
          {task.state === "review" ? "Changes you want" : "Or send feedback"}
        </label>
        <textarea id="check-feedback" className="input textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="actions">
          <button type="submit" className="btn btn--small" disabled={busy || text.trim() === ""} aria-busy={feedback.isPending ? "true" : undefined}>
            {feedback.isPending ? "Sending" : `Send to ${seatName}`}
          </button>
          <span className="run-bar__text">Starts another round with your words in the task.</span>
        </div>
        {feedback.error && (
          <p className="inline-error" role="alert">
            {message(feedback.error)}
          </p>
        )}
      </form>
    </section>
  );
}

/** The task's own Checker, and every check so far, newest first. */
export function CheckHistory({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(task.id, task.runId !== null);
  const setChecker = useUpdateTask(table, task.id);
  const value = task.checker ?? "";

  return (
    <section className="task-view__part" aria-labelledby="tv-checks">
      <h3 id="tv-checks">Checks</h3>
      <label className="field check-settings__one">
        <span className="field__label">Checked by</span>
        <select
          className="input select"
          value={value}
          disabled={setChecker.isPending}
          onChange={(e) => setChecker.mutate({ checker: e.target.value === "" ? null : (e.target.value as Checker) })}
        >
          <option value="">Table setting ({CHECKER_NAMES[table.checker].toLowerCase()})</option>
          <option value="chair">The Chair</option>
          <option value="me">Me</option>
        </select>
      </label>
      {setChecker.error && (
        <p className="inline-error" role="alert">
          {message(setChecker.error)}
        </p>
      )}
      {!checks.data || checks.data.length === 0 ? (
        <p className="drawer__empty">No checks yet. One runs after each finished run.</p>
      ) : (
        <ol className="check-list">
          {checks.data.map((c) => (
            <li key={c.id}>
              <details className="run" data-status={c.pass === true ? "finished" : c.pass === false ? "failed" : "running"}>
                <summary className="run__head">
                  <span className="run__title">Round {c.round}</span>
                  <span className="run-status" data-status={c.pass === true ? "finished" : c.pass === false ? "failed" : "running"}>
                    {verdictText(c)}
                  </span>
                  <span className="run__when">{formatTime(c.createdAt)}</span>
                </summary>
                <div className="run__body">
                  {c.command && (
                    <p className="run-bar__text">
                      <code className="run__code">{c.command}</code> {c.commandPassed ? "passed" : "failed"}.
                    </p>
                  )}
                  {c.problems.length > 0 && (
                    <ul className="criteria">
                      {c.problems.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                  {c.feedback && <p className="task-view__details">{c.feedback}</p>}
                  {c.error && <p className="run__error inline-error">{c.error}</p>}
                  {c.commandOutput && <pre className="check-output">{c.commandOutput}</pre>}
                </div>
              </details>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
