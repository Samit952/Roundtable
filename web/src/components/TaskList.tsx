// Left column (A6): tasks grouped by state, backed by the real task list.
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight, GitPullRequest, Plus, Sparkles } from "lucide-react";
import type { TableInfo, TaskInfo, TaskState } from "../../../shared/types.ts";
import { useChat, useFill } from "../chairMutations.ts";
import { newTaskKey, useDraft } from "../lib/drafts.ts";
import { hasWords, type TaskEdits } from "../lib/taskEdits.ts";
import { cx, errorText, prNumber, stateMeta, stateOrder, toneText } from "../lib/meta.ts";
import { newestFill } from "../lib/plans.ts";
import { PR_WORDS, onBranch, prLine } from "../lib/finished.ts";
import { youCheck } from "../lib/calls.ts";
import { moveIn } from "../lib/focus.ts";
import { useUsage } from "../lib/hooks.ts";
import { heldBack } from "../lib/seats.ts";
import { isPending } from "../taskMutations.ts";
import { roundText } from "./bits.tsx";
import { Button, Kbd, SeatBadge } from "./ui.tsx";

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
  const failed = waiting.map((t) => newestFill(chat.data.plans, t.id)).find((p) => p?.status === "failed");
  const problem = fill.error ? errorText(fill.error) : failed && !fill.isPending ? `The Chair couldn't do it. ${failed.error ?? "Ask again."}` : null;
  return (
    <div className="mx-3 mb-2 rounded-md border border-dashed border-line-strong px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-2">
          {waiting.length} one-line task{waiting.length > 1 ? "s" : ""} for the Chair
        </span>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-sm font-medium text-ink hover:bg-raised disabled:opacity-45"
          disabled={fill.isPending}
          aria-busy={fill.isPending ? "true" : undefined}
          onClick={() => fill.mutate(waiting.map((t) => t.id))}
        >
          <Sparkles size={14} aria-hidden="true" /> {fill.isPending ? "Asking" : "Fill them in"}
        </button>
      </div>
      {problem && (
        <p className="mt-1 line-clamp-4 text-xs text-danger [overflow-wrap:anywhere]" role="alert" title={problem}>
          {problem}
        </p>
      )}
    </div>
  );
}

