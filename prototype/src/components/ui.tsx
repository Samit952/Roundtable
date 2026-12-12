import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";
import { cx, seatMeta, stateMeta, toneText } from "../lib/meta";
import type { SeatId, TaskState } from "../types";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "attention";
type Size = "sm" | "md";

const variants: Record<Variant, string> = {
  primary: "bg-invert text-invert-ink hover:opacity-90",
  secondary: "bg-raised text-ink border border-line hover:border-line-strong hover:bg-sunken/40",
  ghost: "text-ink-2 hover:text-ink hover:bg-raised",
  danger: "text-danger border border-line hover:bg-danger-soft",
  attention: "bg-attention text-[#1a1408] hover:opacity-90",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: ReactNode }
>(function Button({ variant = "secondary", size = "md", icon, className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cx(
        "inline-flex select-none items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,opacity,color] duration-150 disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "h-8 px-2.5 text-sm" : "h-10 px-3.5 text-sm",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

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
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: seat ? seatMeta[seat].color : "transparent", boxShadow: seat ? undefined : "inset 0 0 0 1.5px var(--ink-3)" }}
    />
  );
}

export function SeatBadge({ seat, className }: { seat: SeatId | null; className?: string }) {
  if (!seat)
    return <span className={cx("inline-flex items-center gap-1.5 text-xs text-ink-3", className)}><SeatDot seat={null} />Chair picks</span>;
  const m = seatMeta[seat];
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium", className)}
      style={{ color: m.color, background: `color-mix(in oklab, ${m.color} 13%, transparent)` }}
    >
      <SeatDot seat={seat} size={6} />
      {m.name}
    </span>
  );
}

export function StateBadge({ state, className }: { state: TaskState; className?: string }) {
  const m = stateMeta[state];
  const Icon = m.icon;
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs font-medium", toneText[m.tone], className)}>
      <Icon size={13} strokeWidth={2.2} className={state === "working" ? "anim-pulse" : undefined} aria-hidden />
      {m.label}
    </span>
  );
}

export function Meter({ pct, label, sub, alertAt = 75, stopAt = 90 }: { pct: number; label: string; sub?: string; alertAt?: number; stopAt?: number }) {
  const tone = pct >= 100 ? "var(--danger)" : pct >= stopAt ? "var(--danger)" : pct >= alertAt ? "var(--attention)" : "var(--ink-2)";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-2">{label}</span>
        <span className="tabular font-medium" style={{ color: pct >= alertAt ? tone : "var(--ink)" }}>
          {pct}%
        </span>
      </div>
      <div
        className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken"
        role="meter"
        aria-label={`${label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${Math.min(pct, 100)}%`, background: tone }} />
        {/* alert threshold tick */}
        <span aria-hidden className="absolute top-0 h-full w-px bg-line-strong" style={{ left: `${alertAt}%` }} />
      </div>
      {sub && <div className="mt-1 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

/** Thin wrapper on the native <dialog>: focus trap and Esc for free. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 560,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
  labelledBy?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const id = labelledBy ?? `dlg-${title.replace(/\W+/g, "-")}`;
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
        <div className="w-[calc(100vw-24px)] rounded-lg border border-line bg-surface p-5 shadow-[var(--shadow)]" style={{ maxWidth: width }}>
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

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-1">
      <h2 className="text-sm font-semibold text-ink-2">{children}</h2>
      {right}
    </div>
  );
}

/** GitHub's mark (lucide dropped brand icons). */
export function GithubMark({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className={className} fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
