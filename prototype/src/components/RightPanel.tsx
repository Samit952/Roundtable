import { useState } from "react";
import { AlertTriangle, BellRing, Crown, Plus, Trash2, X } from "lucide-react";
import { useStore } from "../state/store";
import { cx, modeLabel, seatMeta } from "../lib/meta";
import type { Seat } from "../types";
import { Button, IconButton, Meter, SeatDot } from "./ui";

export function RightPanel() {
  return (
    <aside aria-label="Seats, usage and notes" className="scroll-quiet h-full space-y-6 overflow-y-auto px-4 pt-4 pb-8">
      <Alerts />
      <Seats />
      <Notes />
    </aside>
  );
}

function Alerts() {
  const { state, actions } = useStore();
  if (!state.alerts.length) return null;
  return (
    <section aria-label="Alerts" className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-2">
        <BellRing size={14} aria-hidden /> Alerts
      </h2>
      {state.alerts.map((a) => (
        <div
          key={a.id}
          role="status"
          className={cx(
            "anim-fade-up flex items-start gap-2.5 rounded-md border px-3 py-2.5",
            a.level === "danger" ? "border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft" : "border-[color-mix(in_oklab,var(--attention)_40%,transparent)] bg-attention-soft",
          )}
        >
          <AlertTriangle size={15} className={cx("mt-0.5 shrink-0", a.level === "danger" ? "text-danger" : "text-attention")} aria-hidden />
          <div className="flex-1 text-sm">
            <p className="font-medium text-ink">{a.text}</p>
            <p className="text-xs text-ink-3">{a.at}. Sent to your phone too.</p>
          </div>
          <IconButton label="Dismiss alert" className="-my-1 -mr-1.5 size-7" onClick={() => actions.dismissAlert(a.id)}>
            <X size={14} />
          </IconButton>
        </div>
      ))}
    </section>
  );
}

function Seats() {
  const { state } = useStore();
  return (
    <section aria-label="Seats and usage" className="space-y-2">
      <h2 className="text-sm font-semibold text-ink-2">Seats &amp; usage</h2>
      <ul className="space-y-2">
        {state.seats.map((s) => (
          <li key={s.id}>
            <SeatCard seat={s} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SeatCard({ seat: s }: { seat: Seat }) {
  const { state, actions } = useStore();
  const [picking, setPicking] = useState(false);
  const busy = state.tasks.find((t) => t.seat === s.id && (t.state === "working" || t.state === "checking"));
  const { alertLevels, stopAt } = state.settings;
  const alertAt = alertLevels[0] ?? 75;

  return (
    <div className={cx("rounded-md border border-line bg-surface p-3 transition-opacity", !s.enabled && "opacity-60")}>
      <div className="flex items-start gap-2.5">
        <span className="mt-1.5">
          <SeatDot seat={s.id} size={9} />
        </span>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">{s.name}</span>
            {s.isChair && (
              <span className="inline-flex items-center gap-1 rounded-full px-1.5 py-px text-xs font-medium" style={{ color: "var(--seat-chair)", background: "color-mix(in oklab, var(--seat-chair) 13%, transparent)" }}>
                <Crown size={11} aria-hidden /> Chair
              </span>
            )}
          </div>
          <p className="text-xs text-ink-3">
            {modeLabel[s.mode]} · {s.role}
          </p>
        </div>
        {s.id === "chatgpt" && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            aria-label={`${s.name} seat`}
            onClick={() => actions.toggleSeat(s.id)}
            className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", s.enabled ? "bg-invert" : "bg-line-strong")}
          >
            <span className={cx("absolute top-0.5 size-4 rounded-full bg-surface transition-[left] duration-200", s.enabled ? "left-[18px]" : "left-0.5")} />
          </button>
        )}
      </div>

      {s.enabled && (
        <div className="mt-3 space-y-2.5 pl-[19px]">
          {s.windows?.map((w) => (
            <Meter
              key={w.label}
              label={w.label}
              pct={w.usedPct}
              alertAt={alertAt}
              stopAt={stopAt}
              sub={w.usedPct >= 100 ? `Out. Resets ${w.resetsAt}` : `Resets ${w.resetsAt}`}
            />
          ))}
          {s.runsToday !== undefined && <p className="tabular text-xs text-ink-3">{s.runsToday} runs today</p>}

          {!s.canMeasure && (
            <>
              {s.outUntil ? (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-danger">Out until {s.outUntil}</span>
                  <Button size="sm" variant="ghost" onClick={() => actions.clearLimit(s.id)}>
                    It's back
                  </Button>
                </div>
              ) : picking ? (
                <div className="anim-fade-up">
                  <p className="mb-1.5 text-xs text-ink-2">When does it come back?</p>
                  <div className="flex flex-wrap gap-1.5">
                    {["in 1 h", "in 5 h", "tomorrow"].map((w) => (
                      <Button
                        key={w}
                        size="sm"
                        onClick={() => {
                          actions.hitLimit(s.id, w);
                          setPicking(false);
                        }}
                      >
                        {w}
                      </Button>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-ink-2">
                    <span className="mr-1.5 inline-block size-1.5 rounded-full bg-good align-middle" aria-hidden />
                    OK
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setPicking(true)}>
                    I hit the limit
                  </Button>
                </div>
              )}
            </>
          )}
          {busy && (
            <p className="text-xs text-ink-2">
              Busy with <span className="tabular">#{busy.id}</span> {busy.title}
            </p>
          )}
        </div>
      )}
      {!s.enabled && <p className="mt-2 pl-[19px] text-xs text-ink-3">Off. Turn it on to give it handoffs.</p>}
    </div>
  );
}

function Notes() {
  const { state, actions } = useStore();
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const shown = all ? state.notes : state.notes.slice(0, 5);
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
            if (!text.trim()) return;
            actions.addNote(text.trim());
            setText("");
            setAdding(false);
          }}
        >
          <label htmlFor="note-input" className="sr-only">
            New note
          </label>
          <textarea
            id="note-input"
            autoFocus
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Something every seat should know"
            className="w-full resize-y rounded-md border border-line bg-raised p-2.5 text-base placeholder:text-ink-3"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="primary" disabled={!text.trim()}>
              Save note
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <ul className="space-y-1">
        {shown.map((n) => (
          <li key={n.id} className="group anim-fade-up rounded-md px-2 py-2 hover:bg-surface">
            <div className="flex items-center gap-1.5 text-xs text-ink-3">
              {n.seat === "you" ? <span className="font-medium text-ink-2">You</span> : <span className="font-medium" style={{ color: seatMeta[n.seat].color }}>{seatMeta[n.seat].name}</span>}
              {n.taskId && <span className="tabular">· #{n.taskId}</span>}
              <span>· {n.at}</span>
              <button
                type="button"
                aria-label="Remove note"
                title="Remove note"
                onClick={() => actions.removeNote(n.id)}
                className="ml-auto grid size-6 place-items-center rounded text-ink-3 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100 hover:text-danger"
              >
                <Trash2 size={13} />
              </button>
            </div>
            <p className="mt-0.5 text-sm text-ink-2">{n.text}</p>
          </li>
        ))}
      </ul>
      {state.notes.length > 5 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="rounded px-2 text-sm text-ink-2 underline-offset-2 hover:underline">
          {all ? "Show fewer" : `Show all ${state.notes.length}`}
        </button>
      )}
    </section>
  );
}
