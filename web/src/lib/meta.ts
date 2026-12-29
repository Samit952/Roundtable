// Seat colours and task-state icons for the table screen.
import { CheckCircle2, CircleDashed, CircleDot, GitPullRequestArrow, Hand, Hourglass, ScanSearch, XCircle, type LucideIcon } from "lucide-react";
import { STATE_LABELS, type AnySeatId, type SeatId, type TaskState } from "../../../shared/types.ts";

export const seatColor = (seat: AnySeatId | null): string => (seat ? `var(--seat-${seat})` : "var(--ink-3)");
/** For its name in small text: strong enough to read, also on a tint of its colour. */
export const seatTextColor = (seat: AnySeatId): string => `var(--seat-${seat}-text)`;

export const seatMention: Record<SeatId, string> = {
  claude: "@claude",
  agy: "@agy",
  codex: "@codex",
};

/** The left column's group order (A6): what needs you first. */
export const stateOrder: TaskState[] = ["needs_you", "working", "checking", "review", "failed", "waiting_for_limit", "todo", "done"];

export type Tone = "neutral" | "attention" | "danger" | "good" | "live";

export const stateMeta: Record<TaskState, { label: string; icon: LucideIcon; tone: Tone }> = {
  working: { label: STATE_LABELS.working, icon: CircleDot, tone: "live" },
  checking: { label: STATE_LABELS.checking, icon: ScanSearch, tone: "live" },
  needs_you: { label: STATE_LABELS.needs_you, icon: Hand, tone: "attention" },
  review: { label: STATE_LABELS.review, icon: GitPullRequestArrow, tone: "good" },
  waiting_for_limit: { label: STATE_LABELS.waiting_for_limit, icon: Hourglass, tone: "neutral" },
  todo: { label: STATE_LABELS.todo, icon: CircleDashed, tone: "neutral" },
  done: { label: STATE_LABELS.done, icon: CheckCircle2, tone: "neutral" },
  failed: { label: STATE_LABELS.failed, icon: XCircle, tone: "danger" },
};

export const toneText: Record<Tone, string> = {
  neutral: "text-ink-3",
  live: "text-ink-2",
  attention: "text-attention",
  danger: "text-danger",
  good: "text-good",
};

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** "#48" from a GitHub pull request URL, or null. */
export function prNumber(url: string | null): number | null {
  const m = url ? /\/pull\/(\d+)/.exec(url) : null;
  return m?.[1] ? Number(m[1]) : null;
}

/** "22:41:02" from an ISO time. */
export function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** "4 min ago" style, for notes and checks. */
export function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  const min = Math.round(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

/** "3 characters too many. 200 is the most.", or null while the text fits. */
export function tooLong(text: string, max: number): string | null {
  const over = text.length - max;
  return over > 0 ? `${over.toLocaleString("en")} ${over === 1 ? "character" : "characters"} too many. ${max.toLocaleString("en")} is the most.` : null;
}
