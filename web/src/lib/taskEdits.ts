// What you changed in the task form, kept apart from the task itself: a box you
// didn't touch follows the task, and only what you changed is saved.
import { titleFrom } from "../../../shared/chat.ts";
import type { SeatId, TaskInfo, UpdateTaskRequest } from "../../../shared/types.ts";

export const MAX_TITLE = 200;

export type TaskEdits = {
  /** "What do you want done?" (new tasks only). */
  request?: string;
  title?: string;
  details?: string;
  seat?: SeatId | null;
  /** The done-when list, one per line. */
  acceptance?: string;
  /** Tasks ticked or unticked under "Waits for". */
  waits?: Record<number, boolean>;
};

type Fields = Pick<TaskInfo, "title" | "details" | "seat" | "acceptance" | "dependsOn">;

const NEW: Fields = { title: "", details: "", seat: null, acceptance: [], dependsOn: [] };

function waitsFor(before: number[], waits: Record<number, boolean> = {}): number[] {
  const added = Object.keys(waits).map(Number).filter((id) => waits[id] && !before.includes(id));
  return [...before.filter((id) => waits[id] !== false), ...added];
}

/** What the form shows: the task, with your changes over it. */
export function formFields(task: Fields | undefined, edits: TaskEdits) {
  const from = task ?? NEW;
  return {
    title: edits.title ?? from.title,
    details: edits.details ?? from.details,
    seat: edits.seat === undefined ? from.seat : edits.seat,
    acceptance: edits.acceptance ?? from.acceptance.join("\n"),
    dependsOn: waitsFor(from.dependsOn, edits.waits),
  };
}

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Only what differs from the task as it is now. `tasks` are the ones it can wait for. */
export function taskPatch(task: Fields & Pick<TaskInfo, "chairFills">, edits: TaskEdits, tasks: Pick<TaskInfo, "id">[]): UpdateTaskRequest {
  const now = formFields(task, edits);
  const acceptance = lines(now.acceptance);
  const patch: UpdateTaskRequest = {};
  if (now.title.trim() !== task.title) patch.title = now.title.trim();
  if (now.details !== task.details) patch.details = now.details;
  if (now.seat !== task.seat) patch.seat = now.seat;
  if (edits.acceptance !== undefined && !same(acceptance, task.acceptance)) patch.acceptance = acceptance;
  const dependsOn = now.dependsOn.filter((id) => task.dependsOn.includes(id) || tasks.some((t) => t.id === id));
  if (!same(dependsOn, task.dependsOn)) patch.dependsOn = dependsOn;
  // Adding a done-when list means it's no longer a one-liner.
  if (patch.acceptance?.length && task.chairFills) patch.chairFills = false;
  return patch;
}

/** The new task your words make. `tasks` are the ones it can wait for. */
export function newTask(edits: TaskEdits, tasks: Pick<TaskInfo, "id">[]) {
  const now = formFields(undefined, edits);
  const said = (edits.request ?? "").trim();
  const ownTitle = now.title.trim();
  const ownDetails = now.details.trim();
  const title = ownTitle || titleFrom(said);
  // The title holds only the first words, so the whole request goes into the details, above your own.
  const rest = said.toLowerCase() === title.toLowerCase() ? "" : said;
  const acceptance = lines(now.acceptance);
  return {
    title,
    details: [rest, ownDetails].filter(Boolean).join("\n\n"),
    seat: now.seat,
    acceptance,
    dependsOn: now.dependsOn.filter((id) => tasks.some((t) => t.id === id)),
    // Nothing but the one box filled in: the Chair writes the rest.
    chairFills: !ownTitle && !ownDetails && acceptance.length === 0,
  };
}

/** Did you type or pick anything in "New task"? */
export function hasWords(edits: TaskEdits | undefined): boolean {
  return edits !== undefined && [edits.request, edits.title, edits.details, edits.acceptance].some((t) => t?.trim());
}
