// Right column (A6, prototype/src/components/RightPanel.tsx): seats and usage, then the
// shared notes. Meters show only numbers a seat reported (Claude Code from its runs,
// the Antigravity CLI from `agy usage`), never a made-up figure.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Crown, FileText, Plus, Trash2 } from "lucide-react";
import { SEAT_INFO, seatLabel, type AgentsResponse, type SeatConfig, type SeatUsage, type TableInfo, type TaskInfo, type UsageWindow } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { ago, cx, errorText, seatColor } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { Button, InlineError, Meter, SeatDot } from "./ui.tsx";

export function RightPanel({ table, tasks, onSelect }: { table: TableInfo | undefined; tasks: TaskInfo[] | undefined; onSelect: (id: number) => void }) {
  if (!table) {
    return (
      <aside aria-label="Seats, usage and notes" aria-busy="true" className="h-full space-y-2 px-4 pt-4">
        {[0, 1, 2].map((i) => (
          <span key={i} className="anim-pulse block h-28 rounded-md bg-raised" />
        ))}
      </aside>
    );
  }
  return (
    <aside aria-label="Seats, usage and notes" className="scroll-quiet h-full space-y-6 overflow-y-auto px-4 pt-4 pb-8">
      <Seats table={table} tasks={tasks ?? []} onSelect={onSelect} />
      <Notes table={table} />
    </aside>
  );
}

