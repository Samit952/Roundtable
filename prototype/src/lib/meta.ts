import {
  CheckCircle2,
  CircleDashed,
  CircleDot,
  Hand,
  Hourglass,
  GitPullRequestArrow,
  ScanSearch,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { SeatId, SeatMode, TaskState } from "../types";

export const seatMeta: Record<SeatId, { name: string; short: string; color: string; mention: string }> = {
  claude: { name: "Claude Code", short: "Claude", color: "var(--seat-claude)", mention: "@claude" },
  agy: { name: "Antigravity CLI", short: "agy", color: "var(--seat-agy)", mention: "@agy" },
  "agy-app": { name: "Antigravity app", short: "agy app", color: "var(--seat-agy-app)", mention: "@agy-app" },
  "gemini-app": { name: "Gemini app", short: "Gemini", color: "var(--seat-gemini-app)", mention: "@gemini" },
  chatgpt: { name: "ChatGPT", short: "ChatGPT", color: "var(--seat-chatgpt)", mention: "@chatgpt" },
};

export const modeLabel: Record<SeatMode, string> = {
  automatic: "Automatic",
  "hands-on": "Hands-on",
  handoff: "Handoff",
};

/** Order and labels from PLAN.md A6 (left column groups). */
export const stateOrder: TaskState[] = [
  "needs_you",
  "working",
  "checking",
  "review",
  "waiting_for_limit",
  "todo",
  "failed",
  "done",
];

export const stateMeta: Record<
  TaskState,
  { label: string; icon: LucideIcon; tone: "neutral" | "attention" | "danger" | "good" | "live" }
> = {
  working: { label: "Working", icon: CircleDot, tone: "live" },
  checking: { label: "Checking", icon: ScanSearch, tone: "live" },
  needs_you: { label: "Needs you", icon: Hand, tone: "attention" },
  review: { label: "Review", icon: GitPullRequestArrow, tone: "good" },
  waiting_for_limit: { label: "Waiting for limit", icon: Hourglass, tone: "neutral" },
  todo: { label: "To do", icon: CircleDashed, tone: "neutral" },
  done: { label: "Done", icon: CheckCircle2, tone: "neutral" },
  failed: { label: "Failed", icon: XCircle, tone: "danger" },
};

export const toneText: Record<string, string> = {
  neutral: "text-ink-3",
  live: "text-ink-2",
  attention: "text-attention",
  danger: "text-danger",
  good: "text-good",
};

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export function clockNow() {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}
