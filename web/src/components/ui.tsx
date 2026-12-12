// Buttons, badges, meters and the dialog in the prototype's look (prototype/src/components/ui.tsx).
import { forwardRef, useEffect, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";
import type { SeatId, TaskState } from "../../../shared/types.ts";
import { cx, seatColor, seatName, stateMeta, toneText } from "../lib/meta.ts";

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

export function SeatBadge({ seat, className }: { seat: SeatId | null; className?: string }) {
  if (!seat)
    return (
      <span className={cx("inline-flex items-center gap-1.5 text-xs text-ink-3", className)}>
        <SeatDot seat={null} />
        Chair picks
      </span>
    );
  const color = seatColor(seat);
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", className)} style={{ color, background: `color-mix(in oklab, ${color} 13%, transparent)` }}>
      <SeatDot seat={seat} size={6} />
      {seatName(seat)}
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

/** A usage bar. With no reading (null) it draws an empty track and says so: never a made-up number. */
export function Meter({ pct, label, sub, alertAt = 75, stopAt = 90, emptyText = "No reading yet" }: { pct: number | null; label: string; sub?: string | undefined; alertAt?: number; stopAt?: number; emptyText?: string }) {
  const known = pct !== null;
  const value = pct ?? 0;
  const tone = value >= stopAt ? "var(--danger)" : value >= alertAt ? "var(--attention)" : "var(--ink-2)";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-2">{label}</span>
        <span className={cx("tabular", known ? "font-medium" : "text-ink-3")} style={known ? { color: value >= alertAt ? tone : "var(--ink)" } : undefined}>
          {known ? `${Math.round(value)}%` : emptyText}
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
        {known && <span aria-hidden="true" className="absolute top-0 h-full w-px bg-line-strong" style={{ left: `${alertAt}%` }} />}
      </div>
      {sub && <div className="mt-1 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

/** Thin wrapper on the native <dialog>: focus trap and Esc for free. */
export function Dialog({ open, onClose, title, children, width = 560 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const id = `dlg-${title.replace(/\W+/g, "-")}`;
  return (
    <dialog
      ref={ref}
      className="rt-dialog m-auto"
      aria-labelledby={id}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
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

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid min-w-5 place-items-center rounded border border-line bg-raised px-1 font-mono text-xs text-ink-2">{children}</kbd>;
}

export function InlineError({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} className="text-sm text-danger" role="alert">
      {children}
    </p>
  );
}
