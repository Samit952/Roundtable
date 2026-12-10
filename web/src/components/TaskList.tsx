import { STATE_LABELS, STATE_ORDER, type TaskInfo } from "../../../shared/types.ts";
import { isPending } from "../taskMutations.ts";
import { ChairFillsTag, SeatBadge, waitingOnYou } from "./bits.tsx";

type Props = {
  tasks: TaskInfo[] | undefined;
  error: string | null;
  selected: number | null;
  onSelect: (id: number) => void;
  onNew: () => void;
};

export function TaskList({ tasks, error, selected, onSelect, onNew }: Props) {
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
            <p className="empty__hint">Type what you want done in the bar under the workflow, or use New task.</p>
          </div>
        )}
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
                        {waitingOnYou(t) && <p className="task-card__note">{waitingOnYou(t)}</p>}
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
