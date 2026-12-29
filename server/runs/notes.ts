// The notes a seat gets about its own work: the Chair's verdicts, your feedback, a
// conflict to fix, files it waited for. Each reaches the seat once, oldest first, and
// your words win. Pure, tested directly; the rows come from db/checks.ts.
import type { CheckInfo } from "../../shared/types.js";
import { HOLD_FEEDBACK, MARKERS_FEEDBACK } from "../git/before-push.js";
import { NESTED_FEEDBACK } from "../git/nested.js";
import { redactSecrets } from "../secrets.js";
import { CONFLICT_FEEDBACK } from "./conflicts.js";

/** The start of the feedback a task waiting on another's files gets, so a waiting task can be found. */
export const WAIT_FEEDBACK = "You set some files aside because another task was changing them.";

/** A check that may hold a note, and what became of it. */
export type NoteRow = CheckInfo & {
  /** A finished run had it in its TASK.md. */
  told: boolean;
  /** ... but it was another AI's run, so a session this AI goes on with doesn't know it. */
  toldOther?: boolean;
  /** The task's text was changed, or the work was approved, after it. */
  outdated: boolean;
};

export type NoteKind = "user" | "chair" | "conflict" | "wait" | "nested";

export function noteKind(c: Pick<CheckInfo, "source" | "feedback">): NoteKind {
  if (c.source === "user") return "user";
  if (c.feedback?.startsWith(CONFLICT_FEEDBACK)) return "conflict";
  if (c.feedback?.startsWith(NESTED_FEEDBACK)) return "nested";
  return c.feedback?.startsWith(WAIT_FEEDBACK) ? "wait" : "chair";
}

/** The conflict Roundtable adds below a note, told apart from someone quoting GitHub. */
const CONFLICT_PART = new RegExp(`(?:^|\\n\\n)${CONFLICT_FEEDBACK} [^\\n]*: other work was merged there since this branch started\\.`);

const hasConflict = (c: Pick<CheckInfo, "feedback">) => c.feedback !== null && CONFLICT_PART.test(c.feedback);

/** A note without the conflict Roundtable added below it. */
function withoutConflict(text: string): string {
  const at = text.search(CONFLICT_PART);
  return (at < 0 ? text : text.slice(0, at)).trim();
}

/** Your own words from a feedback row, without what Roundtable added below them (a conflict, a stopped push). */
export function ownWords(text: string): string {
  const added = [HOLD_FEEDBACK, MARKERS_FEEDBACK, NESTED_FEEDBACK].map((t) => text.indexOf(`\n\n${t}`)).filter((at) => at >= 0);
  return withoutConflict(added.length > 0 ? text.slice(0, Math.min(...added)) : text);
}

/** Your notes a seat with a fresh session hears again; the oldest of a long list are left out. */
const MAX_OLD_NOTES = 10;

/** The Chair's newest verdict, when it is a fail that still counts. */
function openVerdict(rows: NoteRow[]): NoteRow | null {
  const last = rows.filter((r) => noteKind(r) === "chair" && r.pass !== null).at(-1);
  return last && last.pass === false && !last.outdated ? last : null;
}

/**
 * The notes the next run gets, from the task's checks (oldest first). A resumed session
 * gets the ones no finished run had. A fresh one remembers nothing, so it also gets
 * everything you asked for before and what the Chair still wants.
 */
export function notesForRun(rows: NoteRow[], fresh: boolean): NoteRow[] {
  const verdict = openVerdict(rows);
  const conflict = rows.filter(hasConflict).at(-1);
  const yours = rows.filter((r) => noteKind(r) === "user");
  const again = new Set(fresh ? yours.slice(-MAX_OLD_NOTES) : []);
  return rows.filter((r) => {
    if (r.pass !== false) return false;
    switch (noteKind(r)) {
      case "user":
        return !r.told || r.toldOther === true || again.has(r);
      case "chair":
        // A newer verdict replaces an older one.
        return r === verdict && (!r.told || fresh);
      case "conflict":
        return r === conflict && !r.told;
      case "wait":
      case "nested":
        return !r.told;
    }
  });
}

/**
 * A round that was asked for but hasn't begun, because its seat was out of usage: how it
 * starts later. It resumes the session, and like the round it stands for it keeps the
 * model and effort for your feedback or goes one step up after a failed check.
 */
