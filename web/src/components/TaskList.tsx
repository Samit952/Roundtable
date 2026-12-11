import { SEAT_INFO, STATE_LABELS, STATE_ORDER, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { useChat, useFill } from "../chairMutations.ts";
import { isPending, useStartTask } from "../taskMutations.ts";
import { ChairFillsTag, SeatBadge, isAutomaticTask, queuedText, waitingOnYou } from "./bits.tsx";

/**
 * Start, right on the card, for a To do task with an automatic seat. A task with
 * no seat yet (a one-line task the Chair would fill in) starts with Claude Code.
 */
function CardStart({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const start = useStartTask(table, task.id);
  const label = task.seat === null ? "Start with Claude Code" : "Start";
  return (
    <div className="task-card__start">
      <button
        type="button"
        className="btn btn--small"
        disabled={start.isPending}
        aria-label={`${label}: ${task.title}`}
        aria-describedby={start.error ? `card-start-error-${task.id}` : undefined}
        onClick={() => start.mutate(task.seat === null ? { seat: "claude" } : undefined)}
      >
        {start.isPending ? "Starting" : label}
      </button>
      {start.error && (
        <span id={`card-start-error-${task.id}`} className="inline-error" role="alert">
          {start.error.message}
        </span>
      )}
    </div>
  );
}

/** One-line tasks the Chair hasn't been asked about yet: offer to fill them all in at once. */
function FillBar({ tableId, tasks }: { tableId: number; tasks: TaskInfo[] }) {
  const chat = useChat(tableId);
  const fill = useFill(tableId);
  const asked = new Set<number>();
  for (const p of chat.data?.plans ?? []) {
    if (p.kind !== "fill" || (p.status !== "planning" && p.status !== "ready")) continue;
    for (const m of p.goal.matchAll(/#(\d+)/g)) asked.add(Number(m[1]));
    for (const t of p.draft?.tasks ?? []) asked.add(t.id);
  }
  const waiting = tasks.filter((t) => t.chairFills && t.state === "todo" && !t.running && !isPending(t) && !asked.has(t.id));
  if (waiting.length === 0 || !chat.data) return null;
  return (
    <div className="fill-bar">
      <p>
        {waiting.length === 1 ? "1 one-line task waits" : `${waiting.length} one-line tasks wait`} for the Chair to fill in the details.
      </p>
      <span className="action-slot">
        <button type="button" className="btn btn--small" disabled={fill.isPending} aria-busy={fill.isPending ? "true" : undefined} onClick={() => fill.mutate(waiting.map((t) => t.id))}>
          {fill.isPending ? "Asking" : "Fill them in"}
        </button>
        {fill.error && (
          <span className="inline-error" role="alert">
            {fill.error.message}
          </span>
        )}
      </span>
    </div>
  );
}

type Props = {
  table: TableInfo | undefined;
  tasks: TaskInfo[] | undefined;
  error: string | null;
  selected: number | null;
  onSelect: (id: number) => void;
  onNew: () => void;
};

export function TaskList({ table, tasks, error, selected, onSelect, onNew }: Props) {
  return (
    <section className="col col--tasks" aria-labelledby="tasks-head">
      <div className="col__head">
        <h2 id="tasks-head">Tasks</h2>
        <button type="button" className="btn btn--primary btn--small" onClick={onNew}>
          New task
        </button>
      </div>
      <div className="col__body">
        {error && (
          <div className="notice notice--error" role="alert">
            <p>{error}</p>
          </div>
        )}
        {!error && !tasks && (
          <div className="task-groups" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <span key={i} className="skeleton skeleton--card" />
            ))}
          </div>
        )}
        {tasks && tasks.length === 0 && (
          <div className="empty">
            <p>No tasks yet.</p>
            <p className="empty__hint">Ask the Chair for something in the bar under the workflow, or use New task.</p>
          </div>
        )}
        {table && tasks && tasks.length > 0 && <FillBar tableId={table.id} tasks={tasks} />}
        {tasks && tasks.length > 0 && (
          <div className="task-groups">
            {STATE_ORDER.map((state) => {
              const group = tasks.filter((t) => t.state === state);
              if (group.length === 0) return null;
              return (
                <section key={state} className="task-group" aria-label={`${STATE_LABELS[state]}, ${group.length}`}>
                  <h3 className="task-group__head" data-state={state}>
                    {STATE_LABELS[state]}
                    <span className="task-group__count">{group.length}</span>
                  </h3>
                  <ul className="task-cards">
                    {group.map((t) => (
                      <li
                        key={t.id}
                        className="task-card"
                        data-state={t.state}
                        data-pending={isPending(t) ? "true" : undefined}
                        aria-current={t.id === selected ? "true" : undefined}
                      >
                        {isPending(t) ? (
                          <span className="task-card__open">
                            <span className="task-card__id">Saving</span>
                            <span className="task-card__title">{t.title}</span>
                          </span>
                        ) : (
                          <button type="button" className="task-card__open" onClick={() => onSelect(t.id)}>
                            <span className="task-card__id">#{t.id}</span>
                            <span className="task-card__title">{t.title}</span>
                          </button>
                        )}
                        <div className="task-card__meta">
                          <SeatBadge seat={t.seat} />
                          <ChairFillsTag task={t} />
                          {t.prUrl && (
                            <a className="task-card__pr" href={t.prUrl} target="_blank" rel="noreferrer">
                              Pull request
                            </a>
                          )}
                        </div>
                        {t.whyThisSeat && <p className="task-card__why">{t.whyThisSeat}</p>}
                        {waitingOnYou(t) && <p className="task-card__note">{waitingOnYou(t)}</p>}
                        {queuedText(t, tasks) && <p className="task-card__queued">{queuedText(t, tasks)}</p>}
                        {t.running && t.seat && <p className="task-card__running">{SEAT_INFO[t.seat].name} is working on it</p>}
                        {table && t.state === "todo" && !t.running && !isPending(t) && isAutomaticTask(t) && <CardStart table={table} task={t} />}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
