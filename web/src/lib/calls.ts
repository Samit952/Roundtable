// What the page says about a round that waits for your call, or that stopped.
// Pure, tested directly.
import type { CheckInfo, RunInfo, TableInfo, TaskInfo } from "../../../shared/types.ts";

/** "round 2 of 3", once a run has started. Past the limit (rounds you asked for), just "round 4". */
export function roundText(round: number, maxRounds: number): string | null {
  if (round <= 0) return null;
  return round <= maxRounds ? `round ${round} of ${maxRounds}` : `round ${round}`;
}

/** Do you check this task yourself? */
export function youCheck(t: Pick<TaskInfo, "checker">, table: Pick<TableInfo, "checker">): boolean {
  return (t.checker ?? table.checker) === "me";
}

/** The title of the card in Needs you. `checks`: newest first, undefined while they load. */
export function callTitle(t: Pick<TaskInfo, "round" | "runId" | "checker">, table: Pick<TableInfo, "checker" | "maxRounds">, checks: CheckInfo[] | undefined): string {
  const last = checks?.find((c) => c.source === "check");
  if (checks && t.runId !== null && last?.runId !== t.runId) return `Round ${t.round} wasn't checked. Your call.`;
  if (last?.error) return last.commandPassed === false ? `Round ${last.round} couldn't be tested. Your call.` : `The Chair couldn't check round ${last.round}. Your call.`;
  if (last?.pass === true) return last.checker === "me" ? `You approved round ${last.round}, but it isn't finished yet.` : `Round ${last.round} passed, but it isn't finished yet.`;
  if (youCheck(t, table)) return `Round ${t.round} is ready for you to check.`;
  const done = `Round ${t.round} of ${table.maxRounds} is done.`;
  return last?.pass === false && last.kind !== "wait" && last.kind !== "conflict" ? `${done} The Chair wants your call.` : `${done} Your call.`;
}

/** Why a task is in Failed: what went wrong, or what you stopped. A run that finished leads there only when you stop its check. */
export function stoppedText(last: Pick<RunInfo, "status" | "error"> | undefined): string {
  if (last?.status === "finished") return "You stopped the check.";
  return last?.error ?? (last?.status === "stopped" ? "You stopped the run." : "The run ended without finishing.");
}
