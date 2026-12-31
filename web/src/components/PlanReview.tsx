// The Chair's plan editor (A8), in the details drawer (?plan=<id>). The plan's
// summary with Approve / Edit / Cancel sits over the graph (Middle.tsx).
// Nothing starts until the user approves.
import {
  type FillPlan,
  type FillTask,
  type Plan,
  type PlanInfo,
  type PlanTask,
  type RouteInfo,
  type SeatId,
  type TableInfo,
  type TaskInfo,
} from "../../../shared/types.ts";
import {
  DIFFICULTIES,
  seatEfforts,
  EFFORT_NAMES,
  KIND_NAMES,
  SEAT_MODELS,
  TASK_KINDS,
  findModel,
  isDifficulty,
  isEffort,
  isTaskKind,
  type Difficulty,
  type Effort,
  type TaskKind,
} from "../../../shared/models.ts";
import { useApprovePlan, useCancelPlan } from "../chairMutations.ts";
import { planKey, useDraft } from "../lib/drafts.ts";
import { useUsage } from "../lib/hooks.ts";
import { tooLong } from "../lib/meta.ts";
import { seatChoices } from "../lib/seats.ts";
import { MAX_TITLE } from "../lib/taskEdits.ts";
import { TooLong } from "./ui.tsx";

/** The longest "Why this seat" (server/chair/schemas.ts). */
const MAX_WHY = 300;

const DIFFICULTY_NAMES: Record<Difficulty, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

// ---- the editor ----

export type EditTask = {
  /** goal: the plan key; fill: the task id as text. */
  key: string;
  taskId: number | null;
  title: string;
  details: string;
  seat: SeatId;
  why: string;
  acceptance: string;
  dependsOn: string[];
  kind: TaskKind | "";
  difficulty: Difficulty | "";
  /** "" = Roundtable picks when the run starts. */
  model: string;
  effort: Effort | "";
  /** Roundtable's pick when the plan was made (shown, not sent back). */
  route: RouteInfo | null;
};

type Routed = {
  kind?: TaskKind;
  difficulty?: Difficulty;
  model?: string | null;
  effort?: Effort | null;
  route?: RouteInfo;
};

function routing(
  t: Routed,
): Pick<EditTask, "kind" | "difficulty" | "model" | "effort" | "route"> {
  return {
    kind: t.kind ?? "",
    difficulty: t.difficulty ?? "",
    model: t.model ?? "",
    effort: t.effort ?? "",
    route: t.route ?? null,
  };
}

/** What you set in the editor; an empty field is left for Roundtable. */
function pins(t: EditTask) {
  return {
    ...(t.kind ? { kind: t.kind } : {}),
    ...(t.difficulty ? { difficulty: t.difficulty } : {}),
    ...(t.model ? { model: t.model } : {}),
    ...(t.effort ? { effort: t.effort } : {}),
  };
}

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
      ...routing(t),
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
    ...routing(t),
  }));
}

/** "Why this seat" once you pick another one: the Chair's words belong to its pick, yours stay. */
export function reasonFor(plan: PlanInfo, t: Pick<EditTask, "key" | "why">, seat: SeatId): string {
  const chair = toEdit(plan).find((x) => x.key === t.key);
  if (!chair || (t.why !== chair.why && t.why !== "")) return t.why;
  return seat === chair.seat ? chair.why : "";
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);

/** The plan with your changes in it. */
export function editedPlan(
  plan: PlanInfo,
  tasks: EditTask[],
): Plan | FillPlan {
  const summary = plan.draft?.summary ?? "";
  if (plan.kind === "goal") {
    return {
      summary,
      tasks: tasks.map(
        (t): PlanTask => ({
          key: t.key,
          title: t.title,
          details: t.details,
          seat: t.seat,
          why_this_seat: t.why,
          acceptance: lines(t.acceptance),
          depends_on: t.dependsOn,
          ...pins(t),
        }),
      ),
    };
  }
  return {
    summary,
    tasks: tasks.map(
      (t): FillTask => ({
        id: t.taskId ?? 0,
        title: t.title,
        details: t.details,
        seat: t.seat,
        why_this_seat: t.why,
        acceptance: lines(t.acceptance),
        ...pins(t),
      }),
    ),
  };
}

