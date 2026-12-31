// Right column (A6): seats and usage, then the
// shared notes. Meters show only numbers a seat reported (Claude Code from its runs,
// the Antigravity CLI from `agy usage`), never a made-up figure.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AlertTriangle, BellRing, Crown, FileText, Plus, Trash2, X } from "lucide-react";
import { SEAT_INFO, seatLabel, type AgentsResponse, type SeatConfig, type SeatId, type SeatOut, type SeatUsage, type TableInfo, type TaskInfo, type UsageWindow } from "../../../shared/types.ts";
import { needsSetup, seatProblem, type SeatProblem } from "../../../shared/usable.ts";
import { whenText } from "../../../shared/when.ts";
import { api } from "../api.ts";
import { sendDraft, useTextDraft } from "../lib/drafts.ts";
import { focusNext } from "../lib/focus.ts";
import { githubLines } from "../lib/github-lines.ts";
import { useTicking } from "../lib/hooks.ts";
import { ago, cx, errorText, seatTextColor, tooLong } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { Button, IconButton, InlineError, Meter, SeatDot, TooLong } from "./ui.tsx";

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
      <Alerts />
      {githubLines(table).map((line) => (
        <p key={line} role="status" className="flex items-start gap-1.5 text-xs text-ink-3">
          <AlertTriangle size={13} className="mt-px shrink-0 text-attention" aria-hidden="true" />
          <span>{line}</span>
        </p>
      ))}
      <Seats table={table} tasks={tasks ?? []} onSelect={onSelect} />
      <Notes table={table} />
    </aside>
  );
}

/** Limits reset and alerts end with time alone. The server says so too, but a page that slept missed it. */
const KEEP_FRESH = { refetchInterval: 60_000, refetchOnWindowFocus: "always" } as const;

/** "3 min ago", kept true while the page stays open. */
function Ago({ iso }: { iso: string }) {
  useTicking();
  return <>{ago(iso)}</>;
}

/** Usage alerts (A10): each level once per usage window, until the window resets or you dismiss it. */
function Alerts() {
  const qc = useQueryClient();
  const alerts = useQuery({ queryKey: keys.alerts, queryFn: api.alerts, ...KEEP_FRESH });
  const dismiss = useMutation({
    mutationFn: (id: number) => api.dismissAlert(id),
    onMutate: (id) => qc.setQueryData(keys.alerts, (old: typeof alerts.data) => old?.filter((a) => a.id !== id)),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.alerts }),
  });
  const list = alerts.data ?? [];
  if (list.length === 0) return null;
  return (
    <section aria-label="Alerts" className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-2">
        <BellRing size={14} aria-hidden="true" /> Alerts
      </h2>
      {list.map((a) => {
        const danger = a.level >= 90;
        return (
          <div
            key={a.id}
            role="status"
            className={cx(
              "anim-fade-up flex items-start gap-2.5 rounded-md border px-3 py-2.5",
              danger ? "border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft" : "border-[color-mix(in_oklab,var(--attention)_40%,transparent)] bg-attention-soft",
            )}
          >
            <AlertTriangle size={15} className={cx("mt-0.5 shrink-0", danger ? "text-danger" : "text-attention")} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-ink">{a.text}</p>
              <p className="text-xs text-ink-3">
                <Ago iso={a.createdAt} />
                {a.expiresAt ? `. Goes away when it resets, ${whenText(a.expiresAt)}.` : "."}
              </p>
            </div>
            <IconButton label="Dismiss alert" className="-my-1 -mr-1.5 size-7" onClick={() => dismiss.mutate(a.id)}>
              <X size={14} />
            </IconButton>
          </div>
        );
      })}
    </section>
  );
}

