// New task: one box ("What do you want done?") and Add; the rest waits under
// More options. Editing shows every field.
import { useState, type FormEvent, type KeyboardEvent } from "react";
import type { SeatId, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { dependents } from "../graph.ts";
import { useUsage } from "../lib/hooks.ts";
import { tooLong } from "../lib/meta.ts";
import { seatChoices } from "../lib/seats.ts";
import { MAX_TITLE, formFields, newTask, type TaskEdits } from "../lib/taskEdits.ts";
import { isPending } from "../taskMutations.ts";

/** Enter submits, Shift+Enter makes a new line. */
export function submitOnEnter(e: KeyboardEvent<HTMLTextAreaElement>): void {
  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

type Props = {
  table: TableInfo;
  tasks: TaskInfo[];
  /** The task being edited; undefined for a new task. */
  task?: TaskInfo;
  /** What you changed so far. It's kept outside the form, so closing it loses nothing. */
  edits: TaskEdits;
  onEdit: (edits: TaskEdits) => void;
  busy: boolean;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
};

export function TaskForm({ table, tasks, task, edits, onEdit, busy, error, onSave, onCancel }: Props) {
  const isNew = !task;
  const usage = useUsage();
  const { title, details, seat, acceptance, dependsOn } = formFields(task, edits);
  const request = edits.request ?? "";
  // Only a one-line task goes to the Chair, which writes the rest and picks the seat.
  const forChair = task ? task.chairFills : newTask(edits, []).chairFills;
  const [more, setMore] = useState(() => !!(edits.title || edits.details || edits.acceptance || edits.seat || edits.waits));
  // The AI at work and the Chair's check go by these words, so the server keeps them until that is over.
  const locked = task !== undefined && (task.running || task.state === "checking");
  const [missing, setMissing] = useState(false);
  // While it's being saved, what you see is what is saved.
  const edit = (patch: TaskEdits) => {
    if (!busy) onEdit({ ...edits, ...patch });
  };

  // A task can't wait for itself or for anything that already waits for it.
  const blocked = task ? new Set([task.id, ...dependents(tasks, task.id)]) : new Set<number>();
  // Nothing has to wait for a finished one.
  const choices = tasks.filter((t) => !blocked.has(t.id) && !isPending(t) && (t.state !== "done" || dependsOn.includes(t.id)));
  const seatOff = seat !== null && table.seats.find((s) => s.seat === seat)?.enabled === false;
  const titleTooLong = tooLong(title.trim(), MAX_TITLE);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || titleTooLong) return; // Enter submits a form even while its button is off
    if (title.trim() === "" && (!isNew || request.trim() === "")) {
      setMissing(true);
      document.getElementById(isNew ? "task-request" : "task-title")?.focus();
      return;
    }
    onSave();
  }

  const fields = (
    <>
      <div className="field">
        <label className="field__label" htmlFor="task-title">
          Title
        </label>
        <input
          id="task-title"
          name="title"
          className="input"
          type="text"
          autoComplete="off"
          value={title}
          disabled={locked}
          aria-invalid={titleTooLong || (!isNew && missing) ? "true" : undefined}
          aria-describedby="task-title-help"
          onChange={(e) => {
            edit({ title: e.target.value });
            setMissing(false);
          }}
        />
        <span id="task-title-help" className={titleTooLong || (!isNew && missing) ? "field__help error-text" : "field__help"}>
          {titleTooLong
            ? titleTooLong
            : !isNew && missing
              ? "Give the task a title."
              : isNew
                ? "Leave empty to use the first few words above."
                : "Short and specific, like “Add an Instagram link to the footer”."}
        </span>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="task-details">
          Details
        </label>
        <textarea id="task-details" name="details" className="input textarea" rows={isNew ? 3 : 5} value={details} disabled={locked} onChange={(e) => edit({ details: e.target.value })} />
        <span className="field__help">{isNew ? `Goes under what you wrote above.${forChair ? " Leave empty and the Chair fills them in." : ""}` : "What to do, in plain words."}</span>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="task-seat">
          Seat
        </label>
        <select
          id="task-seat"
          name="seat"
          className="input select"
          value={seat ?? ""}
          disabled={locked}
          onChange={(e) => edit({ seat: e.target.value === "" ? null : (e.target.value as SeatId) })}
        >
          <option value="">{forChair ? "Let the Chair pick" : "Pick when it starts"}</option>
          {seatChoices(table, usage, { off: true, current: seat }).map((s) => (
            <option key={s.seat} value={s.seat}>
              {s.text}
            </option>
          ))}
        </select>
        <span className="field__help">{seatOff ? "Saving turns this seat on at this table." : ""}</span>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="task-acceptance">
          Done when
        </label>
        <textarea
          id="task-acceptance"
          name="acceptance"
          className="input textarea"
          rows={isNew ? 3 : 4}
          value={acceptance}
          disabled={locked}
          onChange={(e) => edit({ acceptance: e.target.value })}
        />
        <span className="field__help">One checkable point per line.</span>
      </div>

      {choices.length > 0 && (
        <fieldset className="field deps">
          <legend className="field__label">Waits for</legend>
          <ul className="deps__list">
            {choices.map((t) => (
              <li key={t.id}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={dependsOn.includes(t.id)}
                    onChange={(e) => edit({ waits: { ...edits.waits, [t.id]: e.target.checked } })}
                  />
                  <span>
                    <span className="task-card__id">#{t.id}</span> <bdi>{t.title}</bdi>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </>
  );

  return (
    <form className="task-form" onSubmit={submit} noValidate>
      {locked && <p className="field__help">An AI is working on this, or it is being checked. Its AI and its text can change once that's done, or after you stop it.</p>}
      {isNew && (
        <div className="field">
          <label className="field__label field__label--big" htmlFor="task-request">
            What do you want done?
          </label>
          <textarea
            id="task-request"
            name="request"
            className="input textarea textarea--big"
            rows={4}
            data-autofocus
            value={request}
            aria-invalid={missing ? "true" : undefined}
            aria-describedby="task-request-help"
            onKeyDown={submitOnEnter}
            onChange={(e) => {
              edit({ request: e.target.value });
              setMissing(false);
            }}
          />
          <span id="task-request-help" className={missing ? "field__help error-text" : "field__help"}>
            {missing ? "Say what you want done." : "Enter adds it, Shift+Enter starts a new line."}
          </span>
        </div>
      )}

      {isNew && (
        <button type="button" className="link-btn more-toggle" aria-expanded={more} aria-controls="task-more" onClick={() => setMore((m) => !m)}>
          {more ? "Fewer options" : "More options"}
        </button>
      )}
      {isNew ? (
        <div id="task-more" className="task-form__more" hidden={!more && !titleTooLong}>
          {fields}
        </div>
      ) : (
        fields
      )}

      <div className="actions">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || titleTooLong !== null}
          aria-busy={busy ? "true" : undefined}
          aria-describedby={error ? "task-form-error" : undefined}
        >
          {busy ? "Saving" : task ? "Save changes" : "Add"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        {error && (
          <p id="task-form-error" className="inline-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
