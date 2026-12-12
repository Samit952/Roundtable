// Turns one task (or a Chair plan) into nodes and edges for React Flow.
import type { CSSProperties } from "react";
// Layout is fixed and simple on purpose: left to right on desktop, top to
// bottom on a phone.

import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import { seatMeta } from "../../lib/meta";
import type { Plan, Seat, Task } from "../../types";

export type StepStatus = "done" | "active" | "needs" | "blocked" | "upcoming" | "failed" | "draft";
export type StepKind = "dep" | "chair" | "run" | "check" | "you" | "pr" | "merge" | "goal" | "plan-task";

type StepFields = {
  kind: StepKind;
  title: string;
  subtitle: string;
  status: StepStatus;
  color?: string;
  badge?: string;
  loop?: "source" | "target";
};

export type StepData = StepFields & { vertical: boolean; [key: string]: unknown };

export type StepNode = Node<StepData, "step">;

const GAP_X = 250;
const GAP_Y = 150;

function place(i: number, vertical: boolean, lane = 0) {
  return vertical ? { x: lane * 230, y: i * GAP_Y } : { x: i * GAP_X, y: lane * 130 };
}

export function buildTaskFlow(t: Task, all: Task[], seats: Seat[], vertical: boolean) {
  const seat = seats.find((s) => s.id === t.seat);
  const color = t.seat ? seatMeta[t.seat].color : "var(--ink-3)";
  const nodes: StepNode[] = [];
  const edges: Edge[] = [];
  const s = t.state;
  const lastCheck = t.checks.at(-1);
  const handoff = seat?.mode === "handoff";
  const handsOn = seat?.mode === "hands-on";

  let i = 0;
  const add = (id: string, data: StepFields) => {
    nodes.push({ id, type: "step", position: place(i++, vertical), data: { ...data, vertical }, draggable: false });
  };
  const link = (a: string, b: string, state: "done" | "active" | "idle", label?: string) => {
    edges.push({
      id: `${a}-${b}`,
      source: a,
      target: b,
      label,
      animated: state === "active",
      className: state === "done" ? "rt-edge-done" : state === "active" ? "rt-edge-active" : undefined,
      style: state === "active" ? ({ "--edge-color": color } as CSSProperties) : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: state === "idle" ? "var(--line-strong)" : "var(--ink-3)" },
      labelStyle: { fill: "var(--ink-2)", fontSize: 12 },
      labelBgStyle: { fill: "var(--bg)" },
    });
  };

  // Dependencies come first ("19 waits for 16").
  const deps = t.dependsOn.map((d) => all.find((x) => x.id === d)).filter(Boolean) as Task[];
  deps.forEach((d) => {
    add(`dep-${d.id}`, {
      kind: "dep",
      title: `Waits for #${d.id}`,
      subtitle: d.title,
      status: d.state === "done" ? "done" : "blocked",
      badge: d.state === "done" ? "Done" : stateWord(d.state),
      color: d.seat ? seatMeta[d.seat].color : undefined,
    });
  });

  const order = ["todo", "waiting_for_limit", "working", "checking", "needs_you", "review", "done"];
  const at = (x: string) => order.indexOf(s) >= order.indexOf(x);

  add("chair", {
    kind: "chair",
    title: "Chair",
    subtitle: t.chairWillFill ? "Will fill in the details and pick a seat" : t.whyThisSeat ? "Planned it and picked the seat" : "Made by you, seat picked by you",
    status: t.chairWillFill ? "upcoming" : "done",
    color: "var(--seat-chair)",
    badge: t.chairWillFill ? "Waiting" : "Done",
  });
  deps.forEach((d) => link(`dep-${d.id}`, "chair", d.state === "done" ? "done" : "idle", d.state === "done" ? undefined : "waits"));

  // The seat's run
  let runStatus: StepStatus = "upcoming";
  let runSub = "Not started";
  let runBadge = "To do";
  if (s === "waiting_for_limit") {
    runStatus = "blocked";
    runSub = seat?.outUntil ? `Out of usage, resets ${seat.outUntil}` : "Waiting for the limit to reset";
    runBadge = "Waiting for limit";
  } else if (s === "working") {
    runStatus = handoff || handsOn ? "needs" : "active";
    runSub = handoff ? "Waiting for you to paste the answer" : handsOn ? "Waiting for you in the Antigravity app" : `Round ${t.round} of ${t.maxRounds}, running`;
    runBadge = handoff ? "Handoff" : handsOn ? "Hands-on" : "Working";
  } else if (s === "failed") {
    runStatus = "failed";
    runSub = t.failReason ?? "Stopped with an error";
    runBadge = "Failed";
  } else if (at("checking")) {
    runStatus = "done";
    runSub = `${t.round} round${t.round === 1 ? "" : "s"} so far`;
    runBadge = "Done";
  } else if (t.queued) {
    runSub = "Queued. Starts when the seat is free";
    runBadge = "Queued";
  }
  add("run", {
    kind: "run",
    title: seat ? seat.name : "Seat not picked",
    subtitle: runSub,
    status: runStatus,
    color,
    badge: runBadge,
    loop: "target",
  });
  link("chair", "run", t.chairWillFill ? "idle" : s === "todo" || s === "waiting_for_limit" ? "idle" : "done");

  // The check
  let checkStatus: StepStatus = "upcoming";
  let checkSub = "Check command, then the Chair reviews";
  let checkBadge = "Later";
  if (s === "checking") {
    checkStatus = "active";
    checkSub = handoff ? "The Chair is reading the answer" : "Running npm run check";
    checkBadge = "Checking";
  } else if (s === "needs_you") {
    checkStatus = "done";
    checkSub = lastCheck?.chair ? `Round ${lastCheck.round}: ${lastCheck.chair.problems.length} open point${lastCheck.chair.problems.length === 1 ? "" : "s"}` : "Not a pass";
    checkBadge = `${t.round} of ${t.maxRounds} rounds`;
  } else if (at("review")) {
    checkStatus = "done";
    checkSub = lastCheck ? `Passed in round ${lastCheck.round}` : "Passed";
    checkBadge = "Passed";
  }
  add("check", { kind: "check", title: "Check", subtitle: checkSub, status: checkStatus, color: "var(--seat-chair)", badge: checkBadge, loop: "source" });
  link("run", "check", s === "checking" ? "active" : at("checking") && s !== "failed" ? "done" : s === "working" && !handoff && !handsOn ? "active" : "idle");

  // The loop back: failed checks send feedback to the same session.
  const failedRounds = t.checks.filter((c) => c.chair && !c.chair.pass).length;
  if (failedRounds > 0 || t.round > 1) {
    edges.push({
      id: "loop",
      source: "check",
      target: "run",
      sourceHandle: "loop-out",
      targetHandle: "loop-in",
      type: "smoothstep",
      pathOptions: { offset: 36, borderRadius: 14 },
      label: `feedback, ${failedRounds} round${failedRounds === 1 ? "" : "s"}`,
      className: "rt-edge-loop rt-edge-done",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
      labelStyle: { fill: "var(--ink-2)", fontSize: 12 },
      labelBgStyle: { fill: "var(--bg)" },
    } as Edge);
  }

  if (s === "needs_you") {
    add("you", { kind: "you", title: "You", subtitle: "Approve, or send feedback for another round", status: "needs", badge: "Needs you", color: "var(--attention)" });
    link("check", "you", "active");
  }

  const prPrev = s === "needs_you" ? "you" : "check";
  const noCode = handoff;
  add("pr", {
    kind: "pr",
    title: noCode ? "Result" : t.pr ? `Pull request #${t.pr.number}` : "Pull request",
    subtitle: noCode ? (at("review") ? "Saved as a note, no code changed" : "Saved as a note when it passes") : t.pr ? `${t.pr.files} files, +${t.pr.additions} −${t.pr.deletions}` : "Opened when the check passes",
    status: s === "review" ? "active" : s === "done" ? "done" : "upcoming",
    badge: s === "review" ? (noCode ? "Review" : "Open") : s === "done" ? "Done" : "Later",
    color: "var(--good)",
  });
  link(prPrev, "pr", s === "review" ? "done" : s === "done" ? "done" : "idle");

  add("merge", {
    kind: "merge",
    title: noCode ? "Done" : "Merged on GitHub",
    subtitle: s === "done" ? (t.mergedAt ? `By you, ${t.mergedAt}` : "Done") : noCode ? "You mark it done" : "You merge. Roundtable never does",
    status: s === "done" ? "done" : s === "review" ? "needs" : "upcoming",
    badge: s === "done" ? "Done" : s === "review" ? "Your move" : "Later",
    color: "var(--good)",
  });
  link("pr", "merge", s === "done" ? "done" : s === "review" ? "active" : "idle");

  return { nodes, edges };
}

