// The task drawer: a side sheet over the right column. Shows one task, edits it,
// moves it along the A7 states, deletes it, or makes a new one.
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  SEAT_INFO,
  STARTABLE_STATES,
  STATE_LABELS,
  TASK_TRANSITIONS,
  canStartSeat,
  type SeatId,
  type TableInfo,
  type TaskInfo,
  type TaskState,
} from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useCreateTask, useStartTask, useStopTask, useUpdateTask } from "../taskMutations.ts";
import { ChairFillsTag, SeatBadge, StateChip, formatTime, roundText, waitingOnYou } from "./bits.tsx";
import { RunLog } from "./RunLog.tsx";
import { TaskForm, seatOptionText, type TaskDraft } from "./TaskForm.tsx";

type Props = {
  table: TableInfo;
  tasks: TaskInfo[];
  /** A task id, or "new" for the new-task form. */
  open: number | "new";
  onClose: () => void;
  onSelect: (id: number) => void;
};

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

export function TaskDrawer({ table, tasks, open, onClose, onSelect }: Props) {
  const ref = useRef<HTMLElement>(null);
  const task = open === "new" ? undefined : tasks.find((t) => t.id === open);

  // Focus moves into the drawer when it opens and goes back where it was when it closes.
  // Read during the first render, before anything inside the drawer takes focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    // A field inside may have focused itself already (the new-task box does).
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => before?.focus?.();
  }, [before]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  let body: ReactNode;
  let heading: string;
  if (open === "new") {
    heading = "New task";
    body = <NewTask table={table} tasks={tasks} onCreated={onSelect} onCancel={onClose} />;
  } else if (!task) {
    heading = "Task not found";
    body = <p className="drawer__empty">This task was deleted, maybe in another tab.</p>;
  } else {
    heading = task.title;
    body = <TaskView key={task.id} table={table} tasks={tasks} task={task} onClose={onClose} onSelect={onSelect} />;
  }

  return (
    <aside ref={ref} className="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-head" tabIndex={-1}>
      <div className="drawer__head">
        <h2 id="drawer-head">{heading}</h2>
        <button type="button" className="btn btn--text" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="drawer__body">{body}</div>
    </aside>
  );
}

function NewTask({ table, tasks, onCreated, onCancel }: { table: TableInfo; tasks: TaskInfo[]; onCreated: (id: number) => void; onCancel: () => void }) {
  // The new task shows in the list and graph at once; the drawer opens it once it's saved.
  const create = useCreateTask(table);
  return (
    <TaskForm
      table={table}
      tasks={tasks}
      busy={create.isPending}
      error={create.error ? message(create.error) : null}
      onSave={(d) => create.mutate(d, { onSuccess: (t) => onCreated(t.id) })}
      onCancel={onCancel}
    />
  );
}

