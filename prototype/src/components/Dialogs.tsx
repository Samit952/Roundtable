import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { useStore } from "../state/store";
import { cx, seatMeta } from "../lib/meta";
import type { SeatId } from "../types";
import { Button, Dialog, Kbd } from "./ui";

/* "+ New task": one big box, details under "More options" (PLAN.md A6). */
export function NewTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions } = useStore();
  const [text, setText] = useState("");
  const [more, setMore] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [seat, setSeat] = useState<SeatId | "">("");
  const [done, setDone] = useState("");

  const reset = () => {
    setText("");
    setTitle("");
    setDetails("");
    setSeat("");
    setDone("");
    setMore(false);
  };
  const submit = () => {
    if (!text.trim() && !title.trim()) return;
    actions.createTask({
      text: text.trim() || title.trim(),
      title: title || undefined,
      details: details || undefined,
      seat: seat || null,
      acceptance: done
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean),
    });
    reset();
    onClose();
  };

  const field = "w-full rounded-md border border-line bg-raised px-3 text-base text-ink placeholder:text-ink-3";

  return (
    <Dialog open={open} onClose={onClose} title="New task" width={600}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="nt-text" className="sr-only">
          What do you want done?
        </label>
        <textarea
          id="nt-text"
          autoFocus
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="What do you want done?"
          className={cx(field, "resize-none py-3 text-lg")}
        />
        <p className="mt-1.5 text-xs text-ink-3">
          <Kbd>Enter</Kbd> adds it, <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> makes a new line. Left as one line, the Chair fills in the rest.
        </p>

        <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="mt-4 inline-flex items-center gap-1 rounded text-sm font-medium text-ink-2 hover:text-ink">
          <ChevronRight size={15} className={cx("transition-transform", more && "rotate-90")} aria-hidden />
          More options
        </button>
        {more && (
          <div className="anim-fade-up mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block text-ink-2">Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="First 8 words if empty" className={cx(field, "h-10")} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-ink-2">Seat</span>
              <select value={seat} onChange={(e) => setSeat(e.target.value as SeatId | "")} className={cx(field, "h-10")}>
                <option value="">Let the Chair pick</option>
                {state.seats
                  .filter((s) => s.enabled)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {seatMeta[s.id].name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="text-sm sm:col-span-2">
              <span className="mb-1 block text-ink-2">Details</span>
              <textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} className={cx(field, "resize-y py-2")} />
            </label>
            <label className="text-sm sm:col-span-2">
              <span className="mb-1 block text-ink-2">Done when (one per line)</span>
              <textarea rows={2} value={done} onChange={(e) => setDone(e.target.value)} placeholder="npm run check passes" className={cx(field, "resize-y py-2")} />
            </label>
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!text.trim() && !title.trim()}>
            Add
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows: [string[], string][] = [
    [["N"], "New task"],
    [["/"], "Ask the Chair"],
    [["↑", "↓"], "Move through tasks"],
    [["Esc"], "Close a panel or dialog"],
    [["?"], "This list"],
  ];
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" width={420}>
      <ul className="divide-y divide-line">
        {rows.map(([keys, what]) => (
          <li key={what} className="flex items-center justify-between py-2.5 text-sm">
            <span className="text-ink-2">{what}</span>
            <span className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/* A small slice of Settings (PLAN.md A6): enough to show the check loop and limit rules. */
export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions } = useStore();
  const s = state.settings;
  const seg = (active: boolean) =>
    cx("h-9 flex-1 rounded px-3 text-sm font-medium transition-colors", active ? "bg-raised text-ink shadow-[var(--shadow)]" : "text-ink-3 hover:text-ink-2");
  return (
    <Dialog open={open} onClose={onClose} title="Table settings" width={520}>
      <div className="space-y-5 text-sm">
        <Row label="Checked by" hint="Who reviews each round">
          <div className="flex rounded-md bg-sunken p-1" role="radiogroup" aria-label="Checked by">
            {(["chair", "me"] as const).map((v) => (
              <button key={v} role="radio" aria-checked={s.checker === v} className={seg(s.checker === v)} onClick={() => actions.setSettings({ checker: v })}>
                {v === "chair" ? "The Chair" : "Me"}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Rounds before it asks you" hint="Then the task moves to Needs you">
          <div className="flex rounded-md bg-sunken p-1" role="radiogroup" aria-label="Rounds">
            {[2, 3, 5].map((v) => (
              <button key={v} role="radio" aria-checked={s.maxRounds === v} className={seg(s.maxRounds === v)} onClick={() => actions.setSettings({ maxRounds: v })}>
                {v}
              </button>
            ))}
          </div>
        </Row>
        <Row label="When a seat runs out" hint="You can still choose per task">
          <div className="flex rounded-md bg-sunken p-1" role="radiogroup" aria-label="Limit rule">
            {(
              [
                ["ask", "Ask me"],
                ["move", "Move it"],
                ["wait", "Wait"],
              ] as const
            ).map(([v, l]) => (
              <button key={v} role="radio" aria-checked={s.limitRule === v} className={seg(s.limitRule === v)} onClick={() => actions.setSettings({ limitRule: v })}>
                {l}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Usage alerts" hint={`Stop assigning at ${s.stopAt}%`}>
          <p className="tabular text-ink-2">{s.alertLevels.join("% and ")}%</p>
        </Row>
        <p className="text-xs text-ink-3">Prototype: these settings change the screen only. Notifications, seats and permissions live here in the real app.</p>
      </div>
    </Dialog>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
      <div>
        <p className="font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-3">{hint}</p>
      </div>
      <div className="sm:min-w-56">{children}</div>
    </div>
  );
}

export function Toasts() {
  const { state } = useStore();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-3 lg:bottom-6">
      {state.toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            "anim-fade-up pointer-events-auto max-w-md rounded-md border px-3.5 py-2.5 text-sm shadow-[var(--shadow)]",
            t.tone === "good" ? "border-[color-mix(in_oklab,var(--good)_40%,var(--line))] bg-raised text-ink" : t.tone === "attention" ? "border-[color-mix(in_oklab,var(--attention)_45%,var(--line))] bg-raised text-ink" : "border-line bg-raised text-ink",
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