function Seats({ table, tasks, onSelect }: { table: TableInfo; tasks: TaskInfo[]; onSelect: (id: number) => void }) {
  const usage = useQuery({ queryKey: keys.usage, queryFn: api.usage, ...KEEP_FRESH });
  // While an AI is missing or not signed in, look again when you come back to the window:
  // the server hears the answer, and the usage numbers come with it.
  const unset = table.seats.some((s) => needsSetup(seatProblem(s.seat, table, usage.data)));
  const { refetch: lookAgain } = useQuery({ queryKey: keys.computer, queryFn: api.checks, enabled: unset, staleTime: Infinity });
  useEffect(() => {
    if (!unset) return;
    const look = () => void lookAgain();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [unset, lookAgain]);
  // Seats that are on first, each group in A5 order.
  const seats = [...table.seats.filter((s) => s.enabled), ...table.seats.filter((s) => !s.enabled)];
  return (
    <section aria-label="Seats and usage" className="space-y-2">
      <h2 className="text-sm font-semibold text-ink-2">Seats &amp; usage</h2>
      <ul className="space-y-2">
        {seats.map((s) => (
          <li key={s.seat}>
            <SeatCard
              table={table}
              config={s}
              tasks={tasks}
              problem={seatProblem(s.seat, { seats: [{ seat: s.seat, enabled: true }] }, usage.data)}
              runsToday={usage.data?.runsToday[s.seat]}
              chairToday={usage.data?.chairToday[s.seat] ?? 0}
              reading={usage.data ? usage.data.seats[s.seat] : undefined}
              out={usage.data?.out[s.seat] ?? null}
              alertAt={usage.data ? (usage.data.alertLevels[s.seat][0] ?? null) : 75}
              stopAt={usage.data?.stopAt ?? 90}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "4 runs today", "4 runs and 12 Chair calls today". */
export function todayText(runs: number | undefined, chair: number): string {
  if (runs === undefined) return "Counting runs";
  const calls = chair > 0 ? ` and ${chair} Chair ${chair === 1 ? "call" : "calls"}` : "";
  return `${runs} ${runs === 1 ? "run" : "runs"}${calls} today`;
}

export function SeatCard({
  table,
  config: s,
  tasks,
  problem,
  runsToday,
  chairToday,
  reading,
  out,
  alertAt,
  stopAt,
  onSelect,
}: {
  table: TableInfo;
  config: SeatConfig;
  tasks: TaskInfo[];
  /** What is in the way of using it besides the table's switch. Not installed or signed in: it gets no tasks. */
  problem: SeatProblem | null;
  runsToday: number | undefined;
  /** Calls to it as the Chair today. */
  chairToday: number;
  /** undefined while loading, null when the seat hasn't reported usage. */
  reading: SeatUsage | null | undefined;
  out: SeatOut | null;
  /** Its lowest alert level. null: you took them all off. */
  alertAt: number | null;
  stopAt: number;
  onSelect: (id: number) => void;
}) {
  const qc = useQueryClient();
  const info = SEAT_INFO[s.seat];
  const isChair = s.seat === table.chairSeat;
  const missing = problem?.why === "missing";
  const signedOut = s.enabled && problem?.why === "signed-out";
  const busy = tasks.find((t) => t.seat === s.seat && (t.running || t.state === "checking"));
  const toggle = useMutation({
    mutationFn: () => api.updateTable(table.id, { seats: [{ ...s, enabled: !s.enabled }] }),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });

  return (
    <div className={cx("rounded-md border border-line bg-surface p-3 transition-opacity", (!s.enabled || missing) && "opacity-60")}>
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5">
          <SeatDot seat={s.seat} size={9} />
        </span>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{info.name}</span>
            {isChair && (
              <span className="inline-flex items-center gap-1 rounded-full px-1.5 py-px text-xs font-medium" style={{ color: "var(--seat-chair-text)", background: "color-mix(in oklab, var(--seat-chair) 13%, transparent)" }}>
                <Crown size={11} aria-hidden="true" /> Chair
              </span>
            )}
          </div>
        </div>
        {!isChair && !missing && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            aria-label={`${info.name} seat`}
            title={s.enabled ? "On at this table" : "Off at this table"}
            aria-disabled={toggle.isPending || undefined}
            onClick={() => !toggle.isPending && toggle.mutate()}
            className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", s.enabled ? "bg-invert" : "bg-line-strong")}
          >
            <span className={cx("absolute top-0.5 left-0.5 size-4 rounded-full bg-surface transition-transform duration-200", s.enabled && "translate-x-4")} />
          </button>
        )}
      </div>

      {signedOut && problem && (
        <div className="mt-2 pl-[19px] text-xs text-ink-2">
          <p>
            <span className="font-medium text-attention">Not signed in.</span> {isChair ? "It can't plan or check, and gets no tasks, until you sign in." : "It gets no tasks until you sign in."}
          </p>
          {problem.fix && <p className="mt-1">{problem.fixIsCommand ? <>Run this in a terminal: <code className="font-mono break-all text-ink select-all">{problem.fix}</code></> : `${problem.fix}.`}</p>}
        </div>
      )}
      {s.enabled && !missing && !signedOut && (
        <div className="mt-3 space-y-2.5 pl-[19px]">
          <UsageMeters seat={s.seat} reading={reading} alertAt={alertAt} stopAt={stopAt} />
          <p className="tabular text-xs text-ink-3">{todayText(runsToday, chairToday)}</p>
          {s.seat === "codex" && chairToday > 0 && <p className="text-xs text-ink-3">Codex doesn't say how much its Chair calls use, so it can run out sooner than it looks.</p>}
          <LimitRow seat={s.seat} out={out} />
          {busy && (
            <button type="button" className="block max-w-full text-left text-xs text-ink-2 hover:text-ink hover:underline" onClick={() => onSelect(busy.id)}>
              Busy with <span className="tabular">#{busy.id}</span> <bdi>{busy.title}</bdi>
            </button>
          )}
        </div>
      )}
      {missing && <p className="mt-2 pl-[19px] text-xs text-ink-3">{isChair ? "Not installed on this computer. The Chair can't plan or check without it." : "Not installed on this computer, so the Chair skips it."}</p>}
      {!s.enabled && !missing && <p className="mt-2 pl-[19px] text-xs text-ink-3">Off. Turn it on to give it tasks.</p>}
      {toggle.error && (
        <div className="mt-2 pl-[19px]">
          <InlineError>{errorText(toggle.error)}</InlineError>
        </div>
      )}
    </div>
  );
}

function windowSub(w: UsageWindow | null): string | undefined {
  if (!w) return undefined;
  if (w.reset) return w.resetsAt ? `Reset at ${whenText(w.resetsAt)}. New number after the next run` : "You said it's back. New number after the next run";
  return w.resetsAt ? `Resets ${whenText(w.resetsAt)}` : undefined;
}

/**
 * The 5-hour and weekly meters (A10). Claude Code reports them with every run, the
 * Antigravity CLI through `agy usage`, the Codex CLI in its session files. Codex
 * shows nothing until a run has numbers (an API-key login never has any).
 */
function UsageMeters({ seat, reading, alertAt, stopAt }: { seat: SeatConfig["seat"]; reading: SeatUsage | null | undefined; alertAt: number | null; stopAt: number }) {
  if (reading === undefined) return null;
  if (seat === "codex" && reading === null) return null;
  const empty = seat === "claude" ? "After its first run" : "Not read yet";
  const pct = (w: UsageWindow | null) => (w ? (w.reset ? 0 : w.pct) : null);
  return (
    <>
      <Meter label="5-hour" pct={pct(reading?.fiveHour ?? null)} sub={windowSub(reading?.fiveHour ?? null)} alertAt={alertAt} stopAt={stopAt} emptyText={empty} />
      <Meter label="Weekly" pct={pct(reading?.weekly ?? null)} sub={windowSub(reading?.weekly ?? null)} alertAt={alertAt} stopAt={stopAt} emptyText={empty} />
      {reading?.extra && <p className="text-xs text-ink-2">Your plan's limit is used up. Runs go on with your paid extra usage.</p>}
      {reading && <p className="text-xs text-ink-3">Read <Ago iso={reading.readAt} /></p>}
    </>
  );
}

/** When "I hit the limit" says the seat comes back. */
export const RETURN_TIMES = [
  { label: "in 1 h", ms: 3_600_000 },
  { label: "in 5 h", ms: 5 * 3_600_000 },
  { label: "tomorrow", ms: 24 * 3_600_000 },
  // A weekly limit.
  { label: "in 3 days", ms: 3 * 24 * 3_600_000 },
  { label: "in 7 days", ms: 7 * 24 * 3_600_000 },
] as const;

/**
 * "I hit the limit" (A10): tell Roundtable a seat is out and when it comes back. Its
 * tasks then follow the table's limit rule, and waiting ones start once it is back.
 */
export function LimitRow({ seat, out }: { seat: SeatId; out: SeatOut | null }) {
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const set = useMutation({
    mutationFn: (until: string | null) => api.seatLimit(seat, until),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keys.usage });
      setPicking(false);
      focusNext(`#limit-${seat}, #back-${seat}`);
    },
  });
  let body;
  if (out) {
    body = (
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium text-danger" title={out.reason}>
          Out until {whenText(out.until)}
        </span>
        <Button id={`back-${seat}`} size="sm" variant="ghost" disabled={set.isPending} onClick={() => set.mutate(null)}>
          It's back
        </Button>
      </div>
    );
  } else if (picking) {
    body = (
      <div className="anim-fade-up">
        <p className="mb-1.5 text-xs text-ink-2">When does it come back?</p>
        <div className="flex flex-wrap gap-1.5">
          {RETURN_TIMES.map((r) => (
            <Button key={r.label} size="sm" disabled={set.isPending} onClick={() => set.mutate(new Date(Date.now() + r.ms).toISOString())}>
              {r.label}
            </Button>
          ))}
          <Button
            id={`limit-cancel-${seat}`}
            size="sm"
            variant="ghost"
            onClick={() => {
              setPicking(false);
              focusNext(`#limit-${seat}`);
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-ink-2">
          <span className="mr-1.5 inline-block size-1.5 rounded-full bg-good align-middle" aria-hidden="true" />
          OK
        </span>
        <Button
          id={`limit-${seat}`}
          size="sm"
          variant="ghost"
          onClick={() => {
            setPicking(true);
            focusNext(`#limit-cancel-${seat}`);
          }}
        >
          I hit the limit
        </Button>
      </div>
    );
  }
  return (
    <>
      {body}
      {set.error && <InlineError>{errorText(set.error)}</InlineError>}
    </>
  );
}

const NOTES_SHOWN = 5;
/** The longest note the server takes (server/api/notes.ts). */
const MAX_NOTE = 2000;

function agentsText(r: AgentsResponse): string {
  if (!r.changed) return `AGENTS.md already lists these roles: ${r.path}`;
  return `${r.created ? "Wrote" : "Updated"} ${r.path}. Commit and push it, so every AI that opens the project sees the lanes.`;
}

/** The shared notes (A9): what each seat told the team, and notes you write yourself. */
export function Notes({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  const notes = useQuery({ queryKey: [...keys.notes(table.id), all], queryFn: () => api.notes(table.id, all), placeholderData: (before, query) => (query?.queryKey[1] === table.id ? before : undefined) });
  const key = `note:${table.id}`;
  const draft = useTextDraft(key);
  const words = draft.text.trim();
  // Open again when you were already writing.
  const [adding, setAdding] = useState(draft.text !== "");
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.notes(table.id) });
  const add = async () => {
    if (!words || tooLong(words, MAX_NOTE)) return;
    if (await sendDraft(key, draft.text, (text) => api.addNote(table.id, text.trim()))) {
      setAdding(false);
      focusNext("#add-note");
      refresh();
    }
  };
  const remove = useMutation({ mutationFn: (id: number) => api.deleteNote(id), onSuccess: () => focusNext("#add-note"), onSettled: refresh });
  const agents = useMutation({ mutationFn: () => api.writeAgents(table.id) });
  const list = notes.data?.notes ?? [];
  const total = notes.data?.total ?? 0;
  const shown = all ? list : list.slice(0, NOTES_SHOWN);

  return (
    <section aria-label="Shared notes" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink-2">Notes</h2>
        <Button id="add-note" size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          Add a note
        </Button>
      </div>
      <p className="text-xs text-ink-3">Every seat reads your notes and the latest from the others before it works. The Chair checks work against yours.</p>
      {adding && (
        <form
          className="anim-fade-up space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label htmlFor="note-input" className="visually-hidden">
            New note
          </label>
          <textarea
            id="note-input"
            autoFocus
            rows={2}
            value={draft.text}
            onChange={(e) => draft.set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setAdding(false);
              focusNext("#add-note");
            }}
            placeholder="Something every seat should know"
            className="w-full resize-y rounded-md border border-line bg-raised p-2.5 text-base text-ink placeholder:text-ink-3"
          />
          <TooLong text={words} max={MAX_NOTE} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={!words || draft.sending || tooLong(words, MAX_NOTE) !== null} aria-busy={draft.sending ? "true" : undefined}>
              {draft.sending ? "Saving" : "Save note"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                draft.set("");
                setAdding(false);
                focusNext("#add-note");
              }}
            >
              Cancel
            </Button>
          </div>
          {draft.error && <InlineError>{draft.error}</InlineError>}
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
                <span className="font-medium" style={{ color: seatTextColor(n.seat) }}>
                  {seatLabel(n.seat)}
                </span>
              ) : (
                <span className="font-medium text-ink-2">You</span>
              )}
              {n.taskId !== null && <span className="tabular">· #{n.taskId}</span>}
              <span>· <Ago iso={n.createdAt} /></span>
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
      {total > NOTES_SHOWN && (
        <button type="button" onClick={() => setAll((a) => !a)} aria-expanded={all} className="rounded px-2 text-sm text-ink-2 underline-offset-2 hover:underline">
          {all ? "Show fewer" : `Show all ${total}`}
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
