// What the page says about a round that waits for your call, or that stopped.
// Pure, tested directly.
import type { CheckInfo, RunInfo, TableInfo, TaskInfo, TaskState } from "../../../shared/types.ts";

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
  const done = `R${roundText(Math.max(1, t.round), table.maxRounds)?.slice(1)} is done.`;
  return last?.pass === false && last.kind !== "wait" && last.kind !== "conflict" ? `${done} The Chair wants your call.` : `${done} Your call.`;
}

/** The line under the title of the card in Needs you. `busy`: you pressed one of its buttons. */
export function callText(busy: boolean, held: string | null, mine: boolean, last: Pick<CheckInfo, "pass"> | undefined, lastRound: boolean): string {
  if (busy) return "Roundtable is on it.";
  if (held) return held;
  if (mine) return "The Checker for this task is you.";
  return last?.pass === false && lastRound ? "That was the last round, so nothing runs until you choose." : "Nothing runs until you choose.";
}

/** Why a task is in Failed: what went wrong, or what you stopped. A run that finished leads there only when you stop its check. */
export function stoppedText(last: Pick<RunInfo, "status" | "error"> | undefined): string {
  if (last?.status === "finished") return "You stopped the check.";
  return last?.error ?? (last?.status === "stopped" ? "You stopped the run." : "The run ended without finishing.");
}

/** One line about a check in the task's history. `newer`: the row after it, if any. */
export function verdictText(c: CheckInfo, newer: CheckInfo | undefined, state: TaskState): string {
  if (c.source === "user") return "Your feedback";
  if (c.kind === "wait") return "Set files aside";
  if (c.kind === "conflict") return "Conflict to fix";
  if (c.pass === true) return c.checker === "me" ? "Approved by you" : "Passed";
  if (c.pass === false) return "Not a pass";
  if (c.error) return "No verdict";
  if (newer?.source === "user") return "You sent feedback";
  if (!newer && state === "checking") return "Being checked";
  return !newer && state === "needs_you" ? "Waiting for you" : "No verdict";
}

/** What goes in front of a check's feedback: whether an AI was given it. */
export function feedbackLabel(c: CheckInfo, newer: CheckInfo | undefined, state: TaskState): string {
  if (c.source === "user") return "";
  if (c.sent) return "Feedback sent: ";
  if (c.pass !== false) return "Note: ";
  if (newer) return "Feedback, not sent: ";
  return state === "needs_you" ? "Suggested feedback, not sent: " : "Feedback for the next round: ";
}
