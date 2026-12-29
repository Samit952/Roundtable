// The chat bar's words (A6), shared by the server and the page.
// "What do you want done?" becomes a goal for the Chair, or with "@seat ..." a
// quick task for one seat. titleFrom also names one-line tasks from New task.
import { redactSecrets } from "./secrets.js";
import { cutTo } from "./text.js";
import type { SeatId } from "./types.js";

export const TITLE_WORDS = 8;
const TITLE_MAX = 200;

/** The first ~8 words of what was typed, with "…" when there was more. Keys are hidden first: a shortened one isn't recognised. */
export function titleFrom(text: string): string {
  const words = redactSecrets(text).trim().split(/\s+/).filter(Boolean);
  let title = words.slice(0, TITLE_WORDS).join(" ");
  const cut = words.length > TITLE_WORDS;
  if (title.length > TITLE_MAX - 1) title = cutTo(title, TITLE_MAX - 1).trimEnd();
  // Only a plain word gets a capital: useCart, index.html and my_file are names.
  if (/^[a-z]+(?:['\u2019-][a-z]+)*(?![\w./\\(@:-]*[A-Z\d_./\\(@])/.test(title)) title = title.charAt(0).toUpperCase() + title.slice(1);
  return cut || title.length < words.join(" ").length ? `${title.replace(/[\s,;:.]+$/, "")}…` : title;
}

/** What the chat bar accepts after "@". */
const SEAT_ALIASES: Record<string, SeatId> = {
  claude: "claude",
  agy: "agy",
  antigravity: "agy",
  gemini: "agy",
  codex: "codex",
  chatgpt: "codex",
};

export type ChatParse = { ok: true; seat: SeatId | null; text: string } | { ok: false; error: string };

/** "@claude fix the footer" goes straight to a seat; anything else goes to the Chair. */
export function parseChat(input: string): ChatParse {
  const trimmed = input.trim();
  // "@claude, fix it" and "@claude: fix it" too.
  const m = /^@([\w-]+)(?:\s*[,:;]\s*|\.?\s+|$)([\s\S]*)$/.exec(trimmed);
  if (!m) return trimmed ? { ok: true, seat: null, text: trimmed } : { ok: false, error: "Type what you want done first." };
  const name = (m[1] ?? "").toLowerCase();
  const seat = Object.hasOwn(SEAT_ALIASES, name) ? SEAT_ALIASES[name] : undefined;
  if (!seat) return { ok: false, error: `No seat called @${name}. Try @claude, @agy or @codex.` };
  const text = (m[2] ?? "").trim();
  if (!text) return { ok: false, error: `Say what @${name} should do.` };
  return { ok: true, seat, text };
}

/**
 * A task draft from one line of text. Details keep the full text when the title
 * had to shorten it. With no seat the Chair fills it in later (chairFills); with
 * a seat ("@claude ...") it is a quick task that skips the Chair.
 */
export function quickDraft(text: string, seat: SeatId | null) {
  const title = titleFrom(text);
  return {
    title,
    details: title.toLowerCase() === text.trim().toLowerCase() ? "" : text.trim(),
    seat,
    acceptance: [] as string[],
    dependsOn: [] as number[],
    chairFills: seat === null,
  };
}
