// The 30-second first-run tour (Step 14): five short stops that light up one part
// of the screen each. It shows once per browser on the first table you open, and
// "Take the tour" in the shortcuts dialog shows it again.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "../lib/meta.ts";
import { useReducedMotion } from "../lib/hooks.ts";
import { Button } from "./ui.tsx";

const SEEN_KEY = "rt-tour-seen";

export type TourStop = { target: string; title: string; body: string };

export const TOUR: TourStop[] = [
  {
    target: "chat",
    title: "Ask the Chair",
    body: "Type a goal here, like \"add a dark mode\". The Chair, a manager AI, splits it into tasks and picks a seat for each. Nothing starts until you approve its plan.",
  },
  {
    target: "workflow",
    title: "Watch the work",
    body: "Each task is a box, with arrows for what waits on what. Click one to follow its live log, its checks and the files it changed.",
  },
  {
    target: "tasks",
    title: "Your tasks",
    body: "Every task by state. Needs you and Review are where you come in: look over the changes, then merge the pull request on GitHub.",
  },
  {
    target: "seats",
    title: "Seats and usage",
    body: "Each AI has a seat and a role. The bars show how much of each plan's usage is used up, and the notes are what the seats tell each other.",
  },
  {
    target: "settings",
    title: "Settings",
    body: "Who checks the work, phone notifications, usage limits, and keeping the computer awake. Press ? any time for the shortcuts and this tour.",
  },
];

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Private windows may refuse; the tour just shows again next time.
  }
}

type Box = { top: number; left: number; width: number; height: number };

/** Where a stop's target is on screen, or null when it's hidden (a narrow screen shows one column at a time). */
function boxOf(target: string): Box | null {
  const el = document.querySelector(`[data-tour="${target}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

const CARD_W = 320;
const PAD = 6;

export function Tour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const stop = TOUR[i] ?? TOUR[0]!;
  const last = i === TOUR.length - 1;

  const close = useCallback(() => {
    markSeen();
    setI(0);
    onClose();
  }, [onClose]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => setBox(boxOf(stop.target));
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, stop.target]);

  useEffect(() => {
    if (open) cardRef.current?.focus();
  }, [open, i]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (["Escape", "ArrowRight", "ArrowLeft"].includes(e.key)) e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (last) close();
        else setI((n) => n + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setI((n) => Math.max(0, n - 1));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, last, close]);

  if (!open) return null;

  // The card sits under the target, or above it when there's no room, or in the middle when the target is hidden.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(CARD_W, vw - 24);
  let cardStyle: CSSProperties;
  if (box) {
    const left = Math.min(Math.max(12, box.left + box.width / 2 - w / 2), vw - w - 12);
    const below = box.top + box.height + 12;
    const roomBelow = vh - below > 220;
    cardStyle = roomBelow ? { top: below, left, width: w } : { bottom: Math.max(12, vh - box.top + 12), left, width: w };
    // A tall target (a whole column) leaves no room above or below: sit inside it, at the bottom.
    if (!roomBelow && box.top < 220) cardStyle = { bottom: Math.max(12, vh - (box.top + box.height) + 16), left, width: w };
  } else {
    // Not `transform`: the fade-in moves the card with that one.
    cardStyle = { top: "50%", left: "50%", width: w, translate: "-50% -50%" };
  }

  return (
    <div className="fixed inset-0 z-[80]" role="presentation">
      {box ? (
        <div
          aria-hidden="true"
          className={cx("pointer-events-none fixed rounded-lg ring-2 ring-[var(--ring)]", !reduced && "transition-all duration-300")}
          style={{
            top: box.top - PAD,
            left: box.left - PAD,
            width: box.width + PAD * 2,
            height: box.height + PAD * 2,
            boxShadow: "0 0 0 9999px var(--scrim)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-[var(--scrim)]" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        className={cx("fixed rounded-lg border border-line bg-surface p-4 shadow-[var(--shadow)] outline-none", !reduced && "anim-fade-up")}
        style={cardStyle}
        key={i}
      >
        <p className="tabular text-xs text-ink-3">
          {i + 1} of {TOUR.length}
        </p>
        <h2 id="tour-title" className="mt-1 text-base font-semibold">
          {stop.title}
        </h2>
        <p id="tour-body" className="mt-1.5 text-sm text-ink-2">
          {stop.body}
        </p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={close}>
            {last ? "Close" : "Skip the tour"}
          </Button>
          <div className="flex gap-1.5">
            {i > 0 && (
              <Button id="tour-back" size="sm" onClick={() => setI(i - 1)}>
                Back
              </Button>
            )}
            <Button id="tour-next" variant="primary" size="sm" onClick={() => (last ? close() : setI(i + 1))}>
              {last ? "Start working" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
