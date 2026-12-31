// Text you typed and haven't sent yet: one entry per box (`feedback:12`, `chat:1`).
// It lives outside the components, so it's still there after a look at another task,
// a closed panel or a narrower window. Kept in memory only, never saved to disk.
import { useMemo, useSyncExternalStore } from "react";
import { errorText } from "./meta.ts";

export type Draft<T> = {
  value: T | undefined;
  /** It's on its way to the server. */
  sending: boolean;
  /** Why the last send didn't work, until you type again. */
  error: string | null;
};

const EMPTY: Draft<never> = { value: undefined, sending: false, error: null };
const drafts = new Map<string, Draft<unknown>>();
const listeners = new Set<() => void>();
let version = 0;

function put(key: string, next: Draft<unknown>): void {
  if (next.value === undefined && !next.sending && next.error === null) drafts.delete(key);
  else drafts.set(key, next);
  version++;
  for (const l of listeners) l();
}

export function getDraft<T>(key: string): Draft<T> {
  return (drafts.get(key) as Draft<T> | undefined) ?? EMPTY;
}

/** undefined (or an empty text) forgets the draft. */
export function setDraft<T>(key: string, value: T | undefined): void {
  put(key, { value: value === "" ? undefined : value, sending: getDraft(key).sending, error: null });
}

/** Adds text you got back to what was typed since. */
function giveBack(sent: unknown, now: unknown): unknown {
  return typeof sent === "string" && typeof now === "string" ? `${sent}\n${now}` : (now ?? sent);
}

/**
 * Sends a draft and forgets it once the server took it. While it's on its way a
 * second press does nothing. A refused draft stays, with the reason, also when the
 * box it was typed in is gone by then. What you typed meanwhile is never dropped.
 * `emptyFirst` clears the box right away (the chat) and gives the words back on a refusal.
 */
export async function sendDraft<T>(key: string, value: T, send: (value: T) => Promise<unknown>, opts: { emptyFirst?: boolean } = {}): Promise<boolean> {
  if (getDraft(key).sending) return false;
  put(key, { value: opts.emptyFirst ? undefined : getDraft(key).value, sending: true, error: null });
  const before = getDraft(key).value;
  try {
    await send(value);
    const now = getDraft(key).value;
    put(key, { value: !opts.emptyFirst && now === before ? undefined : now, sending: false, error: null });
    return true;
  } catch (err) {
    const now = getDraft(key).value;
    const kept = opts.emptyFirst ? giveBack(value, now) : now;
    // Nothing left to send (you threw it away meanwhile): then the reason doesn't matter either.
    put(key, { value: kept, sending: false, error: kept === undefined ? null : errorText(err) });
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The draft of one box. `set(undefined)` throws it away. */
export function useDraft<T>(key: string): Draft<T> & { set: (value: T | undefined) => void } {
  const read = () => getDraft<T>(key);
  const draft = useSyncExternalStore(subscribe, read, read);
  return { ...draft, set: (value) => setDraft(key, value) };
}

/** What several boxes hold right now, in the order of their keys. */
export function useDraftValues<T>(boxes: string[]): (T | undefined)[] {
  const read = () => version;
  const now = useSyncExternalStore(subscribe, read, read);
  const all = boxes.join(" ");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` stands for what the boxes hold
  return useMemo(() => (all ? all.split(" ").map((key) => getDraft<T>(key).value) : []), [now, all]);
}

/** A box that starts out empty. */
export function useTextDraft(key: string): { text: string; sending: boolean; error: string | null; set: (text: string) => void } {
  const d = useDraft<string>(key);
  return { text: d.value ?? "", sending: d.sending, error: d.error, set: d.set };
}

export const newTaskKey = (tableId: number) => `new-task:${tableId}`;
export const editKey = (taskId: number) => `edit:${taskId}`;
export const feedbackKey = (taskId: number) => `feedback:${taskId}`;
export const planKey = (planId: number) => `plan:${planId}`;
