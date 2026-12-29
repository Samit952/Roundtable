// Buttons, badges, meters and the dialog.
import { forwardRef, useEffect, useId, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";
import { seatLabel, shownPct, type SeatId, type TaskState } from "../../../shared/types.ts";
import { cx, seatColor, seatTextColor, stateMeta, tooLong, toneText } from "../lib/meta.ts";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "attention";
type Size = "sm" | "md";

const variants: Record<Variant, string> = {
  primary: "bg-invert text-invert-ink hover:opacity-90",
  secondary: "bg-raised text-ink border border-line hover:border-line-strong hover:bg-sunken/40",
  ghost: "text-ink-2 hover:text-ink hover:bg-raised",
  danger: "text-danger border border-line hover:bg-danger-soft",
  attention: "bg-attention text-attention-ink hover:opacity-90",
};

export function buttonClass(variant: Variant = "secondary", size: Size = "md", className?: string): string {
  return cx(
    "inline-flex select-none items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,opacity,color] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-45 aria-busy:cursor-progress",
    size === "sm" ? "h-8 px-2.5 text-sm" : "h-10 px-3.5 text-sm",
    variants[variant],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: ReactNode }>(function Button(
  { variant = "secondary", size = "md", icon, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </button>
  );
});

/** A link that looks like a button (opens GitHub, a chat app). */
export function LinkButton({ variant = "secondary", size = "md", className, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant; size?: Size }) {
  return (
    <a className={buttonClass(variant, size, cx("no-underline", className))} {...rest}>
      {children}
    </a>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx("inline-grid size-9 place-items-center rounded-md text-ink-2 transition-colors hover:bg-raised hover:text-ink", className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export function SeatDot({ seat, size = 8 }: { seat: SeatId | null; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: seat ? seatColor(seat) : "transparent", boxShadow: seat ? undefined : "inset 0 0 0 1.5px var(--ink-3)" }}
    />
  );
}

/** `chairPicks`: the Chair will pick the seat (a one-line task). Without it, Start asks you. */
export function SeatBadge({ seat, chairPicks = false, className }: { seat: SeatId | null; chairPicks?: boolean; className?: string }) {
  if (!seat)
    return (
      <span className={cx("inline-flex items-center gap-1.5 text-xs text-ink-3", className)}>
        <SeatDot seat={null} />
        {chairPicks ? "Chair picks" : "No seat yet"}
      </span>
    );
  const color = seatColor(seat);
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", className)} style={{ color: seatTextColor(seat), background: `color-mix(in oklab, ${color} 13%, transparent)` }}>
      <SeatDot seat={seat} size={6} />
      {seatLabel(seat)}
    </span>
  );
}

export function StateBadge({ state, className }: { state: TaskState; className?: string }) {
  const m = stateMeta[state];
  const Icon = m.icon;
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap", toneText[m.tone], className)}>
      <Icon size={13} strokeWidth={2.2} className={state === "working" ? "anim-pulse" : undefined} aria-hidden="true" />
      {m.label}
    </span>
  );
}

/** A usage bar. With no reading (null) it draws an empty track and says so: never a made-up number. `alertAt` null: no alert level, so no mark and no amber. */
export function Meter({ pct, label, sub, alertAt = 75, stopAt = 90, emptyText = "No reading yet" }: { pct: number | null; label: string; sub?: string | undefined; alertAt?: number | null; stopAt?: number; emptyText?: string }) {
  const known = pct !== null;
  const value = pct ?? 0;
  const tone = value >= stopAt ? "var(--danger)" : alertAt !== null && value >= alertAt ? "var(--attention)" : "var(--ink-2)";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-2">{label}</span>
        <span className={cx("tabular", known ? "font-medium" : "text-ink-3")} style={known ? { color: tone === "var(--ink-2)" ? "var(--ink)" : tone } : undefined}>
          {known ? `${shownPct(value)}%` : emptyText}
        </span>
      </div>
      <div
        className={cx("relative mt-1.5 h-1.5 overflow-hidden rounded-full", known ? "bg-sunken" : "border border-dashed border-line-strong")}
        role="meter"
        aria-label={`${label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(known ? { "aria-valuenow": value } : { "aria-valuetext": emptyText })}
      >
        {known && <div className="h-full origin-left rounded-full transition-transform duration-700 ease-out" style={{ transform: `scaleX(${Math.min(value, 100) / 100})`, background: tone }} />}
        {known && alertAt !== null && <span aria-hidden="true" className="absolute top-0 h-full w-px bg-line-strong" style={{ left: `${alertAt}%` }} />}
      </div>
      {sub && <div className="mt-1 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

type Press = { target: unknown; currentTarget: unknown };

/**
 * Tells a click beside a dialog from one that only ended there. The browser reports
 * a press that began or ended inside (selecting text and letting go outside) as a
 * click on the backdrop too, so both ends of the press have to be on it.
 */
export function backdropPress() {
  let down = false;
  let up = false;
  return {
    down: (e: Press) => {
      down = e.target === e.currentTarget;
      up = false;
    },
    up: (e: Press) => {
      up = e.target === e.currentTarget;
    },
    /** Was this click a whole press on the backdrop? */
    click: (e: Press) => e.target === e.currentTarget && down && up,
  };
}

/** Thin wrapper on the native <dialog>: focus trap and Esc for free. Focus goes to the element marked `data-autofocus`, if any. */
export function Dialog({ open, onClose, title, children, width = 560 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [backdrop] = useState(backdropPress);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal(); // it focuses the first button by itself
      d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  const id = `dlg-${title.replace(/\W+/g, "-")}`;
  return (
    <dialog
      ref={ref}
      className="rt-dialog m-auto"
      aria-labelledby={id}
      onClose={() => {
        // Closed from code: whoever did that knows already.
        if (open) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={backdrop.down}
      onPointerUp={backdrop.up}
      onClick={(e) => {
        if (backdrop.click(e)) onClose();
      }}
    >
      {open && (
        <div className="scroll-quiet max-h-[calc(100dvh-48px)] w-[calc(100vw-24px)] overflow-y-auto rounded-lg border border-line bg-surface p-5 shadow-[var(--shadow)]" style={{ maxWidth: width }}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id={id} className="text-lg font-semibold tracking-[-0.01em]">
              {title}
            </h2>
            <IconButton label="Close" onClick={onClose} className="-mt-1.5 -mr-2">
              <X size={18} />
            </IconButton>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** One choice out of a few, side by side. Real radio buttons, so the arrow keys pick too. `seg` styles a choice. */
export function Segmented({
  label,
  value,
  options,
  seg,
  className,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  seg: (active: boolean) => string;
  className?: string;
  onChange: (v: string) => void;
}) {
  const name = useId();
  return (
    <div className={cx("flex rounded-md bg-sunken p-1", className)} role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <label key={v} className={cx(seg(value === v), "relative flex cursor-pointer items-center justify-center text-center has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring")}>
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} className="visually-hidden" />
          {l}
        </label>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid min-w-5 place-items-center rounded border border-line bg-raised px-1 font-mono text-xs text-ink-2">{children}</kbd>;
}

export function InlineError({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} className="text-sm whitespace-pre-line text-danger [overflow-wrap:anywhere]" role="alert">
      {children}
    </p>
  );
}

/** Why a text can't be sent yet: nothing is ever cut off without a word. Shows nothing while it fits. */
export function TooLong({ text, max, id }: { text: string; max: number; id?: string }) {
  const why = tooLong(text, max);
  return why ? (
    <p id={id} className="mt-1 text-xs text-danger" role="alert">
      {why}
    </p>
  ) : null;
}

/** Under a box whose text isn't saved yet. It stays there when the settings close. */
export function Unsaved({ onUndo }: { onUndo: () => void }) {
  return (
    <p className="mt-1 text-xs text-ink-3">
      Not saved yet.{" "}
      <button type="button" className="rounded underline underline-offset-2 hover:text-ink" onClick={onUndo}>
        Undo
      </button>
    </p>
  );
}
