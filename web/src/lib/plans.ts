// The Chair's plans that are still open: which ones the overview shows, and how the graph draws them.
import type { Plan, PlanInfo } from "../../../shared/types.ts";

/**
 * Every plan being made or waiting for you, the oldest first: a new one goes below, so
 * nothing you are about to press moves or changes its plan.
 */
export function openPlans(plans: PlanInfo[] | undefined): PlanInfo[] {
  return (plans ?? []).filter((p) => p.status === "planning" || (p.status === "ready" && p.draft !== null)).sort((a, b) => a.id - b.id);
}

/** What stands above them when there is more than one. */
export function openPlansText(open: PlanInfo[]): string | null {
  if (open.length < 2) return null;
  const waiting = open.filter((p) => p.status === "ready").length;
  const making = open.length - waiting;
  if (waiting === 0) return `${making} plans are being made. The newest is last.`;
  const parts = [
    waiting === 1 ? "1 plan waits for you" : `${waiting} plans wait for you`,
    making > 0 ? (making === 1 ? "1 is still being made" : `${making} are still being made`) : "",
  ];
  return `${parts.filter(Boolean).join(", ")}. The newest is last.`;
}

/** The waiting plans as one for the graph. Every plan has a "t1", so each key gets its plan's number in front. */
export function graphPreview(plans: { id: number; draft: Plan }[]): Plan | null {
  if (plans.length === 0) return null;
  const own = (id: number, key: string) => `${id}/${key}`;
  return {
    summary: "",
    tasks: plans.flatMap((p) => p.draft.tasks.map((t) => ({ ...t, key: own(p.id, t.key), depends_on: t.depends_on.map((d) => own(p.id, d)) }))),
  };
}

/** The newest time the Chair was asked to fill in this one-line task. */
export function newestFill(plans: PlanInfo[] | undefined, taskId: number): PlanInfo | undefined {
  const named = new RegExp(`#${taskId}\\b`);
  return (plans ?? [])
    .filter((p) => p.kind === "fill" && (named.test(p.goal) || p.draft?.tasks.some((t) => t.id === taskId)))
    .sort((a, b) => b.id - a.id)[0];
}

/** The plan a box from graphPreview belongs to. */
export function previewPlanId(key: string): number {
  return Number.parseInt(key, 10);
}
