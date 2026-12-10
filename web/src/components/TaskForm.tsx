import { useState, type FormEvent } from "react";
import { SEAT_INFO, type SeatId, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { dependents } from "../graph.ts";

export type TaskDraft = { title: string; details: string; seat: SeatId | null; acceptance: string[]; dependsOn: number[] };

type Props = {
  table: TableInfo;
  tasks: TaskInfo[];
  /** The task being edited; undefined for a new task. */
  task?: TaskInfo;
  busy: boolean;
  error: string | null;
  onSave: (draft: TaskDraft) => void;
  onCancel: () => void;
};

export function TaskForm({ table, tasks, task, busy, error, onSave, onCancel }: Props) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [details, setDetails] = useState(task?.details ?? "");
  const [seat, setSeat] = useState<SeatId | null>(task?.seat ?? null);
  const [acceptance, setAcceptance] = useState((task?.acceptance ?? []).join("\n"));
  const [dependsOn, setDependsOn] = useState<number[]>(task?.dependsOn ?? []);
  const [titleMissing, setTitleMissing] = useState(false);

  // A task can't wait for itself or for anything that already waits for it.
  const blocked = task ? new Set([task.id, ...dependents(tasks, task.id)]) : new Set<number>();
  const choices = tasks.filter((t) => !blocked.has(t.id));
  const seats = table.seats.filter((s) => s.enabled || s.seat === task?.seat);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim() === "") {
      setTitleMissing(true);
      document.getElementById("task-title")?.focus();
      return;
    }
    onSave({
      title: title.trim(),
      details,
      seat,
      acceptance: acceptance.split("\n").map((l) => l.trim()).filter(Boolean),
      dependsOn,
    });
  }

  return (
    <form className="task-form" onSubmit={submit} noValidate>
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
          aria-invalid={titleMissing ? "true" : undefined}
          aria-describedby="task-title-help"
          onChange={(e) => {
            setTitle(e.target.value);
            setTitleMissing(false);
          }}
        />
        <span id="task-title-help" className={titleMissing ? "field__help error-text" : "field__help"}>
          {titleMissing ? "Give the task a title." : "Short and specific, like “Add an Instagram link to the footer”."}
        </span>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="task-details">
          Details
        </label>
        <textarea id="task-details" name="details" className="input textarea" rows={5} value={details} onChange={(e) => setDetails(e.target.value)} />
        <span className="field__help">What to do, in plain words.</span>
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
          {seats.map((s) => (
            <option key={s.seat} value={s.seat}>
              {SEAT_INFO[s.seat].name}
              {s.role ? `: ${s.role}` : ""}
            </option>
          ))}
        </select>
        <span className="field__help" />
      </div>

      <div className="field">
        <label className="field__label" htmlFor="task-acceptance">
          Done when
        </label>
        <textarea
          id="task-acceptance"
          name="acceptance"
          className="input textarea"
          rows={4}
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

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy ? "true" : undefined}>
          {task ? "Save changes" : "Add task"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
