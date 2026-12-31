// The middle column (A6): the picked task's header,
// the card that asks for your call, its workflow and its live log. With no task picked,
// the whole table's graph and every plan waiting for you. The chat bar sits under it all.
import { useMemo, useRef, useState, type RefObject } from "react";
import { ChevronDown, LayoutGrid, PanelRightOpen, Square, X } from "lucide-react";
import { type Plan, type PlanInfo, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { useApprovePlan, useCancelPlan } from "../chairMutations.ts";
import { editKey, feedbackKey, planKey, setDraft, useDraft, useDraftValues, useTextDraft } from "../lib/drafts.ts";
import { youCheck } from "../lib/calls.ts";
import { mapTasks } from "../graph.ts";
import { useReducedMotion, useUsage, useWidth } from "../lib/hooks.ts";
import { cx, errorText } from "../lib/meta.ts";
import { graphPreview, openPlansText, previewPlanId } from "../lib/plans.ts";
import { heldBack } from "../lib/seats.ts";
import { taskPatch, type TaskEdits } from "../lib/taskEdits.ts";
import { navigate, planUrl, type DrawerTab } from "../router.ts";
import { useStopTask } from "../taskMutations.ts";
import { ActionCard, CheckingNote } from "./ActionCard.tsx";
import { formatTime, roundText } from "./bits.tsx";
import { ChatBar } from "./ChatBar.tsx";
import { useTaskChecks } from "./Checks.tsx";
import { buildPlanFlow, buildTaskFlow, type StepData } from "./flow/buildFlow.ts";
import { StepFlow } from "./flow/StepFlow.tsx";
import { columnsFor, mapHeight } from "./flow/steps.ts";
import { useTaskRuns } from "./RunHistory.tsx";
import { countLines, RunLog, useRunLog } from "./RunLog.tsx";
import { editedPlan, type EditTask } from "./PlanReview.tsx";
import { Button, InlineError, SeatBadge, StateBadge } from "./ui.tsx";
import { Workflow } from "./Workflow.tsx";

type Props = {
  table: TableInfo | undefined;
  tasks: TaskInfo[] | undefined;
  error: string | null;
  task: TaskInfo | undefined;
  /** Every plan being made or waiting for approval, the oldest first. */
  plans: PlanInfo[];
  vertical: boolean;
  chatRef: RefObject<HTMLTextAreaElement | null>;
  onSelect: (id: number) => void;
  onOverview: () => void;
  onOpenDrawer: (tab: DrawerTab) => void;
};

export function Middle({ table, tasks, error, task, plans, vertical, chatRef, onSelect, onOverview, onOpenDrawer }: Props) {
  return (
    <section aria-label="Workflow" className="flex h-full flex-col">
      <div key={task?.id ?? "all"} className="scroll-quiet flex flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4" data-tour="workflow">
        {error && (
          <p className="rounded-md border border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft px-3 py-2.5 text-sm" role="alert">
            {error}
          </p>
        )}
        {!error && (!table || !tasks) && <div className="anim-pulse min-h-[300px] flex-1 rounded-lg border border-line bg-surface" aria-busy="true" aria-label="Loading the workflow" />}
        {table && tasks && task && (
          <TaskView key={task.id} table={table} tasks={tasks} task={task} vertical={vertical} onSelect={onSelect} onOverview={onOverview} onOpenDrawer={onOpenDrawer} />
        )}
        {table && tasks && !task && <Overview table={table} tasks={tasks} plans={plans} vertical={vertical} onSelect={onSelect} />}
      </div>
      <ChatBar table={table} inputRef={chatRef} />
    </section>
  );
}

function TaskView({
  table,
  tasks,
  task: t,
  vertical,
  onSelect,
  onOverview,
  onOpenDrawer,
}: {
  table: TableInfo;
  tasks: TaskInfo[];
  task: TaskInfo;
  vertical: boolean;
  onSelect: (id: number) => void;
  onOverview: () => void;
  onOpenDrawer: (tab: DrawerTab) => void;
}) {
  const reduced = useReducedMotion();
  const checks = useTaskChecks(t.id, t.runId !== null);
  const runs = useTaskRuns(t.id, t.runId !== null);
  const usage = useUsage();
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const columns = !vertical && width !== null ? columnsFor(width, t.dependsOn.length, t.state === "needs_you" ? 6 : 5) : undefined;
  const flow = buildTaskFlow({ task: t, all: tasks, columns, maxRounds: table.maxRounds, checks: checks.data ?? [], lastRun: runs.data?.[0], checkCommand: table.checkCommand, mine: youCheck(t, table), autoMerge: table.autoMerge, github: table.githubRepo !== null, vertical, held: heldBack(t, table, usage) });
  const openStep = (data: StepData) => {
    if (data.kind === "dep" && data.taskId !== undefined) return onSelect(data.taskId);
    onOpenDrawer(data.kind === "run" ? "log" : data.kind === "check" || data.kind === "you" ? "checks" : data.kind === "pr" || data.kind === "merge" ? "changes" : "overview");
  };
  return (
    <>
      <TaskHeader table={table} task={t} onOverview={onOverview} onDetails={() => onOpenDrawer("overview")} />
      <UnsavedEdit task={t} tasks={tasks} onOpen={() => onOpenDrawer("overview")} />
      {t.state === "checking" ? <CheckingNote table={table} task={t} /> : <ActionCard key={`${t.id}-${t.state}`} table={table} task={t} tasks={tasks} />}
      {t.state !== "needs_you" && t.state !== "review" && <UnsentFeedback task={t} />}
      <div
        ref={frame}
        className={cx("relative overflow-hidden rounded-lg border border-line bg-surface", vertical ? "h-[620px] shrink-0" : "min-h-[300px] flex-1")}
        style={vertical || width === null ? undefined : { minHeight: mapHeight(flow.spots, width) }}
      >
        <StepFlow
          nodes={flow.nodes}
          edges={flow.edges}
          shapeKey={`t${t.id}-${t.state}-${t.dependsOn.length}-${flow.edges.some((e) => e.id === "loop")}-${columns ?? ""}`}
          vertical={vertical}
          reducedMotion={reduced}
          label={`Workflow of task ${t.id}`}
          onOpenStep={openStep}
        />
        <p className="pointer-events-none absolute top-3 left-3 text-xs text-ink-3">Workflow{vertical ? "" : ". Click a step for details"}</p>
      </div>
      <LiveLog task={t} />
    </>
  );
}

function TaskHeader({ table, task: t, onOverview, onDetails }: { table: TableInfo; task: TaskInfo; onOverview: () => void; onDetails: () => void }) {
  const stop = useStopTask(table, t.id);
  const canStop = t.running || t.state === "checking";
  const round = !["todo", "done"].includes(t.state) ? roundText(t.round, table.maxRounds) : null;
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
          <span className="tabular">Task {t.id}</span>
          <StateBadge state={t.state} />
          {round && <span className="tabular">{round.replace(/^r/, "R")}</span>}
          {t.branch && <span className="hidden min-w-0 font-mono sm:inline">{t.branch}</span>}
        </div>
        <h1 className="mt-1 text-xl font-semibold tracking-[-0.015em] text-ink">{t.title}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <SeatBadge seat={t.seat} chairPicks={t.chairFills} />
          {t.whyThisSeat && <span dir="auto" className="min-w-0 text-xs text-ink-3">{t.whyThisSeat}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canStop && (
          <Button size="sm" variant="danger" icon={<Square size={13} />} disabled={stop.isPending} onClick={() => stop.mutate()}>
            {stop.isPending ? "Stopping" : t.state === "checking" ? "Stop the check" : "Stop"}
          </Button>
        )}
        <Button size="sm" icon={<PanelRightOpen size={15} />} onClick={onDetails}>
          Details
        </Button>
        <Button size="sm" variant="ghost" icon={<LayoutGrid size={15} />} onClick={onOverview} title="Show every task on the table">
          All tasks
        </Button>
      </div>
      {canStop && stop.error && (
        <div className="basis-full">
          <InlineError>{errorText(stop.error)}</InlineError>
        </div>
      )}
    </header>
  );
}

