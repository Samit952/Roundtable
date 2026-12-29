// "Write AGENTS.md" (A9): the seat roles, written into the table's own folder so
// AIs used outside Roundtable know the lanes too. Only on a click, never
// committed or pushed by Roundtable: the user commits it. Anything else in an
// existing AGENTS.md is kept; only the part between the markers is replaced.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SEAT_INFO, type TableInfo } from "../../shared/types.js";
import { redactSecrets } from "../secrets.js";

export const AGENTS_FILE = "AGENTS.md";
const START = "<!-- roundtable:start -->";
const END = "<!-- roundtable:end -->";

/** The Roundtable part of AGENTS.md, markers included. */
export function agentsSection(table: Pick<TableInfo, "seats" | "chairSeat">): string {
  const lines = [
    START,
    "## Who works on what (Roundtable)",
    "",
    "Several AIs work on this project through Roundtable. Each has a lane:",
    "",
  ];
  for (const s of table.seats.filter((x) => x.enabled)) {
    const chair = s.seat === table.chairSeat ? " (Chair: plans and checks the work)" : "";
    const role = redactSecrets((s.role || SEAT_INFO[s.seat].defaultRole).replace(/\s+/g, " ").trim());
    lines.push(`- **${SEAT_INFO[s.seat].name}**${chair}: ${role}`);
  }
  lines.push(
    "",
    "If you work here outside Roundtable, keep to your lane and leave the others' work alone.",
    "Work on a branch and leave merging to the user. Never commit `.env` files or other secrets.",
    "Roundtable keeps its task files in `.roundtable/`, which is never committed.",
    END,
  );
  return lines.join("\n");
}

/** The new AGENTS.md: the section swapped in, added to the end, or a new file. Keeps the file's line endings. Throws when it can't tell where its own part ends. */
export function mergeAgents(existing: string | null, section: string): string {
  if (existing === null || existing.trim() === "") return `# Agents\n\n${section}\n`;
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lf = existing.replace(/\r\n/g, "\n");
  const start = lf.indexOf(START);
  const end = start === -1 ? -1 : lf.indexOf(END, start);
  const next = start === -1 ? -1 : lf.indexOf(START, start + START.length);
  if (start !== -1 && (end === -1 || (next !== -1 && next < end))) {
    throw new Error(`the line ${END} is gone, so Roundtable can't tell its part from your own rules and left the file alone. Put that line back below Roundtable's part, or delete the line ${START} above it, and try again`);
  }
  const merged = start !== -1 ? lf.slice(0, start) + section + lf.slice(end + END.length) : `${lf.replace(/\n*$/, "")}\n\n${section}\n`;
  return merged.replace(/\n/g, eol);
}

export type AgentsResult = { path: string; created: boolean; changed: boolean };

/** The file's text. Throws when it isn't UTF-8: written back as UTF-8, letters in another encoding would be lost. */
function readUtf8(file: string): string {
  const bytes = readFileSync(file);
  try {
    // ignoreBOM keeps a mark at the start in the text, so it is written back too.
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {
    // not UTF-8
  }
  throw new Error(`the file isn't saved as UTF-8, so Roundtable left it alone. Open it in an editor, save it as UTF-8 and try again: ${file}`);
}

/** Writes AGENTS.md into the table's folder. */
export function writeAgents(table: Pick<TableInfo, "path" | "seats" | "chairSeat">): AgentsResult {
  if (!existsSync(table.path)) throw new Error(`The table's folder is gone: ${table.path}`);
  const file = path.join(table.path, AGENTS_FILE);
  const existing = existsSync(file) ? readUtf8(file) : null;
  const next = mergeAgents(existing, agentsSection(table));
  if (next !== existing) writeFileSync(file, next, "utf8");
  return { path: file, created: existing === null, changed: next !== existing };
}