function Seats({ table, tasks, onSelect }: { table: TableInfo; tasks: TaskInfo[]; onSelect: (id: number) => void }) {
  const usage = useQuery({ queryKey: keys.usage, queryFn: api.usage });
  // Seats that are on first, each group in A5 order.
  const seats = [...table.seats.filter((s) => s.enabled), ...table.seats.filter((s) => !s.enabled)];
  return (
    <section aria-label="Seats and usage" className="space-y-2">
      <h2 className="text-sm font-semibold text-ink-2">Seats &amp; usage</h2>
      <ul className="space-y-2">
        {seats.map((s) => (
          <li key={s.seat}>
            <SeatCard table={table} config={s} tasks={tasks} runsToday={usage.data?.runsToday[s.seat]} reading={usage.data ? usage.data.seats[s.seat] : undefined} stopAt={usage.data?.stopAt ?? 90} onSelect={onSelect} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SeatCard({
  table,
  config: s,
  tasks,
  runsToday,
  reading,
  stopAt,
  onSelect,
}: {
  table: TableInfo;
  config: SeatConfig;
  tasks: TaskInfo[];
  runsToday: number | undefined;
  /** undefined while loading, null when the seat hasn't reported usage. */
  reading: SeatUsage | null | undefined;
  stopAt: number;
  onSelect: (id: number) => void;
}) {
  const qc = useQueryClient();
  const info = SEAT_INFO[s.seat];
  const isChair = s.seat === table.chairSeat;
  const busy = tasks.find((t) => t.seat === s.seat && (t.running || t.state === "checking"));
  const toggle = useMutation({
    mutationFn: () => api.updateTable(table.id, { seats: [{ ...s, enabled: !s.enabled }] }),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });

  return (
    <div className={cx("rounded-md border border-line bg-surface p-3 transition-opacity", !s.enabled && "opacity-60")}>
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5">
          <SeatDot seat={s.seat} size={9} />
        </span>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{info.name}</span>
            {isChair && (
              <span className="inline-flex items-center gap-1 rounded-full px-1.5 py-px text-xs font-medium" style={{ color: "var(--seat-chair)", background: "color-mix(in oklab, var(--seat-chair) 13%, transparent)" }}>
                <Crown size={11} aria-hidden="true" /> Chair
              </span>
            )}
          </div>
        </div>
        {!isChair && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            aria-label={`${info.name} seat`}
            title={s.enabled ? "On at this table" : "Off at this table"}
            disabled={toggle.isPending}
            onClick={() => toggle.mutate()}
            className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", s.enabled ? "bg-invert" : "bg-line-strong")}
          >
            <span className={cx("absolute top-0.5 left-0.5 size-4 rounded-full bg-surface transition-transform duration-200", s.enabled && "translate-x-4")} />
          </button>
        )}
      </div>

      {s.enabled && (
        <div className="mt-3 space-y-2.5 pl-[19px]">
          <UsageMeters seat={s.seat} reading={reading} stopAt={stopAt} />
          <p className="tabular text-xs text-ink-3">{runsToday === undefined ? "Counting runs" : `${runsToday} ${runsToday === 1 ? "run" : "runs"} today`}</p>
          {busy && (
            <button type="button" className="block text-left text-xs text-ink-2 hover:text-ink hover:underline" onClick={() => onSelect(busy.id)}>
              Busy with <span className="tabular">#{busy.id}</span> {busy.title}
            </button>
          )}
        </div>
      )}
      {!s.enabled && <p className="mt-2 pl-[19px] text-xs text-ink-3">Off. Turn it on to give it tasks.</p>}
      {toggle.error && (
        <div className="mt-2 pl-[19px]">
          <InlineError>{errorText(toggle.error)}</InlineError>
        </div>
      )}
    </div>
  );
}

/** "3:40 PM" today, else "Fri 3:40 PM". */
function when(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}

function windowSub(w: UsageWindow | null): string | undefined {
  if (!w) return undefined;
  if (w.reset) return `Reset at ${w.resetsAt ? when(w.resetsAt) : "its reset time"}. New number after the next run`;
  return w.resetsAt ? `Resets ${when(w.resetsAt)}` : undefined;
}

/**
 * The 5-hour and weekly meters (A10). Claude Code reports them with every run, the
 * Antigravity CLI through `agy usage`. The Codex CLI doesn't tell other programs,
 * so its card shows runs today only.
 */
function UsageMeters({ seat, reading, stopAt }: { seat: SeatConfig["seat"]; reading: SeatUsage | null | undefined; stopAt: number }) {
  if (seat === "codex") return null;
  if (reading === undefined) return null;
  const empty = seat === "claude" ? "After its first run" : "Not read yet";
  const pct = (w: UsageWindow | null) => (w ? (w.reset ? 0 : w.pct) : null);
  return (
    <>
      <Meter label="5-hour" pct={pct(reading?.fiveHour ?? null)} sub={windowSub(reading?.fiveHour ?? null)} stopAt={stopAt} emptyText={empty} />
      <Meter label="Weekly" pct={pct(reading?.weekly ?? null)} sub={windowSub(reading?.weekly ?? null)} stopAt={stopAt} emptyText={empty} />
      {reading && <p className="text-xs text-ink-3">Read {ago(reading.readAt)}</p>}
    </>
  );
}

const NOTES_SHOWN = 5;

function agentsText(r: AgentsResponse): string {
  if (!r.changed) return `AGENTS.md already lists these roles: ${r.path}`;
  return `${r.created ? "Wrote" : "Updated"} ${r.path}. Commit and push it, so every AI that opens the project sees the lanes.`;
}

/** The shared notes (A9): what each seat told the team, and notes you write yourself. */
function Notes({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const notes = useQuery({ queryKey: keys.notes(table.id), queryFn: () => api.notes(table.id) });
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.notes(table.id) });
  const add = useMutation({
    mutationFn: () => api.addNote(table.id, text.trim()),
    onSuccess: () => {
      setText("");
      setAdding(false);
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: (id: number) => api.deleteNote(id), onSettled: refresh });
  const agents = useMutation({ mutationFn: () => api.writeAgents(table.id) });
  const list = notes.data ?? [];
  const shown = all ? list : list.slice(0, NOTES_SHOWN);

  return (
    <section aria-label="Shared notes" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink-2">Notes</h2>
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          Add a note
        </Button>
      </div>
      <p className="text-xs text-ink-3">Every seat reads these before it works.</p>
      {adding && (
        <form
          className="anim-fade-up space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate();
          }}
        >
          <label htmlFor="note-input" className="visually-hidden">
            New note
          </label>
          <textarea
            id="note-input"
            autoFocus
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
            placeholder="Something every seat should know"
            className="w-full resize-y rounded-md border border-line bg-raised p-2.5 text-base text-ink placeholder:text-ink-3"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={!text.trim() || add.isPending} aria-busy={add.isPending ? "true" : undefined}>
              {add.isPending ? "Saving" : "Save note"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
          {add.error && <InlineError>{errorText(add.error)}</InlineError>}
        </form>
      )}
      {notes.error && <InlineError>Couldn't load the notes.</InlineError>}
      {!notes.data && !notes.error && <p className="text-xs text-ink-3">Loading the notes.</p>}
      {notes.data && list.length === 0 && <p className="text-xs text-ink-3">No notes yet. Seats leave a short note here after each task, and you can add your own.</p>}
      <ul className="space-y-1">
        {shown.map((n) => (
          <li key={n.id} className="group anim-fade-up rounded-md px-2 py-2 hover:bg-surface">
            <div className="flex items-center gap-1.5 text-xs text-ink-3">
              {n.seat ? (
                <span className="font-medium" style={{ color: seatColor(n.seat) }}>
                  {seatLabel(n.seat)}
                </span>
              ) : (
                <span className="font-medium text-ink-2">You</span>
              )}
              {n.taskId !== null && <span className="tabular">· #{n.taskId}</span>}
              <span>· {ago(n.createdAt)}</span>
              <button
                type="button"
                aria-label={`Remove the note from ${ago(n.createdAt)}`}
                title="Remove note"
                disabled={remove.isPending && remove.variables === n.id}
                onClick={() => remove.mutate(n.id)}
                className="ml-auto grid size-6 place-items-center rounded text-ink-3 transition-opacity hover:text-danger focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
              >
                <Trash2 size={13} />
              </button>
            </div>
            <p className="mt-0.5 text-sm whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{n.text}</p>
          </li>
        ))}
      </ul>
      {list.length > NOTES_SHOWN && (
        <button type="button" onClick={() => setAll((a) => !a)} aria-expanded={all} className="rounded px-2 text-sm text-ink-2 underline-offset-2 hover:underline">
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
      {remove.error && <InlineError>{errorText(remove.error)}</InlineError>}
      <div className="pt-1">
        <Button
          size="sm"
          variant="ghost"
          icon={<FileText size={14} />}
          title="Writes the seat roles into AGENTS.md in the project folder. You commit it."
          disabled={agents.isPending}
          aria-busy={agents.isPending ? "true" : undefined}
          onClick={() => agents.mutate()}
        >
          {agents.isPending ? "Writing" : "Write AGENTS.md"}
        </Button>
        {agents.data && (
          <p className="mt-1 px-2 text-xs text-ink-3" role="status">
            {agentsText(agents.data)}
          </p>
        )}
        {agents.error && <InlineError>{errorText(agents.error)}</InlineError>}
      </div>
    </section>
  );
}