/** What you changed in the task's details and didn't save, or what the server said to it. */
export function UnsavedEdit({ task: t, tasks, onOpen }: { task: TaskInfo; tasks: TaskInfo[]; onOpen: () => void }) {
  const { value, sending, error } = useDraft<TaskEdits>(editKey(t.id));
  if (!value || sending || (!error && Object.keys(taskPatch(t, value, tasks)).length === 0)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-sm" role={error ? "alert" : "status"}>
      <span className={error ? "text-danger" : "text-ink-2"}>{error ? `Your changes to this task weren't saved: ${error}` : "Your changes to this task aren't saved yet."}</span>
      <Button size="sm" onClick={onOpen}>
        Go on editing
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setDraft(editKey(t.id), undefined)}>
        Throw them away
      </Button>
    </div>
  );
}

/** Feedback you were still writing when the task moved on (its pull request was merged, say). */
export function UnsentFeedback({ task: t }: { task: TaskInfo }) {
  const { text, sending } = useTextDraft(feedbackKey(t.id));
  if (!text || sending) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-sm">
      <p className="text-ink-2">{t.state === "done" ? "This feedback was never sent. Make a new task for what should still change." : "This feedback wasn't sent yet. It's back in its box when the task needs you again."}</p>
      <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-ink select-text [overflow-wrap:anywhere]">{text}</p>
      <Button size="sm" variant="ghost" className="mt-1" onClick={() => setDraft(feedbackKey(t.id), undefined)}>
        Throw it away
      </Button>
    </div>
  );
}