/** Words typed into New task and not added yet, or what the server said to them. */
function UnsentTask({ tableId, onNew }: { tableId: number; onNew: () => void }) {
  const { value, sending, error } = useDraft<TaskEdits>(newTaskKey(tableId));
  if (sending || !hasWords(value)) return null;
  return (
    <div className="mx-3 mb-2 rounded-md border border-dashed border-line-strong px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-2">{error ? "Your new task wasn't added" : "A new task you didn't add yet"}</span>
        <button type="button" className="shrink-0 rounded px-1.5 py-1 text-sm font-medium text-ink hover:bg-raised" onClick={onNew}>
          Go on writing
        </button>
      </div>
      {error && (
        <p className="mt-1 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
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

/** The tasks by state, in the list's order. In Done the last one that finished comes first. */
export function taskGroups(tasks: TaskInfo[]): { state: TaskState; tasks: TaskInfo[] }[] {
  return stateOrder
    .map((s) => {
      const group = tasks.filter((t) => t.state === s);
      return { state: s, tasks: s === "done" ? group.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id) : group };
    })
    .filter((g) => g.tasks.length > 0);
}

export function TaskList({ table, tasks, error, selected, onSelect, onNew }: Props) {
  const usage = useUsage();
  const [doneOpen, setDoneOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => taskGroups(tasks ?? []), [tasks]);

  // Up and Down move between cards, like a list.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return; // Home and End scroll
    const cards = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-card]") ?? [])];
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    cards[moveIn(e.key, i, cards.length, false) ?? i]?.focus();
  };

  return (
    <section aria-label="Tasks" className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <h2 className="text-base font-semibold">Tasks</h2>
        <Button size="sm" icon={<Plus size={15} />} onClick={onNew} disabled={!table} aria-keyshortcuts="n">
          New task
          <Kbd>N</Kbd>
        </Button>
      </div>

      {table && <UnsentTask tableId={table.id} onNew={onNew} />}
      {table && tasks && tasks.length > 0 && <FillBar tableId={table.id} tasks={tasks} />}

      <div ref={listRef} onKeyDown={onKey} className="scroll-quiet flex-1 space-y-4 overflow-y-auto px-3 pb-6">
        {error && (
          <p className="rounded-md border border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft px-3 py-2.5 text-sm" role="alert">
            {error}
          </p>
        )}
        {!error && !tasks && (
          <div className="space-y-1.5" aria-busy="true" aria-label="Loading tasks">
            {[0, 1, 2].map((i) => (
              <span key={i} className="anim-pulse block h-[72px] rounded-md bg-raised" />
            ))}
          </div>
        )}
        {tasks && tasks.length === 0 && (
          <div className="px-1 pt-2 text-sm">
            <p className="font-medium text-ink">No tasks yet.</p>
            <p className="mt-1 text-ink-3">Ask the Chair for something in the bar below the workflow, or press New task.</p>
          </div>
        )}
        {tasks &&
          groups.map((g) => {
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
                  <Icon size={13} className={toneText[m.tone]} aria-hidden="true" />
                  <span className={g.state === "needs_you" ? "text-attention" : undefined}>{m.label}</span>
                  <span className="tabular font-normal">{g.tasks.length}</span>
                  {collapsible && <ChevronRight size={13} className={cx("ml-auto transition-transform", doneOpen && "rotate-90")} aria-hidden="true" />}
                </button>
                {shown && (
                  <ul className="space-y-1.5">
                    {g.tasks.map((t) => (
                      <li key={t.id}>
                        <TaskCard task={t} tasks={tasks} held={table ? heldBack(t, table, usage) : null} mine={table !== undefined && youCheck(t, table)} maxRounds={table?.maxRounds ?? 3} selected={t.id === selected} onSelect={() => onSelect(t.id)} />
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

function TaskCard({ task: t, tasks, held, mine, maxRounds, selected, onSelect }: { task: TaskInfo; tasks: TaskInfo[]; held: { short: string } | null; mine: boolean; maxRounds: number; selected: boolean; onSelect: () => void }) {
  const pending = isPending(t);
  const sub = subline(t, tasks, held, mine);
  const round = !["done", "todo"].includes(t.state) ? roundText(t.round, maxRounds) : null;
  const pr = prNumber(t.prUrl);
  return (
    <button
      type="button"
      data-card
      onClick={onSelect}
      disabled={pending}
      aria-current={selected ? "true" : undefined}
      className={cx(
        "group relative w-full rounded-md border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-150",
        selected ? "border-line-strong bg-raised shadow-[var(--shadow)]" : "border-transparent hover:bg-raised/60",
        t.state === "needs_you" && !selected && "border-[color-mix(in_oklab,var(--attention)_35%,transparent)]",
        pending && "opacity-60",
      )}
    >
      {selected && <span aria-hidden="true" className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-full" style={{ background: t.seat ? `var(--seat-${t.seat})` : "var(--ink-3)" }} />}
      <div className="flex items-start gap-2">
        <span className="tabular mt-px min-w-3.5 text-xs text-ink-3">{pending ? "…" : t.id}</span>
        <span dir="auto" className="line-clamp-2 min-w-0 flex-1 text-sm font-medium text-ink">{t.title}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[22px]">
        <SeatBadge seat={t.seat} chairPicks={t.chairFills} />
        {round && <span className="tabular text-xs text-ink-3">{round}</span>}
        {pr !== null && (
          <span className="inline-flex items-center gap-1 text-xs text-ink-2">
            <GitPullRequest size={12} aria-hidden="true" />#{pr}
          </span>
        )}
      </div>
      {pending ? <div className="mt-1.5 pl-[22px] text-xs text-ink-3">Saving</div> : sub && <div className={cx("mt-1.5 pl-[22px] text-xs", sub.tone)}>{sub.text}</div>}
    </button>
  );
}

/** The line under a task in the list. */
export function subline(t: TaskInfo, all: TaskInfo[], held: { short: string } | null = null, mine = false): { text: string; tone: string } | null {
  if (t.chairFills && t.state === "todo") return { text: "Chair will fill in the details", tone: "text-ink-3 italic" };
  if (t.state === "needs_you" && t.pressed === "approve") return { text: "You approved it. It's being finished", tone: "text-ink-3" };
  if (t.state === "needs_you" && t.uncommitted) return { text: "Git refused to commit the work", tone: "text-attention" };
  if (t.state === "needs_you" && t.pushHold) return { text: "Not pushed. Look at what it found", tone: "text-attention" };
  if (t.state === "needs_you") return { text: t.round > 0 ? (mine ? `Round ${t.round} is ready for you to check` : `Waiting for your call on round ${t.round}`) : "Waiting for your call", tone: "text-attention" };
  if (t.state === "waiting_for_limit") return { text: "Waiting for the seat's limit to reset", tone: "text-ink-3" };
  if (t.state === "review" && t.prUrl) {
    return { text: prLine(t), tone: { good: "text-good", wait: "text-ink-3", attention: "text-attention" }[PR_WORDS[t.prState ?? "open"].tone] };
  }
  if (t.state === "review" && onBranch(t)) return { text: "Merge its branch, then mark it done", tone: "text-good" };
  if (t.state === "review") return { text: "Finished. Mark it done when you're happy", tone: "text-good" };
  if (t.state === "failed") return { text: "Failed. Open it to retry", tone: "text-danger" };
  if (t.state === "todo" && t.dependsOn.length) {
    const open = t.dependsOn.filter((d) => all.find((x) => x.id === d)?.state !== "done");
    if (open.length) return { text: `Waits for ${open.map((d) => `#${d}`).join(", ")}`, tone: "text-ink-3" };
  }
  if (t.state === "todo" && t.queued) return { text: `Queued. ${held?.short ?? "Starts when the seat is free"}`, tone: "text-ink-3" };
  return null;
}