export function buildPlanFlow(p: Plan, vertical: boolean) {
  const nodes: StepNode[] = [];
  const edges: Edge[] = [];
  nodes.push({
    id: "goal",
    type: "step",
    position: vertical ? { x: 0, y: 0 } : { x: 0, y: p.tasks.length > 1 ? 65 : 0 },
    draggable: false,
    data: {
      kind: "goal",
      title: "Goal",
      subtitle: p.goal,
      status: p.status === "planning" ? "active" : "done",
      badge: p.status === "planning" ? "Planning" : "From you",
      color: "var(--seat-chair)",
      vertical,
    },
  });
  p.tasks.forEach((pt, i) => {
    const depth = pt.depends_on.length ? 2 : 1;
    nodes.push({
      id: pt.key,
      type: "step",
      draggable: false,
      position: vertical ? { x: (depth - 1) * 40, y: (i + 1) * GAP_Y } : { x: depth * GAP_X + 30, y: i * 130 },
      data: {
        kind: "plan-task",
        title: pt.title,
        subtitle: pt.why_this_seat,
        status: p.status === "approved" ? "done" : "draft",
        badge: seatMeta[pt.seat].name,
        color: seatMeta[pt.seat].color,
        vertical,
      },
    });
    const from = pt.depends_on[0] ?? "goal";
    edges.push({
      id: `${from}-${pt.key}`,
      source: from,
      target: pt.key,
      label: pt.depends_on.length ? "waits for" : undefined,
      className: "rt-edge-loop",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
      labelStyle: { fill: "var(--ink-2)", fontSize: 12 },
      labelBgStyle: { fill: "var(--bg)" },
    });
  });
  return { nodes, edges };
}

function stateWord(s: Task["state"]) {
  return { working: "Working", checking: "Checking", needs_you: "Needs you", review: "Review", waiting_for_limit: "Waiting", todo: "To do", done: "Done", failed: "Failed" }[s];
}

export const handlePositions = (vertical: boolean) =>
  vertical
    ? { in: Position.Top, out: Position.Bottom, loop: Position.Right }
    : { in: Position.Left, out: Position.Right, loop: Position.Bottom };