function LiveLog({ task: t }: { task: TaskInfo }) {
  const [open, setOpen] = useState(true);
  const log = useRunLog(t.runId);
  const live = t.running || t.state === "checking";
  const lines = countLines(log.data);
  return (
    <div className="rounded-lg border border-line bg-surface">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm">
        <ChevronDown size={15} className={cx("text-ink-3 transition-transform", !open && "-rotate-90")} aria-hidden="true" />
        <span className="font-medium">Live log</span>
        {live && <span className="anim-pulse size-1.5 rounded-full bg-good" aria-hidden="true" />}
        <span className="tabular ml-auto text-xs text-ink-3">{t.runId === null ? "No run yet" : `${lines} ${lines === 1 ? "line" : "lines"}`}</span>
      </button>
      {open && (
        <div className="border-t border-line">
          {t.runId === null ? (
            <p className="px-3 py-3 text-xs text-ink-3">Nothing yet. The log fills in once a run starts.</p>
          ) : (
            <RunLog key={t.runId} runId={t.runId} running={t.running} label={`Live log of task ${t.id}`} className="max-h-44" />
          )}
        </div>
      )}
    </div>
  );
}

/** No task picked: every task on the table as boxes, arrows for what waits on what, and every plan waiting. */
function Overview({ table, tasks, plans, vertical, onSelect }: { table: TableInfo; tasks: TaskInfo[]; plans: PlanInfo[]; vertical: boolean; onSelect: (id: number) => void }) {
  const reduced = useReducedMotion();
  const edits = useDraftValues<EditTask[]>(plans.map((p) => planKey(p.id)));
  const preview = useMemo(() => {
    const waiting = plans.flatMap((p, i) => {
      const mine = edits[i];
      const draft = p.status !== "ready" || p.kind !== "goal" ? null : mine ? (editedPlan(p, mine) as Plan) : p.draft;
      return draft ? [{ id: p.id, draft }] : [];
    });
    return graphPreview(waiting);
  }, [plans, edits]);
  const planning = preview ? undefined : plans.find((p) => p.status === "planning" && p.kind === "goal");
  const several = openPlansText(plans);
  const shown = useMemo(() => mapTasks(tasks), [tasks]);
  const older = tasks.length - shown.length;
  const empty = tasks.length === 0 && !preview && !planning;
  return (
    <>
      {several && <p className="px-1 text-sm text-ink-2">{several}</p>}
      {plans.map((p) => (
        <PlanHeader key={p.id} table={table} plan={p} dated={several !== null} />
      ))}
      {!empty && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
          <h1 className="text-base font-semibold">All tasks</h1>
          <p className="text-xs text-ink-3">{preview ? "Planned tasks are dashed until you approve" : "Click a task to open it"}{older > 0 && `. ${older} older finished ${older === 1 ? "one is" : "ones are"} in the list only`}</p>
        </div>
      )}
      <div className={cx("relative overflow-hidden rounded-lg border border-line bg-surface", vertical ? "h-[560px] shrink-0" : "min-h-[300px] flex-1")}>
        {empty ? (
          <div className="grid h-full min-h-[300px] place-items-center p-6 text-center">
            <div className="max-w-[44ch]">
              <p className="font-medium text-ink">Nothing on the table yet.</p>
              <p className="mt-1 text-sm text-ink-3">Ask the Chair for something in the bar below. Its plan shows here as boxes, with arrows for what waits on what, and nothing starts until you approve.</p>
            </div>
          </div>
        ) : planning && tasks.length === 0 ? (
          (() => {
            const f = buildPlanFlow(planning.goal, [], true, vertical);
            return <StepFlow nodes={f.nodes} edges={f.edges} shapeKey={`p${planning.id}-planning`} vertical={vertical} reducedMotion={reduced} label="The Chair's plan" onOpenStep={() => {}} />;
          })()
        ) : (
          <Workflow tasks={shown} maxRounds={table.maxRounds} selected={null} onSelect={onSelect} preview={preview} onPreview={(key) => navigate(planUrl(table.id, previewPlanId(key)))} />
        )}
      </div>
    </>
  );
}

