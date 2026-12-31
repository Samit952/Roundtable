// Roundtable's own part of a pull request's text. Hidden comments stand around it, with
// a short sum of the text and the title as Roundtable wrote them. A later round replaces
// exactly that part, and only while nobody changed it: what you write on GitHub stays.
import { createHash } from "node:crypto";

const START = /<!-- roundtable:start text=([0-9a-f]{16}) title=([0-9a-f]{16}) -->\n/;
const END = "\n<!-- roundtable:end -->";

/** GitHub's editor saves other line ends, and may drop spaces at the end of a line. */
const sum = (text: string) => createHash("sha256").update(text.replace(/[ \t\r]+$/gm, "").trim()).digest("hex").slice(0, 16);

export function markOwnText(title: string, written: string): string {
  // A task's text can quote another pull request, with its marks.
  const body = written.replace(/<!-- roundtable:(?:start|end)[^>]*-->/g, "");
  return `<!-- roundtable:start text=${sum(body)} title=${sum(title)} -->\n${body}${END}`;
}

/**
 * What to change on a pull request that is open already so that it says `next`. `{}` =
 * nothing, or a text that isn't Roundtable's at all. "yours": Roundtable's part was changed on GitHub.
 */
export function newOwnText(now: { title: string; body: string }, next: { title: string; body: string }): { title?: string; body?: string } | "yours" {
  const body = now.body.replace(/\r\n/g, "\n");
  const start = START.exec(body);
  if (!start) return {};
  const from = start.index + start[0].length;
  const to = body.indexOf(END, from);
  if (to < 0 || sum(body.slice(from, to)) !== start[1]) return "yours";
  const text = body.slice(0, start.index) + markOwnText(next.title, next.body) + body.slice(to + END.length);
  return { ...(text !== body ? { body: text } : {}), ...(sum(now.title) === start[2] && now.title !== next.title ? { title: next.title } : {}) };
}
