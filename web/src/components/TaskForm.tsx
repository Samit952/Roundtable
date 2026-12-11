// New task: one box ("What do you want done?") and Add; the rest waits under
// More options. Editing shows every field.
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { SEAT_INFO, type SeatConfig, type SeatId, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { dependents } from "../graph.ts";
import { titleFrom } from "../../../shared/chat.ts";
import { isPending } from "../taskMutations.ts";

/** A seat as a dropdown choice. Off seats can still be picked: saving turns them on. */
export function seatOptionText(s: SeatConfig): string {
  const name = SEAT_INFO[s.seat].name;
  if (!s.enabled) return `${name} (off, turn on)`;
  return s.role ? `${name}: ${s.role}` : name;
}

export type TaskDraft = {
  title: string;
  details: string;
  seat: SeatId | null;
  acceptance: string[];
  dependsOn: number[];
  /** Left as one line: the Chair fills in the rest later. */
  chairFills?: boolean;
};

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
  /** What the user typed last time, when a save failed and the form came back. */
  initial?: TaskDraft | undefined;
  busy: boolean;
  error: string | null;
  onSave: (draft: TaskDraft) => void;
  onCancel: () => void;
};

export function TaskForm({ table, tasks, task, initial, busy, error, onSave, onCancel }: Props) {
  const isNew = !task;
  const start = initial ?? task;
  const [request, setRequest] = useState("");
  const [more, setMore] = useState(false);
  const [title, setTitle] = useState(start?.title ?? "");
  const [details, setDetails] = useState(start?.details ?? "");
  const [seat, setSeat] = useState<SeatId | null>(start?.seat ?? null);
  const [acceptance, setAcceptance] = useState((start?.acceptance ?? []).join("\n"));
  const [dependsOn, setDependsOn] = useState<number[]>(start?.dependsOn ?? []);
  const [missing, setMissing] = useState(false);

  // A task can't wait for itself or for anything that already waits for it.
  const blocked = task ? new Set([task.id, ...dependents(tasks, task.id)]) : new Set<number>();
  const choices = tasks.filter((t) => !blocked.has(t.id) && !isPending(t));
  const seatOff = seat !== null && table.seats.find((s) => s.seat === seat)?.enabled === false;

  function submit(e: FormEvent) {
    e.preventDefault();
    const criteria = acceptance.split("\n").map((l) => l.trim()).filter(Boolean);
    const said = request.trim();
    if (isNew) {
      if (said === "" && title.trim() === "") {
        setMissing(true);
        document.getElementById("task-request")?.focus();
        return;
      }
      const ownTitle = title.trim();
      const ownDetails = details.trim();
      const finalTitle = ownTitle || titleFrom(said);
      onSave({
        title: finalTitle,
        details: ownDetails || (said.toLowerCase() === finalTitle.toLowerCase() ? "" : said),
        seat,
        acceptance: criteria,
        dependsOn,
        // Nothing but the one box filled in: the Chair writes the rest.
        chairFills: !ownTitle && !ownDetails && criteria.length === 0,
      });
      return;
    }
    if (title.trim() === "") {
      setMissing(true);
      document.getElementById("task-title")?.focus();
      return;
    }
    onSave({
      title: title.trim(),
      details,
      seat,
      acceptance: criteria,
      dependsOn,
      // Adding a done-when list means it's no longer a one-liner.
      chairFills: (task?.chairFills ?? false) && criteria.length === 0,
    });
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
          maxLength={200}
          value={title}
          aria-invalid={!isNew && missing ? "true" : undefined}
          aria-describedby="task-title-help"
          onChange={(e) => {
            setTitle(e.target.value);
            setMissing(false);
          }}
        />
        <span id="task-title-help" className={!isNew && missing ? "field__help error-text" : "field__help"}>
          {!isNew && missing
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
        <textarea id="task-details" name="details" className="input textarea" rows={isNew ? 3 : 5} value={details} onChange={(e) => setDetails(e.target.value)} />
        <span className="field__help">{isNew ? "Leave empty and the Chair fills them in." : "What to do, in plain words."}</span>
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
          onChange={(e) => setSeat(e.target.value === "" ? null : (e.target.value as SeatId))}
        >
          <option value="">Let the Chair pick</option>
          {table.seats.map((s) => (
            <option key={s.seat} value={s.seat}>
              {seatOptionText(s)}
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
          onChange={(e) => setAcceptance(e.target.value)}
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
                    onChange={(e) => setDependsOn(e.target.checked ? [...dependsOn, t.id] : dependsOn.filter((d) => d !== t.id))}
                  />
                  <span>
                    <span className="task-card__id">#{t.id}</span> {t.title}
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
            autoFocus
            value={request}
            aria-invalid={missing ? "true" : undefined}
            aria-describedby="task-request-help"
            onKeyDown={submitOnEnter}
            onChange={(e) => {
              setRequest(e.target.value);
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
        <div id="task-more" className="task-form__more" hidden={!more}>
          {fields}
        </div>
      ) : (
        fields
      )}

      <div className="actions">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy}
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