export function heldRound(rows: NoteRow[], lastRunId: number | null): { resume?: boolean; keep?: boolean; escalate?: boolean } {
  const asked = notesForRun(rows, false).filter((r) => r.runId !== null && r.runId === lastRunId);
  if (asked.length === 0) return {};
  const kinds = asked.map(noteKind);
  return { resume: true, ...(kinds.includes("user") ? { keep: true } : kinds.includes("chair") ? { escalate: true } : {}) };
}

/** Of a failed check command's output: the end, where the errors are. */
const MAX_OUTPUT = 4000;

/** The seat may not be allowed to run the command, so it gets what it printed too. */
function commandText(command: string, output: string | null): string {
  const said = redactSecrets(output?.trim() ?? "");
  if (!said) return `The check command \`${command}\` failed. Run it yourself and make it pass.`;
  const cut = said.length - MAX_OUTPUT;
  const end = cut <= 0 ? said : said.slice(said.indexOf("\n", cut) + 1 || cut);
  const fence = "`".repeat(Math.max(3, ...[...end.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `The check command \`${command}\` failed. Make it pass, and run it yourself if you may. The end of its output:\n${fence}\n${end}\n${fence}`;
}

/** One note's own words, for TASK.md. */
function noteText(c: NoteRow, keepConflict: boolean): string {
  const words = c.feedback?.trim() ?? "";
  // Told before: only your words still count, not what was in the way back then.
  const parts = [c.told && noteKind(c) === "user" ? ownWords(words) : keepConflict ? words : withoutConflict(words)];
  if (c.problems.length > 0) parts.push(["Problems found:", ...c.problems.map((p) => `- ${p}`)].join("\n"));
  if (c.commandPassed === false && c.command) parts.push(commandText(c.command, c.commandOutput));
  return parts.filter(Boolean).join("\n\n");
}

const TITLES: Record<NoteKind, string> = {
  user: "From the user",
  chair: "From the Chair's check",
  conflict: "A merge conflict to fix",
  wait: "Files you waited for",
  nested: "Folders with their own .git",
};

/** The feedback section of TASK.md, or null when there is nothing to say. */
export function notesText(notes: NoteRow[]): string | null {
  // Only the newest conflict is still there to fix.
  const conflict = notes.filter(hasConflict).at(-1);
  const items = notes.map((n) => ({ n, kind: noteKind(n), text: noteText(n, n === conflict) })).filter((i) => i.text);
  if (items.length === 0) return null;
  const edited = (i: (typeof items)[number]) => i.kind === "user" && i.n.outdated;
  const [only] = items;
  if (items.length === 1 && only) {
    if (only.kind !== "user") return only.text;
    return `${edited(only) ? "The user wrote this before the task text above was last changed. Where they differ, the task text wins:" : "The user wrote this. It wins over the task text above where they differ:"}\n\n${only.text}`;
  }
  return [
    "Do all of this. The notes are in order, oldest first. The user's words win over the task text and over the Chair's notes, and a later note wins over an earlier one.",
    ...items.map((i, at) => `### ${at + 1}. ${TITLES[i.kind]} (after round ${i.n.round}${edited(i) ? ", before the task text above was last changed: where they differ, the task text wins" : ""})\n\n${i.text}`),
  ].join("\n\n");
}

export type UserNote = { round: number; text: string; beforeEdit: boolean };
export type EarlierAsk = { round: number; problems: string[]; feedback: string | null; answered: boolean };

/** What the Chair is told besides the task: what you asked for, and what it asked for the last time it failed this task. */
export function notesForChair(rows: NoteRow[], currentCheckId: number): { userNotes: UserNote[]; earlier: EarlierAsk | null } {
  const before = rows.filter((r) => r.id !== currentCheckId);
  const yours = before.filter((r) => noteKind(r) === "user");
  const last = before.filter((r) => noteKind(r) === "chair" && r.checker === "chair" && r.pass === false && !r.outdated).at(-1);
  return {
    userNotes: yours
      .slice(-MAX_OLD_NOTES)
      .map((r) => ({ round: r.round, text: ownWords(r.feedback ?? ""), beforeEdit: r.outdated }))
      .filter((n) => n.text),
    earlier: last ? { round: last.round, problems: last.problems, feedback: last.feedback, answered: yours.some((r) => r.id > last.id) } : null,
  };
}