function taskList(ids: number[]): string {
  const tags = ids.map((id) => `#${id}`);
  return tags.length <= 1 ? (tags[0] ?? "") : `${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`;
}

/** The start of a long request, or null when all of it fits above the plan's buttons. */
export function goalStart(text: string): string | null {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length <= 3 && text.length <= 200) return null;
  const start = lines.slice(0, 3).join("\n");
  return `${(start.length <= 160 ? start : start.slice(0, 160).replace(/\s+\S*$/, "")).replace(/[\s.,;:]+$/, "")}…`;
}

export function Goal({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const start = goalStart(text);
  return (
    <>
      <h1 className="mt-1 text-xl font-semibold tracking-[-0.015em] whitespace-pre-wrap">{all || start === null ? text.trim() : start}</h1>
      {start !== null && (
        <button type="button" aria-expanded={all} className="mt-1 rounded text-xs text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

/** A plan from the Chair: nothing runs until you approve (A8). `dated` says when you asked, to tell several apart. */
function PlanHeader({ table, plan, dated }: { table: TableInfo; plan: PlanInfo; dated: boolean }) {
  const approve = useApprovePlan(table.id);
  const cancel = useCancelPlan(table.id);
  const busy = approve.isPending || cancel.isPending;
  const error = approve.error ?? cancel.error;
  const goal = plan.kind === "goal";
  // Changes you made in the editor and didn't approve yet count here too.
  const edits = useDraft<EditTask[]>(planKey(plan.id)).value;
  return (
    <header className="anim-fade-up rounded-lg border border-line bg-surface p-4">
      <p className="text-xs text-ink-3">
        {plan.status === "planning" ? (goal ? "The Chair is planning" : "The Chair is filling in the details") : goal ? "Plan from the Chair, nothing runs until you approve" : `The Chair filled in ${taskList(plan.draft?.tasks.map((t) => t.id) ?? [])}`}
        {dated && `. You asked ${formatTime(plan.createdAt)}`}
      </p>
      <Goal text={plan.goal} />
      {plan.status === "planning" ? (
        <div className="mt-3 flex items-center gap-3 text-sm text-ink-2">
          <span className="anim-spin inline-block size-4 rounded-full border-2 border-line-strong border-t-ink" aria-hidden="true" />
          Planning…
          <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(plan.id)}>
            Cancel
          </Button>
        </div>
      ) : (
        <>
          {plan.draft?.summary && <p className="mt-1 text-sm text-ink-2">{plan.draft.summary}</p>}
          <ol className="mt-3 space-y-2">
            {((edits ? editedPlan(plan, edits) : plan.draft)?.tasks ?? []).map((pt, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="tabular text-ink-3">{i + 1}.</span>
                <span dir="auto" className="min-w-0 font-medium [overflow-wrap:anywhere]">{pt.title}</span>
                <SeatBadge seat={pt.seat} />
                {"depends_on" in pt && pt.depends_on.length > 0 && <span className="text-xs text-ink-3">waits for {pt.depends_on.length === 1 ? "another task" : `${pt.depends_on.length} tasks`}</span>}
              </li>
            ))}
          </ol>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} aria-busy={approve.isPending ? "true" : undefined} onClick={() => approve.mutate({ id: plan.id, ...(edits ? { draft: editedPlan(plan, edits) } : {}) })}>
              {approve.isPending ? "Approving" : edits ? "Approve with my changes" : "Approve"}
            </Button>
            <Button onClick={() => navigate(planUrl(table.id, plan.id))}>Edit</Button>
            <Button variant="ghost" icon={<X size={15} />} disabled={busy} onClick={() => cancel.mutate(plan.id)}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {error && (
        <div className="mt-2">
          <InlineError>{errorText(error)}</InlineError>
        </div>
      )}
    </header>
  );
}