const STATUS_NOTE: Record<PlanInfo["status"], string | null> = {
  planning: "The Chair is still working on this plan.",
  ready: null,
  approved: "Approved. The tasks are on the table.",
  cancelled: "Cancelled. Nothing was added.",
  failed: "This plan failed. Ask the Chair again.",
};

/** The same when you had changed the plan here and hadn't sent it. */
const ELSEWHERE = {
  approved: "Approved in another window, without the changes you made here.",
  cancelled: "Cancelled in another window. Nothing was added.",
};

/** The drawer body for ?plan=<id>: every planned task, editable until approved. */
export function PlanEditor({
  table,
  plan,
  tasks,
  onDone,
}: {
  table: TableInfo;
  plan: PlanInfo;
  tasks: TaskInfo[];
  onDone: () => void;
}) {
  const summary = plan.draft?.summary ?? "";
  const approve = useApprovePlan(table.id);
  const cancel = useCancelPlan(table.id);
  const open = plan.status === "ready";
  const usage = useUsage();
  // Your changes outlive this panel, until you approve or cancel the plan.
  const draft = useDraft<EditTask[]>(planKey(plan.id));
  const dirty = open && draft.value !== undefined;
  const edit = (open ? draft.value : undefined) ?? toEdit(plan);
  const tooLongTitle = edit.some((t) => tooLong(t.title.trim(), MAX_TITLE) || tooLong(t.why.trim(), MAX_WHY));
  // What you wrote for each one-line task. Without a copy in the plan, the task has it until it's approved.
  const wrote = (id: number | null): string | undefined => {
    if (plan.kind !== "fill" || id === null) return undefined;
    const now = open ? tasks.find((t) => t.id === id) : undefined;
    return plan.draft?.tasks.find((t) => t.id === id)?.was ?? (now && (now.details || now.title));
  };
  // Your own Approve or Cancel throws your changes away. Still here, they were made before someone else's.
  const unused = !open && draft.value !== undefined && !approve.isPending && !cancel.isPending;
  const note = unused && (plan.status === "approved" || plan.status === "cancelled") ? ELSEWHERE[plan.status] : STATUS_NOTE[plan.status];

  const change = (key: string, patch: Partial<EditTask>) => {
    draft.set(edit.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  };
  const remove = (key: string) => {
    draft.set(
      edit
        .filter((t) => t.key !== key)
        .map((t) => ({
          ...t,
          dependsOn: t.dependsOn.filter((d) => d !== key),
        })),
    );
  };
  const titleOf = (key: string) =>
    edit.find((t) => t.key === key)?.title ?? key;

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
      {note && <p className="notice">{note}</p>}
      {plan.error && <p className="notice notice--error">{plan.error}</p>}

      <ol className="plan-edit__tasks">
        {edit.map((t, i) => {
          const id = `pe-${t.key}`;
          const was = wrote(t.taskId);
          const others = edit.filter((o) => o.key !== t.key);
          return (
            <li key={t.key} className="plan-task">
              <fieldset className="plan-task__fields" disabled={!open}>
                <legend className="plan-task__legend">
                  {t.taskId !== null ? `Task #${t.taskId}` : `Task ${i + 1}`}
                </legend>
                {was && <p className="plan-task__was">You wrote: {was}</p>}
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-title`}>
                    Title
                  </label>
                  <input
                    id={`${id}-title`}
                    className="input"
                    value={t.title}
                    onChange={(e) => change(t.key, { title: e.target.value })}
                  />
                  <TooLong text={t.title.trim()} max={MAX_TITLE} />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-seat`}>
                    Seat
                  </label>
                  <select
                    id={`${id}-seat`}
                    className="input select"
                    value={t.seat}
                    onChange={(e) =>
                      change(t.key, {
                        seat: e.target.value as SeatId,
                        // The Chair's reason was for the seat it picked; your own words stay.
                        why: reasonFor(plan, t, e.target.value as SeatId),
                        model: "",
                        effort: "",
                      })
                    }
                  >
                    {seatChoices(table, usage, { current: t.seat, role: false }).map((s) => (
                      <option key={s.seat} value={s.seat}>
                        {s.text}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-why`}>
                    Why this seat
                  </label>
                  <input
                    id={`${id}-why`}
                    className="input"
                    value={t.why}
                    onChange={(e) => change(t.key, { why: e.target.value })}
                  />
                  <TooLong text={t.why.trim()} max={MAX_WHY} />
                  {t.route && t.route.seat === t.seat && (
                    <p className="field__help">{t.route.why}</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="field">
                    <label className="field__label" htmlFor={`${id}-kind`}>
                      Kind
                    </label>
                    <select
                      id={`${id}-kind`}
                      className="input select"
                      value={t.kind}
                      onChange={(e) =>
                        change(t.key, {
                          kind: isTaskKind(e.target.value)
                            ? e.target.value
                            : "",
                        })
                      }
                    >
                      <option value="">Guess</option>
                      {TASK_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {KIND_NAMES[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label
                      className="field__label"
                      htmlFor={`${id}-difficulty`}
                    >
                      Difficulty
                    </label>
                    <select
                      id={`${id}-difficulty`}
                      className="input select"
                      value={t.difficulty}
                      onChange={(e) =>
                        change(t.key, {
                          difficulty: isDifficulty(e.target.value)
                            ? e.target.value
                            : "",
                        })
                      }
                    >
                      <option value="">Guess</option>
                      {DIFFICULTIES.map((d) => (
                        <option key={d} value={d}>
                          {DIFFICULTY_NAMES[d]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor={`${id}-model`}>
                      Model
                    </label>
                    <select
                      id={`${id}-model`}
                      className="input select"
                      value={t.model}
                      aria-describedby={`${id}-model-help`}
                      onChange={(e) =>
                        change(t.key, { model: e.target.value, effort: "" })
                      }
                    >
                      <option value="">
                        Auto
                        {t.route?.seat === t.seat && t.route.model
                          ? ` (${findModel(t.seat, t.route.model)?.label ?? t.route.model})`
                          : ""}
                      </option>
                      {t.model && !findModel(t.seat, t.model) && (
                        <option value={t.model}>{t.model}</option>
                      )}
                      {SEAT_MODELS[t.seat].models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor={`${id}-effort`}>
                      Effort
                    </label>
                    <select
                      id={`${id}-effort`}
                      className="input select"
                      value={t.effort}
                      onChange={(e) =>
                        change(t.key, {
                          effort: isEffort(e.target.value)
                            ? e.target.value
                            : "",
                        })
                      }
                    >
                      <option value="">
                        Auto
                        {t.route?.seat === t.seat && t.route.effort
                          ? ` (${EFFORT_NAMES[t.route.effort]})`
                          : ""}
                      </option>
                      {seatEfforts(t.seat, t.model).map((e) => (
                        <option key={e} value={e}>
                          {EFFORT_NAMES[e]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p id={`${id}-model-help`} className="field__help">
                  Auto lets Roundtable pick when the task starts, from usage and
                  past results, and step up after a failed check.
                </p>
                <div className="field">
                  <label className="field__label" htmlFor={`${id}-details`}>
                    Details
                  </label>
                  <textarea
                    id={`${id}-details`}
                    className="input textarea"
                    value={t.details}
                    onChange={(e) => change(t.key, { details: e.target.value })}
                  />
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
                    onChange={(e) =>
                      change(t.key, { acceptance: e.target.value })
                    }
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
                                change(t.key, {
                                  dependsOn: e.target.checked
                                    ? [...t.dependsOn, o.key]
                                    : t.dependsOn.filter((d) => d !== o.key),
                                })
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
                  <button
                    type="button"
                    className="btn btn--text btn--small plan-task__remove"
                    onClick={() => remove(t.key)}
                  >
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
            <p className="field__help">
              Approved tasks start by themselves once what they wait for is done
              and their seat is free.
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={
                  approve.isPending || cancel.isPending || tooLongTitle
                }
                aria-busy={approve.isPending ? "true" : undefined}
                onClick={() =>
                  approve.mutate(
                    {
                      id: plan.id,
                      ...(dirty ? { draft: editedPlan(plan, edit) } : {}),
                    },
                    { onSuccess: onDone },
                  )
                }
              >
                {approve.isPending
                  ? "Approving"
                  : dirty
                    ? "Approve with my changes"
                    : "Approve"}
              </button>
              <button
                type="button"
                className="btn btn--text"
                disabled={approve.isPending || cancel.isPending}
                onClick={() => cancel.mutate(plan.id, { onSuccess: onDone })}
              >
                Cancel the plan
              </button>
              {dirty && (
                <button
                  type="button"
                  className="btn btn--text"
                  disabled={approve.isPending || cancel.isPending}
                  onClick={() => draft.set(undefined)}
                >
                  Undo my changes
                </button>
              )}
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
