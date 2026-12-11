// The task drawer: a side sheet over the right column. Shows one task, edits it,
// moves it along the A7 states, deletes it, or makes a new one.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  SEAT_INFO,
  STARTABLE_STATES,
  STATE_LABELS,
  TASK_TRANSITIONS,
  type SeatId,
  type TableInfo,
  type TaskInfo,
  type TaskState,
} from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";
import { useCreateTask, useStartTask, useStopTask, useUpdateTask } from "../taskMutations.ts";
import { useChat, useFill } from "../chairMutations.ts";
import { navigate, planUrl } from "../router.ts";
import { ChairFillsTag, SeatBadge, StateChip, formatTime, queuedText, roundText, waitingOnYou } from "./bits.tsx";
import { CheckHistory, CheckPanel } from "./Checks.tsx";
import { RunHistory, useTaskRuns } from "./RunHistory.tsx";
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

/** The side sheet itself: focus moves in when it opens and back when it closes; Escape closes it. */
export function DrawerShell({ heading, onClose, children }: { heading: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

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

  return (
    <aside ref={ref} className="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-head" tabIndex={-1}>
      <div className="drawer__head">
        <h2 id="drawer-head">{heading}</h2>
        <button type="button" className="btn btn--text" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="drawer__body">{children}</div>
    </aside>
  );
}

export function TaskDrawer({ table, tasks, open, onClose, onSelect }: Props) {
  const task = open === "new" ? undefined : tasks.find((t) => t.id === open);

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
    <DrawerShell heading={heading} onClose={onClose}>
      {body}
    </DrawerShell>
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
  const runs = useTaskRuns(task.id, task.runId !== null);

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

  // Only the runner sets Working: Start runs an automatic seat, or makes a handoff / hands-on task wait for you.
  const canStart = !task.running && (STARTABLE_STATES as readonly TaskState[]).includes(task.state);
  const onStart = () => {
    start.reset();
    if (task.seat === null) setPickingSeat(true);
    else start.mutate(undefined);
  };

  const waitsFor = tasks.filter((t) => task.dependsOn.includes(t.id));
  const neededBy = tasks.filter((t) => t.dependsOn.includes(task.id));
  const nextStates = TASK_TRANSITIONS[task.state].filter((s) => s !== "working");
  const lastRun = runs.data?.[0];
  const round = roundText(task.round, table.maxRounds);
  const waiting = waitingOnYou(task);
  const queued = queuedText(task, tasks);

  return (
    <div className="task-view">
      <div className="task-view__status">
        <StateChip state={task.state} />
        <SeatBadge seat={task.seat} />
        <ChairFillsTag task={task} />
        {round && <span className="measured">{round}</span>}
      </div>
      {task.whyThisSeat && <p className="task-view__why">{task.whyThisSeat}</p>}
      {waiting && <p className="notice notice--ask">{waiting}</p>}
      {lastRun?.error && !task.running && (
        <div className="notice notice--error" role="alert">
          <p className="run__error">
            {lastRun.status === "finished" ? "The last run finished, but: " : "The last run failed: "}
            {lastRun.error}
          </p>
        </div>
      )}
      {task.state === "checking" && (
        <div className="notice run-bar">
          <p className="run-bar__text">Checking the work: the check command, then the {task.checker === "me" || (task.checker === null && table.checker === "me") ? "hand-over to you" : "Chair"}. The log under Runs shows each step.</p>
          <StopCheck table={table} task={task} />
        </div>
      )}
      {queued && <p className="notice">{queued}</p>}
      {task.chairFills && task.state === "todo" && !task.running && <FillAsk table={table} task={task} />}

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

      {(task.state === "needs_you" || task.state === "review") && task.runId !== null && <CheckPanel table={table} task={task} />}

      {waiting && task.seat && SEAT_INFO[task.seat].mode === "handoff" && <HandoffPanel table={table} task={task} />}
      {waiting && task.seat && SEAT_INFO[task.seat].mode === "hands-on" && <AppPanel table={table} task={task} />}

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
                  ? "No seat yet. Start asks which automatic seat should take it."
                  : SEAT_INFO[task.seat].mode === "automatic"
                    ? `${SEAT_INFO[task.seat].name} works on an rt/ branch in its own folder. Your folder stays as it is.`
                    : SEAT_INFO[task.seat].mode === "handoff"
                      ? `Start prepares a prompt for the ${SEAT_INFO[task.seat].name}. You paste it there, then paste the answer back here.`
                      : `Start makes the task's own folder on an rt/ branch, ready to open in the ${SEAT_INFO[task.seat].name}.`}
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
              busy={start.isPending}
              error={start.error ? message(start.error) : null}
              onStart={(seat) => start.mutate({ seat }, { onSuccess: () => setPickingSeat(false) })}
              onCancel={() => {
                start.reset();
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

      <CheckHistory table={table} task={task} />

      <section className="task-view__part" aria-labelledby="tv-runs">
        <h3 id="tv-runs">Runs</h3>
        <RunHistory taskId={task.id} hasRuns={task.runId !== null} />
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
 * Starting a task with no seat asks which seat should take it, right here.
 * Claude Code is picked already.
 */
function SeatPicker({ table, busy, error, onStart, onCancel }: {
  table: TableInfo;
  busy: boolean;
  error: string | null;
  onStart: (seat: SeatId) => void;
  onCancel: () => void;
}) {
  const seats = table.seats.filter((s) => s.enabled);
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

/** Copies text to the clipboard. False when the browser says no. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** What both waiting panels share: refetch the task list and the run history after a change. */
function useRefreshTask(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
    void qc.invalidateQueries({ queryKey: keys.runs(taskId) });
  };
}

/** Stops a check that is going (the check command or the Chair's call). The task goes to Failed. */
function StopCheck({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const stop = useStopTask(table, task.id);
  return (
    <span className="action-slot">
      <button type="button" className="btn btn--danger btn--small" disabled={stop.isPending} onClick={() => stop.mutate()}>
        {stop.isPending ? "Stopping" : "Stop the check"}
      </button>
      {stop.error && (
        <span className="inline-error" role="alert">
          {message(stop.error)}
        </span>
      )}
    </span>
  );
}

function CancelWaiting({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const stop = useStopTask(table, task.id);
  return (
    <span className="action-slot">
      <button type="button" className="btn btn--text btn--small" disabled={stop.isPending} onClick={() => stop.mutate()}>
        Cancel this
      </button>
      {stop.error && (
        <span className="inline-error" role="alert">
          {message(stop.error)}
        </span>
      )}
    </span>
  );
}

/** A handoff task (Gemini app, ChatGPT): the prompt to copy, and a box for the answer. */
function HandoffPanel({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const seatName = task.seat ? SEAT_INFO[task.seat].name : "the chat app";
  const refresh = useRefreshTask(table, task.id);
  const handoff = useQuery({ queryKey: ["handoff", task.id, task.runId], queryFn: () => api.handoff(task.id), retry: false, staleTime: Infinity });
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [answer, setAnswer] = useState("");
  const save = useMutation({ mutationFn: () => api.pasteResult(task.id, answer), onSuccess: refresh });

  return (
    <section className="task-view__part" aria-labelledby="tv-handoff">
      <h3 id="tv-handoff">Hand it over</h3>
      {handoff.isPending && <p className="drawer__empty">Getting the prompt ready.</p>}
      {handoff.error && (
        <p className="inline-error" role="alert">
          {message(handoff.error)}
        </p>
      )}
      {handoff.data && (
        <>
          <p className="run-bar__text">
            1. Copy this prompt. 2. Paste it into {seatName}. 3. Paste its answer below.
            {handoff.data.files.length > 0 ? ` It holds ${handoff.data.files.join(", ")}.` : ""}
          </p>
          <label className="field__label" htmlFor="handoff-prompt">
            Prompt for {seatName}
          </label>
          <textarea id="handoff-prompt" className="input textarea" readOnly rows={6} value={handoff.data.prompt} onFocus={(e) => e.currentTarget.select()} />
          <div className="actions">
            <button
              type="button"
              className="btn btn--primary btn--small"
              onClick={() => void copyText(handoff.data.prompt).then((ok) => setCopied(ok ? "yes" : "no"))}
            >
              {copied === "yes" ? "Copied" : "Copy the prompt"}
            </button>
            {handoff.data.openUrl && (
              <a className="btn btn--small" href={handoff.data.openUrl} target="_blank" rel="noopener noreferrer">
                Open {seatName}
              </a>
            )}
          </div>
          {copied === "no" && <p className="inline-error" role="status">Your browser wouldn't copy it. Click in the box and press Ctrl+C.</p>}
        </>
      )}

      <form
        className="task-view__part"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <label className="field__label" htmlFor="handoff-answer">
          Paste the answer
        </label>
        <textarea id="handoff-answer" className="input textarea" rows={5} value={answer} onChange={(e) => setAnswer(e.target.value)} />
        <div className="actions">
          <button type="submit" className="btn btn--primary btn--small" disabled={save.isPending || answer.trim() === ""} aria-busy={save.isPending ? "true" : undefined}>
            {save.isPending ? "Saving" : "Save the answer"}
          </button>
          <CancelWaiting table={table} task={task} />
        </div>
        {save.error && (
          <p className="inline-error" role="alert">
            {message(save.error)}
          </p>
        )}
      </form>
    </section>
  );
}

/** The Antigravity app seat: open the task's folder there, work, then say you're done (or commit and wait). */
function AppPanel({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const refresh = useRefreshTask(table, task.id);
  const open = useMutation({
    mutationFn: async () => {
      const res = await api.openApp(task.id);
      // No app to open: put the folder path on the clipboard instead.
      if (!res.opened) await copyText(res.path);
      return res;
    },
  });
  const done = useMutation({ mutationFn: () => api.taskDone(task.id), onSuccess: refresh });
  const folder = useTaskRuns(task.id).data?.[0]?.worktreePath ?? null;
  return (
    <section className="task-view__part" aria-labelledby="tv-app">
      <h3 id="tv-app">Work in the Antigravity app</h3>
      <p className="run-bar__text">
        Open this task's folder in the app and work there. Commit on {task.branch ?? "its rt/ branch"} when you like. Roundtable moves the task on once new commits stay quiet for 5 minutes, or press I'm done.
      </p>
      <div className="actions">
        <button type="button" className="btn btn--primary btn--small" disabled={open.isPending} onClick={() => open.mutate()}>
          {open.isPending ? "Opening" : "Open in Antigravity"}
        </button>
        <button type="button" className="btn btn--small" disabled={done.isPending} onClick={() => done.mutate()}>
          {done.isPending ? "Finishing" : "I'm done"}
        </button>
        <CancelWaiting table={table} task={task} />
      </div>
      {open.data && (
        <p className={open.data.opened ? "run-bar__text" : "inline-error"} role="status">
          {open.data.message}
          {!open.data.opened && " The folder path is copied."}
        </p>
      )}
      {folder && (
        <div className="actions">
          <code className="run__code">{folder}</code>
          <button type="button" className="btn btn--text btn--small" onClick={() => void copyText(folder)}>
            Copy folder path
          </button>
        </div>
      )}
      {(open.error || done.error) && (
        <p className="inline-error" role="alert">
          {message(open.error ?? done.error)}
        </p>
      )}
    </section>
  );
}

/** A one-line task: ask the Chair for the full details, or go to the ones it wrote. */
function FillAsk({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const chat = useChat(table.id);
  const fill = useFill(table.id);
  const mine = new RegExp(`#${task.id}\\b`);
  const plan = [...(chat.data?.plans ?? [])]
    .reverse()
    .find((p) => p.kind === "fill" && (p.status === "planning" || p.status === "ready") && (mine.test(p.goal) || p.draft?.tasks.some((t) => t.id === task.id)));
  return (
    <div className="run-bar fill-ask">
      <p className="run-bar__text">
        {plan?.status === "planning"
          ? "The Chair is writing the details for this task."
          : plan?.status === "ready"
            ? "The Chair wrote the details. Look them over and approve."
            : "The Chair can write a full title, details, seat and done-when list for this. You approve before anything runs."}
      </p>
      <span className="action-slot">
        {plan?.status === "ready" ? (
          <button type="button" className="btn btn--primary btn--small" onClick={() => navigate(planUrl(table.id, plan.id))}>
            Review
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--small"
            disabled={plan !== undefined || fill.isPending}
            aria-busy={fill.isPending ? "true" : undefined}
            onClick={() => fill.mutate([task.id])}
          >
            {plan || fill.isPending ? "Asking" : "Ask the Chair"}
          </button>
        )}
        {fill.error && (
          <span className="inline-error" role="alert">
            {message(fill.error)}
          </span>
        )}
      </span>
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
