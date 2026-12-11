// The Chair's plan, waiting for approval (A8): a bar over the workflow graph
// with Approve / Edit / Cancel, and the editor in the drawer (?plan=<id>).
// Nothing starts until the user approves.
import { useState } from "react";
import {
  SEAT_INFO,
  type FillPlan,
  type FillTask,
  type Plan,
  type PlanInfo,
  type PlanTask,
  type SeatId,
  type TableInfo,
  type TaskInfo,
} from "../../../shared/types.ts";
import { useApprovePlan, useCancelPlan } from "../chairMutations.ts";
import { navigate, planUrl } from "../router.ts";
import { SeatBadge } from "./bits.tsx";

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

function taskList(ids: number[]): string {
  const tags = ids.map((id) => `#${id}`);
  return tags.length <= 1 ? (tags[0] ?? "") : `${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`;
}

/** Over the graph while a plan waits: what it is, and the three ways on. */
export function PlanBar({ table, plan }: { table: TableInfo; plan: PlanInfo }) {
  const approve = useApprovePlan(table.id);
  const cancel = useCancelPlan(table.id);
  const count = plan.draft?.tasks.length ?? 0;
  const title =
    plan.kind === "goal"
      ? `The Chair's plan: ${count === 1 ? "1 task" : `${count} tasks`}`
      : `The Chair filled in ${taskList(plan.draft?.tasks.map((t) => t.id) ?? [])}`;
  const error = approve.error ?? cancel.error;
  return (
    <div className="plan-bar" role="region" aria-label="Plan waiting for approval">
      <div className="plan-bar__text">
        <p className="plan-bar__title">{title}</p>
        {plan.draft?.summary && <p className="plan-bar__summary">{plan.draft.summary}</p>}
        {error && (
          <p className="inline-error" role="alert">
            {message(error)}
          </p>
        )}
      </div>
      <div className="actions plan-bar__actions">
        <button
          type="button"
          className="btn btn--primary btn--small"
          disabled={approve.isPending || cancel.isPending}
          aria-busy={approve.isPending ? "true" : undefined}
          onClick={() => approve.mutate({ id: plan.id })}
        >
          {approve.isPending ? "Approving" : "Approve"}
        </button>
        <button type="button" className="btn btn--small" onClick={() => navigate(planUrl(table.id, plan.id))}>
          Edit
        </button>
        <button type="button" className="btn btn--text btn--small" disabled={approve.isPending || cancel.isPending} onClick={() => cancel.mutate(plan.id)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---- the editor ----

type EditTask = {
  /** goal: the plan key; fill: the task id as text. */
  key: string;
  taskId: number | null;
  title: string;
  details: string;
  seat: SeatId;
  why: string;
  acceptance: string;
  dependsOn: string[];
};

function toEdit(plan: PlanInfo): EditTask[] {
  if (plan.kind === "goal") {
    return (plan.draft?.tasks ?? []).map((t) => ({
      key: t.key,
      taskId: null,
      title: t.title,
      details: t.details,
      seat: t.seat,
      why: t.why_this_seat,
      acceptance: t.acceptance.join("\n"),
      dependsOn: t.depends_on,
    }));
  }
  return (plan.draft?.tasks ?? []).map((t) => ({
    key: String(t.id),
    taskId: t.id,
    title: t.title,
    details: t.details,
    seat: t.seat,
    why: t.why_this_seat,
    acceptance: t.acceptance.join("\n"),
    dependsOn: [],
  }));
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);

function fromEdit(plan: PlanInfo, tasks: EditTask[], summary: string): Plan | FillPlan {
  if (plan.kind === "goal") {
    return {
      summary,
      tasks: tasks.map(
        (t): PlanTask => ({ key: t.key, title: t.title, details: t.details, seat: t.seat, why_this_seat: t.why, acceptance: lines(t.acceptance), depends_on: t.dependsOn }),
      ),
    };
  }
  return {
    summary,
    tasks: tasks.map((t): FillTask => ({ id: t.taskId ?? 0, title: t.title, details: t.details, seat: t.seat, why_this_seat: t.why, acceptance: lines(t.acceptance) })),
  };
}

const STATUS_NOTE: Record<PlanInfo["status"], string | null> = {
  planning: "The Chair is still working on this plan.",
  ready: null,
  approved: "Approved. The tasks are on the table.",
  cancelled: "Cancelled. Nothing was added.",
  failed: "This plan failed. Ask the Chair again.",
};

/** The drawer body for ?plan=<id>: every planned task, editable until approved. */
export function PlanEditor({ table, plan, tasks, onDone }: { table: TableInfo; plan: PlanInfo; tasks: TaskInfo[]; onDone: () => void }) {
  const [edit, setEdit] = useState<EditTask[]>(() => toEdit(plan));
  const summary = plan.draft?.summary ?? "";
  const [dirty, setDirty] = useState(false);
  const approve = useApprovePlan(table.id);
  const cancel = useCancelPlan(table.id);
  const open = plan.status === "ready";
  const seats = table.seats.filter((s) => s.enabled);
  const original = new Map(tasks.map((t) => [t.id, t]));

  const change = (key: string, patch: Partial<EditTask>) => {
    setDirty(true);
    setEdit((list) => list.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  };
  const remove = (key: string) => {
    setDirty(true);
    setEdit((list) => list.filter((t) => t.key !== key).map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => d !== key) })));
  };
  const titleOf = (key: string) => edit.find((t) => t.key === key)?.title ?? key;

  return (
    <div className="plan-edit">
      <section className="task-view__part" aria-labelledby="pe-goal">
        <h3 id="pe-goal">You asked</h3>
        <p className="task-view__details">{plan.goal}</p>
      </section>
      {summary && (
        <section className="task-view__part" aria-labelledby="pe-summary">
          <h3 id="pe-summary">The Chair says</h3>
          <p className="task-view__details">{summary}</p>
        </section>
      )}
      {STATUS_NOTE[plan.status] && <p className="notice">{STATUS_NOTE[plan.status]}</p>}
      {plan.error && <p className="notice notice--error">{plan.error}</p>}

      <ol className="plan-edit__tasks">
        {edit.map((t, i) => {
          const id = `pe-${t.key}`;
          const before = t.taskId !== null ? original.get(t.taskId) : undefined;
          const others = edit.filter((o) => o.key !== t.key);
          return (
            <li key={t.key} className="plan-task">
              <fieldset className="plan-task__fields" disabled={!open}>
                <legend className="plan-task__legend">{t.taskId !== null ? `Task #${t.taskId}` : `Task ${i + 1}`}</legend>
                {before && <p className="plan-task__was">You wrote: {before.details || before.title}</p>}
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-title`}>
                    Title
                  </label>
                  <input id={`${id}-title`} className="input" value={t.title} maxLength={200} onChange={(e) => change(t.key, { title: e.target.value })} />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-seat`}>
                    Seat
                  </label>
                  <select id={`${id}-seat`} className="input select" value={t.seat} onChange={(e) => change(t.key, { seat: e.target.value as SeatId })}>
                    {seats.map((s) => (
                      <option key={s.seat} value={s.seat}>
                        {SEAT_INFO[s.seat].name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-why`}>
                    Why this seat
                  </label>
                  <input id={`${id}-why`} className="input" value={t.why} maxLength={300} onChange={(e) => change(t.key, { why: e.target.value })} />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-details`}>
                    Details
                  </label>
                  <textarea id={`${id}-details`} className="input textarea" value={t.details} onChange={(e) => change(t.key, { details: e.target.value })} />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-done`}>
                    Done when
                  </label>
                  <textarea
                    id={`${id}-done`}
                    className="input textarea plan-task__done"
                    value={t.acceptance}
                    aria-describedby={`${id}-done-help`}
                    onChange={(e) => change(t.key, { acceptance: e.target.value })}
                  />
                  <p id={`${id}-done-help`} className="field__help">
                    One check per line.
                  </p>
                </div>
                {plan.kind === "goal" && others.length > 0 && (
                  <fieldset className="deps">
                    <legend className="field__label">Waits for</legend>
                    <ul className="deps__list">
                      {others.map((o) => (
                        <li key={o.key}>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={t.dependsOn.includes(o.key)}
                              onChange={(e) =>
                                change(t.key, { dependsOn: e.target.checked ? [...t.dependsOn, o.key] : t.dependsOn.filter((d) => d !== o.key) })
                              }
                            />
                            {titleOf(o.key)}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                )}
                {plan.kind === "goal" && edit.length > 1 && (
                  <button type="button" className="btn btn--text btn--small plan-task__remove" onClick={() => remove(t.key)}>
                    Leave this task out
                  </button>
                )}
              </fieldset>
            </li>
          );
        })}
      </ol>

      <div className="task-view__foot">
        {open ? (
          <div className="plan-edit__foot">
            <p className="field__help">Approved tasks start by themselves once what they wait for is done and their seat is free.</p>
            <div className="actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={approve.isPending || cancel.isPending}
                aria-busy={approve.isPending ? "true" : undefined}
                onClick={() => approve.mutate({ id: plan.id, ...(dirty ? { draft: fromEdit(plan, edit, summary) } : {}) }, { onSuccess: onDone })}
              >
                {approve.isPending ? "Approving" : dirty ? "Approve with my changes" : "Approve"}
              </button>
              <button type="button" className="btn btn--text" disabled={approve.isPending || cancel.isPending} onClick={() => cancel.mutate(plan.id, { onSuccess: onDone })}>
                Cancel the plan
              </button>
            </div>
            {(approve.error ?? cancel.error) && (
              <p className="error-text" role="alert">
                {message(approve.error ?? cancel.error)}
              </p>
            )}
          </div>
        ) : (
          <div className="actions">
            <button type="button" className="btn" onClick={onDone}>
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A planned task as a ghost box in the graph: dashed, not on the table yet. */
export function PreviewNodeBody({ task }: { task: PlanTask }) {
  return (
    <>
      <div className="flow-node__top">
        <SeatBadge seat={task.seat} />
        <span className="tag-chair">Planned</span>
      </div>
      <p className="flow-node__title">{task.title}</p>
      {task.why_this_seat && <p className="flow-node__why">{task.why_this_seat}</p>}
    </>
  );
}
