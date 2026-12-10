// One-line tasks: "what do you want done?" becomes a task with a short title.
// The Chair turns these into a full title, details, seat and done-when list later (Step 5).
import type { SeatId } from "../../shared/types.ts";

export const TITLE_WORDS = 8;
const TITLE_MAX = 200;

/** The first ~8 words of what was typed, with "…" when there was more. */
export function titleFrom(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let title = words.slice(0, TITLE_WORDS).join(" ");
  const cut = words.length > TITLE_WORDS;
  if (title.length > TITLE_MAX - 1) title = title.slice(0, TITLE_MAX - 1).trimEnd();
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return cut || title.length < words.join(" ").length ? `${title.replace(/[\s,;:.]+$/, "")}…` : title;
}

/** What the chat bar accepts after "@". */
const SEAT_ALIASES: Record<string, SeatId> = {
  claude: "claude",
  agy: "agy",
  "agy-app": "agy-app",
  antigravity: "agy-app",
  gemini: "gemini-app",
  chatgpt: "chatgpt",
};

export type ChatParse = { ok: true; seat: SeatId | null; text: string } | { ok: false; error: string };

/** "@claude fix the footer" picks a seat; anything else lets the Chair pick. */
export function parseChat(input: string): ChatParse {
  const trimmed = input.trim();
  const m = /^@([\w-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!m) return trimmed ? { ok: true, seat: null, text: trimmed } : { ok: false, error: "Type what you want done first." };
  const name = (m[1] ?? "").toLowerCase();
  const seat = SEAT_ALIASES[name];
  if (!seat) return { ok: false, error: `No seat called @${name}. Try @claude or @agy.` };
  const text = (m[2] ?? "").trim();
  if (!text) return { ok: false, error: `Say what @${name} should do.` };
  return { ok: true, seat, text };
}

/** A task draft from one line of text. Details keep the full text when the title had to shorten it. */
export function quickDraft(text: string, seat: SeatId | null) {
  const title = titleFrom(text);
  return { title, details: title.toLowerCase() === text.trim().toLowerCase() ? "" : text.trim(), seat, acceptance: [], dependsOn: [], chairFills: true };
}
