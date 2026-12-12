import { useEffect, useRef, useState } from "react";
import { ChevronDown, PanelRightOpen, Square, X } from "lucide-react";
import { useDerived, useStore } from "../state/store";
import { useReducedMotion } from "../lib/hooks";
import { cx } from "../lib/meta";
import type { LogLine, Plan, Task } from "../types";
import { ActionCard } from "./ActionCard";
import { ChatBar } from "./ChatBar";
import { Workflow } from "./flow/Workflow";
import type { StepKind } from "./flow/buildFlow";
import { Button, SeatBadge, StateBadge } from "./ui";

export function Middle({ vertical, onOpenDrawer, chatRef }: { vertical: boolean; onOpenDrawer: (tab: DrawerTab) => void; chatRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const { state } = useStore();
  const { selectedTask: t, plan } = useDerived();
  const reduced = useReducedMotion();

  const openStep = (kind: StepKind) => {
    if (plan) return;
    onOpenDrawer(kind === "run" ? "log" : kind === "check" || kind === "you" ? "checks" : kind === "pr" || kind === "merge" ? "changes" : "overview");
  };

  return (
    <section aria-label="Workflow" className="flex h-full flex-col">
      <div className="scroll-quiet flex flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4">
        {plan ? <PlanHeader plan={plan} /> : t ? <TaskHeader task={t} onDetails={() => onOpenDrawer("overview")} /> : null}
        {t && !plan && <ActionCard key={`${t.id}-${t.state}`} task={t} />}
        <div className={cx("relative overflow-hidden rounded-lg border border-line bg-surface", vertical ? "h-[560px] shrink-0" : "min-h-[300px] flex-1")}>
          <Workflow task={t} plan={plan} tasks={state.tasks} seats={state.seats} vertical={vertical} onOpenStep={openStep} reducedMotion={reduced} />
          {!plan && (
            <p className="pointer-events-none absolute top-3 left-3 text-xs text-ink-3">
              Workflow{vertical ? "" : ". Click a step for details"}
            </p>
          )}
        </div>
        {t && !plan && <LiveLog task={t} />}
      </div>
      <ChatBar inputRef={chatRef} />
    </section>
  );
}

export type DrawerTab = "overview" | "log" | "changes" | "checks";

function TaskHeader({ task: t, onDetails }: { task: Task; onDetails: () => void }) {
  const { state, actions } = useStore();
  const seat = state.seats.find((s) => s.id === t.seat);
  const running = (t.state === "working" && seat?.mode === "automatic") || t.state === "checking";
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
          <span className="tabular">Task {t.id}</span>
          <StateBadge state={t.state} />
          {t.round > 0 && !["todo", "done"].includes(t.state) && (
            <span className="tabular">
              Round {t.round} of {t.maxRounds}
            </span>
          )}
          {t.branch && <span className="hidden font-mono sm:inline">{t.branch}</span>}
        </div>
        <h1 className="mt-1 text-xl font-semibold tracking-[-0.015em] text-ink">{t.title}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <SeatBadge seat={t.seat} />
          {t.whyThisSeat && <span className="text-xs text-ink-3">{t.whyThisSeat}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {running && (
          <Button size="sm" variant="danger" icon={<Square size={13} />} onClick={() => actions.stop(t.id)}>
            Stop
          </Button>
        )}
        <Button size="sm" icon={<PanelRightOpen size={15} />} onClick={onDetails}>
          Details
        </Button>
      </div>
    </header>
  );
}

function PlanHeader({ plan }: { plan: Plan }) {
  const { actions } = useStore();
  return (
    <header className="anim-fade-up rounded-lg border border-line bg-surface p-4">
      <p className="text-xs text-ink-3">{plan.status === "planning" ? "The Chair is planning" : plan.status === "approved" ? "Approved plan" : "Plan from the Chair, nothing runs until you approve"}</p>
      <h1 className="mt-1 text-xl font-semibold tracking-[-0.015em]">{plan.goal}</h1>
      {plan.status === "planning" ? (
        <div className="mt-3 flex items-center gap-3 text-sm text-ink-2">
          <span className="anim-spin inline-block size-4 rounded-full border-2 border-line-strong border-t-ink" aria-hidden />
          Planning with Haiku…
          <Button size="sm" variant="ghost" onClick={() => actions.cancelPlan(plan.id)}>
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-ink-2">{plan.summary}</p>
          <ol className="mt-3 space-y-2">
            {plan.tasks.map((pt, i) => (
              <li key={pt.key} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="tabular text-ink-3">{i + 1}.</span>
                <span className="font-medium">{pt.title}</span>
                <SeatBadge seat={pt.seat} />
                {pt.depends_on.length > 0 && <span className="text-xs text-ink-3">after task {pt.depends_on.map((k) => k.slice(1)).join(", ")}</span>}
              </li>
            ))}
          </ol>
          {plan.status === "ready" && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => actions.approvePlan(plan.id)}>
                Approve
              </Button>
              <Button onClick={() => actions.toast("Prototype: Edit opens each task's title, seat and done-when list before you approve.")}>
                Edit
              </Button>
              <Button variant="ghost" icon={<X size={15} />} onClick={() => actions.cancelPlan(plan.id)}>
                Cancel
              </Button>
            </div>
          )}
        </>
      )}
    </header>
  );
}

const kindColor: Record<LogLine["kind"], string> = {
  info: "text-ink-3",
  tool: "text-ink-2",
  seat: "text-ink",
  check: "text-[var(--seat-chair)]",
  warn: "text-attention",
  error: "text-danger",
};

function LiveLog({ task: t }: { task: Task }) {
  const [open, setOpen] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const live = t.state === "working" || t.state === "checking";
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [t.log.length, open]);
  return (
    <div className="rounded-lg border border-line bg-surface">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm">
        <ChevronDown size={15} className={cx("text-ink-3 transition-transform", !open && "-rotate-90")} aria-hidden />
        <span className="font-medium">Live log</span>
        {live && <span className="anim-pulse size-1.5 rounded-full bg-good" aria-hidden />}
        <span className="ml-auto text-xs text-ink-3">{t.log.length} lines</span>
      </button>
      {open && (
        <div ref={box} className="scroll-quiet max-h-44 overflow-y-auto border-t border-line px-3 py-2 font-mono text-xs" role="log" aria-live="polite">
          {t.log.length === 0 ? (
            <p className="py-2 text-ink-3">Nothing yet. The log fills in once a run starts.</p>
          ) : (
            t.log.map((l, i) => (
              <div key={i} className="anim-fade-up flex gap-3 py-0.5">
                <span className="tabular shrink-0 text-ink-3">{l.t}</span>
                <span className={kindColor[l.kind]}>{l.text}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
