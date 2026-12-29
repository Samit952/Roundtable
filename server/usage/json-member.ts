// Changes one top-level member of a JSON object in its text, so that the rest of
// the file keeps every character: order, indents, line endings, a final newline.

type Member = { key: string; start: number; valueStart: number; end: number };

/** The top-level members of the object in `text`, which must be valid JSON (a BOM is fine), and where its braces are. */
function members(text: string): { open: number; list: Member[] } {
  const open = text.indexOf("{");
  const list: Member[] = [];
  const blank = (i: number) => {
    while (/\s/.test(text[i] ?? "")) i++;
    return i;
  };
  const stringEnd = (i: number) => {
    for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++;
    return i + 1;
  };
  let i = blank(open + 1);
  while (text[i] === '"') {
    const start = i;
    i = stringEnd(i);
    const key = JSON.parse(text.slice(start, i)) as string;
    // Past the colon to the value, then to the comma or brace that ends it.
    const valueStart = blank(blank(i) + 1);
    let depth = 0;
    let end = valueStart;
    for (i = valueStart; i < text.length; ) {
      const c = text[i] as string;
      if (depth === 0 && (c === "," || c === "}")) break;
      if (c === '"') i = stringEnd(i);
      else {
        if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") depth--;
        i++;
      }
      if (!/\s/.test(c)) end = i;
    }
    list.push({ key, start, valueStart, end });
    if (text[i] === ",") i = blank(i + 1);
  }
  return { open, list };
}

/** A member's value as it stands in the text, or null when it isn't there. Of a key that is there twice, the last one counts, as in JSON.parse. */
export function memberText(text: string, key: string): string | null {
  const m = members(text).list.findLast((x) => x.key === key);
  return m ? text.slice(m.valueStart, m.end) : null;
}

/** A new value for a member: made from data in the style of the file, or JSON text as it stands. */
export type NewValue = { json: unknown } | { text: string };

/**
 * Sets a member, adds it as the last one, or (null) takes it out. Taking out what this
 * added, or putting back the text that was there, gives back the file from before.
 */
export function setMember(text: string, key: string, value: NewValue | null): string {
  const { open, list } = members(text);
  const at = list.findLastIndex((x) => x.key === key);
  const m = list[at];
  if (value === null) {
    if (!m) return text;
    const before = list[at - 1];
    const after = list[at + 1];
    if (!before && after) return text.slice(0, m.start) + text.slice(after.start);
    return text.slice(0, before ? before.end : open + 1) + text.slice(m.end);
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  // Written like the members that are there: on a line of its own with their indent, or all on one line.
  const lead = list[0] ? /\r?\n[ \t]*$/.exec(text.slice(0, list[0].start))?.[0] : `${newline}  `;
  const indent = lead?.replace(/^\r?\n/, "") ?? "";
  const written = "text" in value ? value.text : lead === undefined ? JSON.stringify(value.json) : JSON.stringify(value.json, null, indent || 2).replace(/\n/g, `${newline}${indent}`);
  if (m) return text.slice(0, m.valueStart) + written + text.slice(m.end);
  const last = list.at(-1);
  const where = last ? last.end : open + 1;
  return `${text.slice(0, where)}${last ? "," : ""}${lead ?? (last ? " " : "")}${JSON.stringify(key)}: ${written}${text.slice(where)}`;
}
