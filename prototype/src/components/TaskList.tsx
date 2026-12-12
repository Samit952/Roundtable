import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, GitPullRequest, Plus, Sparkles } from "lucide-react";
import { useStore } from "../state/store";
import { cx, stateMeta, stateOrder, toneText } from "../lib/meta";
import type { Task } from "../types";
import { Button, GithubMark, Kbd, SeatBadge } from "./ui";

export function TaskList({ onNew, onSelected }: { onNew: () => void; onSelected?: () => void }) {
  const { state, actions } = useStore();
  const [doneOpen, setDoneOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedId = state.view.kind === "task" ? state.view.id : null;

  const groups = useMemo(
    () => stateOrder.map((s) => ({ state: s, tasks: state.tasks.filter((t) => t.state === s) })).filter((g) => g.tasks.length),
    [state.tasks],
  );
  const toFill = state.tasks.filter((t) => t.chairWillFill && t.state === "todo");

  // Up and Down move between cards, like a list.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const cards = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-card]") ?? [])];
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  return (
    <section aria-label="Tasks" className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <h2 className="text-base font-semibold">Tasks</h2>
        <Button size="sm" variant="secondary" icon={<Plus size={15} />} onClick={onNew} aria-keyshortcuts="n">
          New task
          <Kbd>N</Kbd>
        </Button>
      </div>

      {toFill.length > 0 && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-md border border-dashed border-line-strong px-3 py-2 text-sm">
          <span className="text-ink-2">
            {toFill.length} one-line task{toFill.length > 1 ? "s" : ""} for the Chair
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-sm font-medium text-ink hover:bg-raised"
            onClick={() => actions.toast("The Chair would write a title, details, seat and done-when list for you to approve.")}
          >
            <Sparkles size={14} aria-hidden /> Fill them in
          </button>
        </div>
      )}

      <div ref={listRef} onKeyDown={onKey} className="scroll-quiet flex-1 space-y-4 overflow-y-auto px-3 pb-6">
        {groups.map((g) => {
          const m = stateMeta[g.state];
          const Icon = m.icon;
          const collapsible = g.state === "done";
          const shown = !collapsible || doneOpen;
          return (
            <div key={g.state} role="group" aria-label={`${m.label}, ${g.tasks.length}`}>
              <button
                type="button"
                disabled={!collapsible}
                aria-expanded={collapsible ? doneOpen : undefined}
                onClick={() => setDoneOpen((o) => !o)}
                className="mb-1.5 flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs font-semibold text-ink-3 disabled:cursor-default"
              >
                <Icon size={13} className={toneText[m.tone]} aria-hidden />
                <span className={g.state === "needs_you" ? "text-attention" : undefined}>{m.label}</span>
                <span className="tabular font-normal">{g.tasks.length}</span>
                {collapsible && <ChevronRight size={13} className={cx("ml-auto transition-transform", doneOpen && "rotate-90")} aria-hidden />}
              </button>
              {shown && (
                <ul className="space-y-1.5">
                  {g.tasks.map((t) => (
                    <li key={t.id}>
                      <TaskCard
                        task={t}
                        selected={t.id === selectedId}
                        onSelect={() => {
                          actions.select(t.id);
                          onSelected?.();
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TaskCard({ task: t, selected, onSelect }: { task: Task; selected: boolean; onSelect: () => void }) {
  const { state } = useStore();
  const seat = state.seats.find((s) => s.id === t.seat);
  const waitingOnYou = t.state === "working" && seat && seat.mode !== "automatic";
  const sub = subline(t, waitingOnYou ? (seat!.mode === "handoff" ? "Waiting for you to paste the answer" : "Waiting for you in the app") : null, state.tasks);

  return (
    <button
      type="button"
      data-card
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cx(
        "group relative w-full rounded-md border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-150",
        selected ? "border-line-strong bg-raised shadow-[var(--shadow)]" : "border-transparent hover:bg-raised/60",
        t.state === "needs_you" && !selected && "border-[color-mix(in_oklab,var(--attention)_35%,transparent)]",
      )}
    >
      {selected && <span aria-hidden className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-full" style={{ background: t.seat ? `var(--seat-${t.seat})` : "var(--ink-3)" }} />}
      <div className="flex items-start gap-2">
        <span className="tabular mt-px text-xs text-ink-3">{t.id}</span>
        <span className="line-clamp-2 flex-1 text-sm font-medium text-ink">{t.title}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[22px]">
        <SeatBadge seat={t.seat} />
        {t.round > 0 && !["done", "todo"].includes(t.state) && (
          <span className="tabular text-xs text-ink-3">
            round {t.round} of {t.maxRounds}
          </span>
        )}
        {t.pr && (
          <span className="inline-flex items-center gap-1 text-xs text-ink-2">
            <GitPullRequest size={12} aria-hidden />#{t.pr.number}
          </span>
        )}
        {t.issue && (
          <span className="inline-flex items-center gap-1 text-xs text-ink-3" title={t.issue.imported ? "Imported from GitHub Issues" : "Synced to GitHub Issues"}>
            <GithubMark size={12} />
            {t.issue.imported ? `From issue #${t.issue.number}` : `#${t.issue.number}`}
          </span>
        )}
      </div>
      {sub && <div className={cx("mt-1.5 pl-[22px] text-xs", sub.tone)}>{sub.text}</div>}
    </button>
  );
}

function subline(t: Task, waiting: string | null, all: Task[]): { text: string; tone: string } | null {
  if (t.chairWillFill) return { text: "Chair will fill in the details", tone: "text-ink-3 italic" };
  if (waiting) return { text: waiting, tone: "text-attention" };
  if (t.state === "needs_you") return { text: `The Chair wants your call on round ${t.round}`, tone: "text-attention" };
  if (t.state === "waiting_for_limit") return { text: t.limitChoice === "wait" ? "Starts by itself when the limit resets" : "Out of usage. Move it or wait?", tone: t.limitChoice ? "text-ink-3" : "text-attention" };
  if (t.state === "review" && t.pr) return { text: "Ready to merge on GitHub", tone: "text-good" };
  if (t.state === "review") return { text: "Passed. Mark it done when you're happy", tone: "text-good" };
  if (t.state === "failed") return { text: "Failed. Open it to retry", tone: "text-danger" };
  if (t.state === "todo" && t.dependsOn.length) {
    const open = t.dependsOn.filter((d) => all.find((x) => x.id === d)?.state !== "done");
    if (open.length) return { text: `Waits for ${open.map((d) => `#${d}`).join(", ")}`, tone: "text-ink-3" };
  }
  if (t.state === "todo" && t.queued) return { text: "Queued. Starts when the seat is free", tone: "text-ink-3" };
  return null;
}
