// The shared notes (A9) on the right panel: what each seat told the team, notes you
// write yourself, and "Write AGENTS.md" (the seat roles, into the project's folder).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AgentsResponse, TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";
import { SeatBadge, formatTime } from "./bits.tsx";

/** How many notes the panel shows before "Show all" (A6: "last 5 entries"). */
const NOTES_SHOWN = 5;

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

function NoteForm({ tableId, onDone }: { tableId: number; onDone: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const save = useMutation({
    mutationFn: () => api.addNote(tableId, text),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.notes(tableId) });
      onDone();
    },
  });
  return (
    <form
      className="note-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label className="field__label" htmlFor="note-text">
        Your note for the team
      </label>
      <textarea
        id="note-text"
        className="input textarea note-form__text"
        rows={3}
        maxLength={2000}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
        }}
      />
      <p className="field__help">Every seat reads it before its next task.</p>
      <div className="actions">
        <button type="submit" className="btn btn--primary btn--small" disabled={save.isPending || text.trim() === ""} aria-busy={save.isPending ? "true" : undefined}>
          {save.isPending ? "Saving" : "Save note"}
        </button>
        <button type="button" className="btn btn--text btn--small" onClick={onDone}>
          Cancel
        </button>
      </div>
      {save.error && (
        <p className="inline-error" role="alert">
          {message(save.error)}
        </p>
      )}
    </form>
  );
}

function agentsText(r: AgentsResponse): string {
  if (!r.changed) return `AGENTS.md already lists these roles: ${r.path}`;
  return `${r.created ? "Wrote" : "Updated"} ${r.path}. Commit and push it, so every AI that opens the project sees the lanes.`;
}

export function NotesFeed({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const notes = useQuery({ queryKey: keys.notes(table.id), queryFn: () => api.notes(table.id) });
  const [showAll, setShowAll] = useState(false);
  const [writing, setWriting] = useState(false);
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteNote(id),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.notes(table.id) }),
  });
  const agents = useMutation({ mutationFn: () => api.writeAgents(table.id) });

  let feed;
  if (notes.error) feed = <p className="side-block__empty">Couldn’t load the notes.</p>;
  else if (!notes.data) feed = <p className="side-block__empty">Loading the notes.</p>;
  else if (notes.data.length === 0) feed = <p className="side-block__empty">No notes yet. Seats leave a short note here after each task, and you can add your own.</p>;
  else {
    const shown = showAll ? notes.data : notes.data.slice(0, NOTES_SHOWN);
    feed = (
      <>
        <ol className="notes-feed">
          {shown.map((n) => (
            <li key={n.id} className="notes-feed__item">
              <span className="notes-feed__who">
                {n.seat ? <SeatBadge seat={n.seat} /> : <span>You</span>}
                {n.taskId !== null && <span>task #{n.taskId}</span>}
                <span>{formatTime(n.createdAt)}</span>
              </span>
              <button
                type="button"
                className="btn btn--text btn--small notes-feed__remove"
                aria-label={`Remove the note from ${formatTime(n.createdAt)}`}
                disabled={remove.isPending && remove.variables === n.id}
                onClick={() => remove.mutate(n.id)}
              >
                Remove
              </button>
              <p className="notes-feed__text">{n.text}</p>
            </li>
          ))}
        </ol>
        {notes.data.length > NOTES_SHOWN && (
          <button type="button" className="btn btn--text btn--small notes-feed__more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show the latest 5" : `Show all ${notes.data.length}`}
          </button>
        )}
      </>
    );
  }

  return (
    <>
      {feed}
      {remove.error && (
        <p className="inline-error" role="alert">
          {message(remove.error)}
        </p>
      )}
      {writing ? (
        <NoteForm tableId={table.id} onDone={() => setWriting(false)} />
      ) : (
        <div className="actions">
          <button type="button" className="btn btn--small" onClick={() => setWriting(true)}>
            Add a note
          </button>
          <button
            type="button"
            className="btn btn--text btn--small"
            title="Writes the seat roles into AGENTS.md in the project folder. You commit it."
            disabled={agents.isPending}
            aria-busy={agents.isPending ? "true" : undefined}
            onClick={() => agents.mutate()}
          >
            {agents.isPending ? "Writing" : "Write AGENTS.md"}
          </button>
        </div>
      )}
      {agents.data && (
        <p className="field__help" role="status">
          {agentsText(agents.data)}
        </p>
      )}
      {agents.error && (
        <p className="inline-error" role="alert">
          {message(agents.error)}
        </p>
      )}
    </>
  );
}
