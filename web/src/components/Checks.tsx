// The check loop on the page (Step 9, A8): in the details drawer, the task's own
// Checker and every check so far. Approve and feedback live on the action card,
// the table's check settings in Table settings.
import { useQuery } from "@tanstack/react-query";
import { type CheckInfo, type Checker, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useUpdateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { formatTime } from "./bits.tsx";

const CHECKER_NAMES: Record<Checker, string> = { chair: "The Chair", me: "Me" };

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

export function useTaskChecks(taskId: number, enabled = true) {
  return useQuery({ queryKey: keys.checks(taskId), queryFn: () => api.taskChecks(taskId), enabled });
}

// ---- Task drawer ----

function verdictText(c: CheckInfo): string {
  if (c.source === "user") return "Your feedback";
  if (c.pass === true) return c.checker === "me" ? "Approved by you" : "Passed";
  if (c.pass === false) return "Not a pass";
  if (c.error) return "No verdict";
  return "Waiting for you";
}

/** The task's own Checker, and every check so far, newest first. */
export function CheckHistory({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(task.id, task.runId !== null);
  const setChecker = useUpdateTask(table, task.id);
  const value = task.checker ?? "";

  return (
    <div className="space-y-3 text-sm">
      <label className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink">Checked by</span>
        <select
          className="h-9 rounded-md border border-line bg-raised px-2 text-sm text-ink"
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
        <p className="text-danger" role="alert">
          {message(setChecker.error)}
        </p>
      )}
      {checks.error && (
        <p className="text-danger" role="alert">
          {message(checks.error)}
        </p>
      )}
      {!checks.data || checks.data.length === 0 ? (
        <p className="text-ink-3">{task.runId !== null && !checks.data && !checks.error ? "Loading the checks." : "No checks yet. The check runs after each round."}</p>
      ) : (
        checks.data.map((c) => (
          <div key={c.id} className="rounded-md border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Round {c.round}</span>
              <span className={c.pass === true ? "text-xs font-medium text-good" : c.source === "user" ? "text-xs font-medium text-ink-2" : "text-xs font-medium text-attention"}>{verdictText(c)}</span>
            </div>
            {c.command && (
              <p className="mt-1.5 text-ink-2">
                <span className={c.commandPassed ? "text-good" : "text-danger"}>{c.commandPassed ? "Command passed." : "Command failed."}</span> <code className="font-mono text-xs">{c.command}</code>
              </p>
            )}
            {c.problems.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2 marker:text-ink-3">
                {c.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
            {c.feedback && <p className="mt-1.5 whitespace-pre-wrap text-ink-3">{c.source === "user" ? c.feedback : `Feedback sent: ${c.feedback}`}</p>}
            {c.unseen.length > 0 && <p className="mt-1.5 text-ink-2 [overflow-wrap:anywhere]">Too long for the Chair to see in full: {c.unseen.join(", ")}</p>}
            {c.error && <p className="mt-1.5 whitespace-pre-wrap text-danger [overflow-wrap:anywhere]">{c.error}</p>}
            {c.commandOutput && (
              <details className="mt-1.5">
                <summary className="cursor-pointer text-xs text-ink-3 hover:text-ink-2">Command output</summary>
                <pre className="scroll-quiet mt-1 max-h-56 overflow-auto rounded-md border border-line bg-sunken p-2 font-mono text-xs whitespace-pre-wrap text-ink-2">{c.commandOutput}</pre>
              </details>
            )}
            <p className="mt-1.5 text-xs text-ink-3">{formatTime(c.createdAt)}</p>
          </div>
        ))
      )}
    </div>
  );
}