function TaskView({ table, tasks, task, onClose, onSelect }: { table: TableInfo; tasks: TaskInfo[]; task: TaskInfo; onClose: () => void; onSelect: (id: number) => void }) {
  const [editing, setEditing] = useState(false);
  // A failed save brings the form back with what was typed.
  const [draft, setDraft] = useState<TaskDraft | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pickingSeat, setPickingSeat] = useState(false);

  const save = useUpdateTask(table, task.id);
  const move = useUpdateTask(table, task.id);
  // Deleting waits for the server, so a failure can show next to its button.
  const remove = useMutation({ mutationFn: () => api.deleteTask(task.id), onSuccess: onClose });
  const start = useStartTask(table, task.id);
  const stop = useStopTask(table, task.id);

  if (editing) {
    return (
      <TaskForm
        table={table}
        tasks={tasks}
        task={task}
        initial={draft}
        busy={save.isPending}
        error={save.error ? message(save.error) : null}
        onSave={(d) => {
          setDraft(d);
          setEditing(false); // shown at once; the form comes back if the server says no
          save.mutate(d, {
            onSuccess: () => setDraft(undefined),
            onError: () => setEditing(true),
          });
        }}
        onCancel={() => {
          save.reset();
          setDraft(undefined);
          setEditing(false);
        }}
      />
    );
  }

  const failedMove = move.error ? move.variables?.state : undefined;
  const startMove = (s: TaskState) => {
    move.reset();
    setPickingSeat(false);
    move.mutate({ state: s });
  };

  // Claude Code tasks (and tasks with no seat yet) start a real run instead of a hand move to Working.
  const runnable = task.seat === null || canStartSeat(task.seat);
  const canStart = runnable && !task.running && (STARTABLE_STATES as readonly TaskState[]).includes(task.state);
  const onStart = () => {
    start.reset();
    if (task.seat === null) setPickingSeat(true);
    else start.mutate(undefined);
  };

  const waitsFor = tasks.filter((t) => task.dependsOn.includes(t.id));
  const neededBy = tasks.filter((t) => t.dependsOn.includes(task.id));
  const nextStates = TASK_TRANSITIONS[task.state].filter((s) => !(runnable && s === "working"));
  const round = roundText(task.round, table.maxRounds);
  const waiting = waitingOnYou(task);

  return (
    <div className="task-view">
      <div className="task-view__status">
        <StateChip state={task.state} />
        <SeatBadge seat={task.seat} />
        <ChairFillsTag task={task} />
        {round && <span className="measured">{round}</span>}
      </div>
      {waiting && <p className="notice notice--ask">{waiting}</p>}

      <section className="task-view__part" aria-labelledby="tv-details">
        <h3 id="tv-details">Details</h3>
        {task.details ? <p className="task-view__details">{task.details}</p> : <p className="drawer__empty">No details.</p>}
      </section>

      <section className="task-view__part" aria-labelledby="tv-done">
        <h3 id="tv-done">Done when</h3>
        {task.acceptance.length > 0 ? (
          <ul className="criteria">
            {task.acceptance.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        ) : (
          <p className="drawer__empty">No criteria yet. Add some so the check knows what done means.</p>
        )}
      </section>

      {(waitsFor.length > 0 || neededBy.length > 0) && (
        <section className="task-view__part" aria-labelledby="tv-order">
          <h3 id="tv-order">Order</h3>
          <dl className="links">
            {waitsFor.length > 0 && (
              <>
                <dt>Waits for</dt>
                <dd>
                  <TaskLinks tasks={waitsFor} onSelect={onSelect} />
                </dd>
              </>
            )}
            {neededBy.length > 0 && (
              <>
                <dt>Needed by</dt>
                <dd>
                  <TaskLinks tasks={neededBy} onSelect={onSelect} />
                </dd>
              </>
            )}
          </dl>
        </section>
      )}

      {(task.running || canStart) && (
        <section className="task-view__part" aria-labelledby="tv-run">
          <h3 id="tv-run">Run</h3>
          {task.running ? (
            <div className="run-bar">
              <p className="run-bar__text">
                {SEAT_INFO[task.seat ?? "claude"].name} is working in its own copy of the project{task.branch ? `, on ${task.branch}` : ""}.
              </p>
              <span className="action-slot">
                <button
                  type="button"
                  className="btn btn--danger btn--small"
                  disabled={stop.isPending}
                  aria-describedby={stop.error ? "stop-error" : undefined}
                  onClick={() => stop.mutate()}
                >
                  {stop.isPending ? "Stopping" : "Stop"}
                </button>
                {stop.error && (
                  <span id="stop-error" className="inline-error" role="alert">
                    {message(stop.error)}
                  </span>
                )}
              </span>
            </div>
          ) : (
            <div className="run-bar">
              <p className="run-bar__text">
                {task.seat === null
                  ? "Pick Claude Code to run it now, or a seat to move it by hand."
                  : `${SEAT_INFO[task.seat].name} works on a new rt/ branch in its own folder. Your folder stays as it is.`}
              </p>
              <span className="action-slot">
                <button
                  type="button"
                  className="btn btn--primary btn--small"
                  disabled={start.isPending || pickingSeat}
                  aria-expanded={task.seat === null ? pickingSeat : undefined}
                  aria-describedby={start.error && !pickingSeat ? "start-error" : undefined}
                  onClick={onStart}
                >
                  {start.isPending ? "Starting" : task.runId !== null ? "Start again" : "Start"}
                </button>
                {start.error && !pickingSeat && (
                  <span id="start-error" className="inline-error" role="alert">
                    {message(start.error)}
                  </span>
                )}
              </span>
            </div>
          )}
          {pickingSeat && task.seat === null && !task.running && (
            <SeatPicker
              table={table}
              hand={TASK_TRANSITIONS[task.state].includes("working")}
              busy={start.isPending || move.isPending}
              error={start.error ? message(start.error) : move.error ? message(move.error) : null}
              onStart={(seat) => {
                const done = { onSuccess: () => setPickingSeat(false) };
                if (canStartSeat(seat)) start.mutate({ seat }, done);
                else move.mutate({ seat, state: "working" }, done);
              }}
              onCancel={() => {
                start.reset();
                move.reset();
                setPickingSeat(false);
              }}
            />
          )}
        </section>
      )}

      <section className="task-view__part" aria-labelledby="tv-move">
        <h3 id="tv-move">Move</h3>
        {task.running ? (
          <p className="drawer__empty">Stop the run to move this task by hand.</p>
        ) : nextStates.length > 0 ? (
          <div className="actions">
            {nextStates.map((s) => {
              const failed = failedMove === s && !pickingSeat;
              return (
                <span key={s} className="action-slot">
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={move.isPending}
                    aria-describedby={failed ? `move-error-${s}` : undefined}
                    onClick={() => startMove(s)}
                  >
                    To {STATE_LABELS[s].toLowerCase()}
                  </button>
                  {failed && move.error && (
                    <span id={`move-error-${s}`} className="inline-error" role="alert">
                      {message(move.error)}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        ) : (
          <p className="drawer__empty">{task.state === "done" ? "Done is the end of the line." : "Start, above, is the way on from here."}</p>
        )}
      </section>

      <section className="task-view__part" aria-labelledby="tv-runs">
        <h3 id="tv-runs">Log</h3>
        {task.runId !== null ? (
          <RunLog runId={task.runId} running={task.running} label={`Log of task ${task.id}`} />
        ) : (
          <p className="drawer__empty">Nothing has run yet. The live log shows here once a seat works on this task.</p>
        )}
      </section>

      <p className="task-view__times measured">
        Made {formatTime(task.createdAt)}, changed {formatTime(task.updatedAt)}
      </p>

      <div className="task-view__foot">
        {confirmDelete ? (
          <div className="confirm" role="group" aria-label="Confirm delete">
            <p>
              Delete this task?{neededBy.length > 0 ? ` ${neededBy.length === 1 ? "One task waits" : `${neededBy.length} tasks wait`} for it and will stop waiting.` : ""}
            </p>
            <div className="actions">
              <button type="button" className="btn btn--danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
                Delete
              </button>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
            </div>
            {remove.error && (
              <p className="error-text" role="alert">
                {message(remove.error)}
              </p>
            )}
          </div>
        ) : (
          <div className="actions">
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button type="button" className="btn btn--text" disabled={task.running} title={task.running ? "Stop the run first" : undefined} onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Starting a task with no seat asks for one right here, instead of failing.
 * Claude Code comes first and is picked already: it runs at once. With `hand`,
 * the other seats are listed too and move the task to Working by hand.
 */
function SeatPicker({ table, hand, busy, error, onStart, onCancel }: {
  table: TableInfo;
  hand: boolean;
  busy: boolean;
  error: string | null;
  onStart: (seat: SeatId) => void;
  onCancel: () => void;
}) {
  const seats = [...table.seats]
    .filter((s) => hand || canStartSeat(s.seat))
    .sort((a, b) => Number(canStartSeat(b.seat)) - Number(canStartSeat(a.seat)));
  const [seat, setSeat] = useState<SeatId | "">(seats.some((s) => s.seat === "claude") ? "claude" : "");
  const [missing, setMissing] = useState(false);
  const problem = missing ? "Choose a seat first." : error;
  return (
    <form
      className="seat-picker"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (seat === "") {
          setMissing(true);
          return;
        }
        onStart(seat);
      }}
    >
      <label className="field__label" htmlFor="start-seat">
        Pick a seat to start it
      </label>
      <div className="seat-picker__row">
        <select
          id="start-seat"
          className="input select"
          value={seat}
          autoFocus
          aria-invalid={missing ? "true" : undefined}
          aria-describedby={problem ? "start-seat-error" : undefined}
          onChange={(e) => {
            setSeat(e.target.value as SeatId | "");
            setMissing(false);
          }}
        >
          <option value="">Choose a seat</option>
          {seats.map((s) => (
            <option key={s.seat} value={s.seat}>
              {seatOptionText(s)}
              {hand && !canStartSeat(s.seat) ? " (by hand)" : ""}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn--primary btn--small" disabled={busy} aria-busy={busy ? "true" : undefined}>
          {busy ? "Starting" : "Start"}
        </button>
        <button type="button" className="btn btn--text btn--small" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem && (
        <p id="start-seat-error" className="inline-error" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

function TaskLinks({ tasks, onSelect }: { tasks: TaskInfo[]; onSelect: (id: number) => void }) {
  return (
    <ul className="task-links">
      {tasks.map((t) => (
        <li key={t.id}>
          <button type="button" className="link-btn" onClick={() => onSelect(t.id)}>
            <span className="task-card__id">#{t.id}</span> {t.title}
          </button>
          <StateChip state={t.state} />
        </li>
      ))}
    </ul>
  );
}
