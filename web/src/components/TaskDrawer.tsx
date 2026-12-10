// The task drawer: a side sheet over the right column. Shows one task, edits it,
// moves it along the A7 states, deletes it, or makes a new one.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { STATE_LABELS, TASK_TRANSITIONS, type TableInfo, type TaskInfo, type TaskState } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";
import { SeatBadge, StateChip, formatTime, roundText, waitingOnYou } from "./bits.tsx";
import { TaskForm, type TaskDraft } from "./TaskForm.tsx";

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
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => before?.focus?.();
  }, []);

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
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (d: TaskDraft) => api.createTask({ tableId: table.id, ...d }),
    // Wait for the list to hold the new task so the drawer doesn't flash "not found".
    onSuccess: async (t) => {
      await qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
      onCreated(t.id);
    },
  });
  return (
    <TaskForm
      table={table}
      tasks={tasks}
      busy={create.isPending}
      error={create.error ? message(create.error) : null}
      onSave={(d) => create.mutate(d)}
      onCancel={onCancel}
    />
  );
}

function TaskView({ table, tasks, task, onClose, onSelect }: { table: TableInfo; tasks: TaskInfo[]; task: TaskInfo; onClose: () => void; onSelect: (id: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({ mutationFn: (d: TaskDraft) => api.updateTask(task.id, d), onSuccess: () => setEditing(false) });
  const move = useMutation({ mutationFn: (state: TaskState) => api.updateTask(task.id, { state }) });
  const remove = useMutation({ mutationFn: () => api.deleteTask(task.id), onSuccess: onClose });

  if (editing) {
    return (
      <TaskForm
        table={table}
        tasks={tasks}
        task={task}
        busy={save.isPending}
        error={save.error ? message(save.error) : null}
        onSave={(d) => save.mutate(d)}
        onCancel={() => {
          save.reset();
          setEditing(false);
        }}
      />
    );
  }

  const waitsFor = tasks.filter((t) => task.dependsOn.includes(t.id));
  const neededBy = tasks.filter((t) => t.dependsOn.includes(task.id));
  const nextStates = TASK_TRANSITIONS[task.state];
  const round = roundText(task.round, table.maxRounds);
  const waiting = waitingOnYou(task);

  return (
    <div className="task-view">
      <div className="task-view__status">
        <StateChip state={task.state} />
        <SeatBadge seat={task.seat} />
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

      <section className="task-view__part" aria-labelledby="tv-move">
        <h3 id="tv-move">Move</h3>
        {nextStates.length > 0 ? (
          <div className="actions">
            {nextStates.map((s) => (
              <button
                key={s}
                type="button"
                className="btn btn--small"
                disabled={move.isPending}
                onClick={() => move.mutate(s)}
              >
                To {STATE_LABELS[s].toLowerCase()}
              </button>
            ))}
          </div>
        ) : (
          <p className="drawer__empty">Done is the end of the line.</p>
        )}
        {move.error && (
          <p className="error-text" role="alert">
            {message(move.error)}
          </p>
        )}
      </section>

      <section className="task-view__part" aria-labelledby="tv-runs">
        <h3 id="tv-runs">Log, changes and checks</h3>
        <p className="drawer__empty">Nothing has run yet. The live log, the diff summary and the check results show here once a seat works on this task.</p>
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
            <button type="button" className="btn btn--text" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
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
