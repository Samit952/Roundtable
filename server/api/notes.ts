// Routes: the shared notes feed (A9), notes the user writes, and "Write AGENTS.md".
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import type { AgentsResponse, NoteInfo, NotesResponse } from "../../shared/types.js";
import { addNote, countNotes, deleteNote, latestNotes, listNotes } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import type { EventBus } from "../events.js";
import { writeAgents } from "../git/agents-md.js";
import { redactSecrets } from "../secrets.js";

/** Longest note the user can write. Seats get 1 to 5 lines; a person may need a little more. */
export const MAX_NOTE = 2000;

/** All your notes at a table together. Every prompt holds all of them, so there has to be an end. */
export const MAX_NOTES_TOTAL = 20_000;

const id = z.coerce.number().int().positive();
const noteBody = z.object({ tableId: z.number().int().positive(), text: z.string() });

export function notesApi(db: Database, bus: EventBus): Hono {
  const api = new Hono();

  // Newest first. ?all=1 gives every note, also the seats' old ones.
  api.get("/notes", (c) => {
    const tableId = id.safeParse(c.req.query("tableId"));
    if (!tableId.success) return c.json({ error: "Say which table: ?tableId=" }, 400);
    if (!getTable(db, tableId.data)) return c.json({ error: "No such table" }, 404);
    return c.json<NotesResponse>({ notes: listNotes(db, tableId.data, c.req.query("all") === "1" ? -1 : undefined), total: countNotes(db, tableId.data) });
  });

  // A note from the user. Every seat reads it in CONTEXT.md from its next run on.
  api.post("/notes", async (c) => {
    const body = noteBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Write the note first" }, 400);
    const text = body.data.text.trim();
    if (!text) return c.json({ error: "Write the note first" }, 400);
    if (text.length > MAX_NOTE) return c.json({ error: `Keep a note under ${MAX_NOTE.toLocaleString("en")} characters.` }, 400);
    if (!getTable(db, body.data.tableId)) return c.json({ error: "No such table" }, 404);
    const yours = latestNotes(db, body.data.tableId, 0).reduce((n, x) => n + x.text.length, 0);
    if (yours + text.length > MAX_NOTES_TOTAL) {
      return c.json({ error: `Your notes at this table would pass ${MAX_NOTES_TOTAL.toLocaleString("en")} characters, and every AI reads all of them. Remove one you no longer need first.` }, 400);
    }
    // A14 rule 6: secrets never reach notes, and notes reach every prompt.
    const note = addNote(db, { tableId: body.data.tableId, taskId: null, seat: null, text: redactSecrets(text) });
    bus.publish({ type: "notes", tableId: note.tableId });
    return c.json<NoteInfo>(note, 201);
  });

  // Removes a wrong or stale note, so the seats stop reading it.
  api.delete("/notes/:id", (c) => {
    const noteId = id.safeParse(c.req.param("id"));
    const gone = noteId.success ? deleteNote(db, noteId.data) : null;
    if (!gone) return c.json({ error: "No such note" }, 404);
    bus.publish({ type: "notes", tableId: gone.tableId });
    return c.json({ ok: true });
  });

  // Writes the seat roles into AGENTS.md in the table's own folder. The user commits it.
  api.post("/tables/:id/agents-md", (c) => {
    const tableId = id.safeParse(c.req.param("id"));
    const table = tableId.success ? getTable(db, tableId.data) : null;
    if (!table) return c.json({ error: "No such table" }, 404);
    try {
      return c.json<AgentsResponse>(writeAgents(table));
    } catch (err) {
      return c.json({ error: `Couldn't write AGENTS.md: ${err instanceof Error ? err.message : String(err)}` }, 400);
    }
  });

  return api;
}
