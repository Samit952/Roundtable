// Turns one task (or a Chair plan) into nodes and edges for React Flow
// from the real task, its checks and its last run.
// Where the steps go is in steps.ts.
import type { CSSProperties } from "react";
import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import { SEAT_INFO, STATE_LABELS, type CheckInfo, type PlanTask, type RunInfo, type TaskInfo, type TaskState } from "../../../../shared/types.ts";
import { roundText, stoppedText } from "../../lib/calls.ts";
import { PR_WORDS, approvedBy, mergesItself, onBranch, prIsOpen, prLine } from "../../lib/finished.ts";
import { prNumber, seatColor } from "../../lib/meta.ts";
import { placeSteps, type Sides } from "./steps.ts";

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
  /** For a "Waits for #n" step: the task to open. */
  taskId?: number;
};

export type StepData = StepFields & { sides: Sides; [key: string]: unknown };
export type StepNode = Node<StepData, "step">;

const GAP_X = 250;
const GAP_Y = 150;

const sidesOf = (vertical: boolean): Sides =>
  vertical ? { in: Position.Top, out: Position.Bottom, loop: Position.Right } : { in: Position.Left, out: Position.Right, loop: Position.Bottom };

const labelStyle = { fill: "var(--ink-2)", fontSize: 12 };
const labelBgStyle = { fill: "var(--bg)" };

export type TaskFlowInput = {
  task: TaskInfo;
  all: TaskInfo[];
  maxRounds: number;
  /** The task's checks, newest first. */
  checks: CheckInfo[];
  lastRun: RunInfo | undefined;
  checkCommand: string | null;
  /** You check this task yourself, not the Chair. */
  mine: boolean;
  /** The table's auto-merge is on. */
  autoMerge: boolean;
  /** The project is on GitHub, so work ends in a pull request. */
  github: boolean;
  vertical: boolean;
  /** How many boxes fit side by side (columnsFor). Left out: all of them. */
  columns?: number | undefined;
  /** Why it stays queued, when its AI can't start it (heldBack). */
  held?: { short: string } | null;
};

export function buildTaskFlow({ task: t, all, maxRounds, checks, lastRun, checkCommand, mine, autoMerge, github, vertical, columns, held }: TaskFlowInput) {
  const color = seatColor(t.seat);
  const nodes: StepNode[] = [];
  const edges: Edge[] = [];
  const s = t.state;
  const lastCheck = checks.find((c) => c.source === "check");
  const pr = prNumber(t.prUrl);
  const round = roundText(Math.max(1, t.round), maxRounds)?.replace(/^r/, "R") ?? "";
  // A finished run in a failed task: it was the check that you stopped.
  const checkStopped = s === "failed" && lastRun?.status === "finished";

  // What it waits for comes first ("19 waits for 16").
  const deps = t.dependsOn.map((d) => all.find((x) => x.id === d)).filter((d): d is TaskInfo => d !== undefined);
  const count = s === "needs_you" ? 6 : 5;
  const spots = placeSteps(deps.length, count, columns ?? count + 1, vertical, 1, 2);
  const free = [...spots.waits, ...spots.steps];
  const add = (id: string, data: StepFields) => {
    const { x, y, ...sides } = free[nodes.length]!;
    nodes.push({ id, type: "step", position: { x, y }, data: { ...data, sides }, draggable: false });
  };
  const link = (a: string, b: string, state: "done" | "active" | "idle", label?: string) => {
    edges.push({
      id: `${a}-${b}`,
      source: a,
      target: b,
      ...(label ? { label } : {}),
      animated: state === "active",
      ...(state === "done" ? { className: "rt-edge-done" } : state === "active" ? { className: "rt-edge-active", style: { "--edge-color": color } as CSSProperties } : {}),
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: state === "idle" ? "var(--line-strong)" : "var(--ink-3)" },
      labelStyle,
      labelBgStyle,
    });
  };

  deps.forEach((d) => {
    add(`dep-${d.id}`, {
      kind: "dep",
      title: `Waits for #${d.id}`,
      subtitle: d.title,
      status: d.state === "done" ? "done" : "blocked",
      badge: STATE_LABELS[d.state],
      color: seatColor(d.seat),
      taskId: d.id,
    });
  });

  const order: TaskState[] = ["todo", "waiting_for_limit", "working", "checking", "needs_you", "review", "done"];
  const at = (x: TaskState) => order.indexOf(s) >= order.indexOf(x);

  add("chair", {
    kind: "chair",
    title: "Chair",
    subtitle: t.chairFills ? "Will fill in the details and pick a seat" : t.planId !== null ? (t.whyThisSeat ? "Planned it and picked the seat" : "Planned it") : `${t.fromIssue ? "Made from a GitHub issue" : "Made by you"}${t.seat === null ? ", no seat picked yet" : t.fromIssue || t.whyThisSeat ? "" : ", seat picked by you"}`,
    status: t.chairFills ? "upcoming" : "done",
    color: "var(--seat-chair)",
    badge: t.chairFills ? "Waiting" : "Done",
  });
  deps.forEach((d) => link(`dep-${d.id}`, "chair", d.state === "done" ? "done" : "idle", d.state === "done" ? undefined : "waits"));

  // The seat's run
  let runStatus: StepStatus = "upcoming";
  let runSub = "Not started";
  let runBadge = "To do";
  if (s === "waiting_for_limit") {
    runStatus = "blocked";
    runSub = "Waiting for the limit to reset";
    runBadge = "Waiting for limit";
  } else if (s === "working") {
    runStatus = "active";
    runSub = `${round}, running`;
    runBadge = "Working";
  } else if (s === "failed" && !checkStopped) {
    runStatus = "failed";
    runSub = stoppedText(lastRun);
    runBadge = "Failed";
  } else if (at("checking") || checkStopped) {
    runStatus = "done";
    runSub = `${t.round} round${t.round === 1 ? "" : "s"} so far`;
    runBadge = "Done";
  } else if (t.queued) {
    runSub = `Queued. ${held?.short ?? "Starts when the seat is free"}`;
    runBadge = "Queued";
  }
  add("run", { kind: "run", title: t.seat ? SEAT_INFO[t.seat].name : "Seat not picked", subtitle: runSub, status: runStatus, color, badge: runBadge, loop: "target" });
  link("chair", "run", t.chairFills || s === "todo" || s === "waiting_for_limit" ? "idle" : "done");

  // The check
  const commandText = checkCommand ? `Check command, then ${mine ? "you look at it" : "the Chair reviews"}` : mine ? "You check the work" : "The Chair reviews the work";
  let checkStatus: StepStatus = "upcoming";
  let checkSub = commandText;
  let checkBadge = "Later";
  if (s === "checking") {
    checkStatus = "active";
    // Its row is there once the check command is done.
    const ran = lastCheck?.runId === t.runId && lastCheck?.pass === null && !lastCheck.error;
    checkSub = checkCommand && !ran ? `Running ${checkCommand}` : mine ? "It comes to you next" : "The Chair is reviewing";
    checkBadge = "Checking";
  } else if (checkStopped) {
    checkStatus = "failed";
    checkSub = stoppedText(lastRun);
    checkBadge = "Stopped";
  } else if (s === "needs_you") {
    checkStatus = "done";
    checkSub = lastCheck && lastCheck.runId === t.runId
      ? lastCheck.problems.length > 0
        ? `Round ${lastCheck.round}: ${lastCheck.problems.length} open point${lastCheck.problems.length === 1 ? "" : "s"}`
        : lastCheck.pass === null
          ? `Round ${lastCheck.round}: ${lastCheck.error ? "couldn't be checked" : "your call"}`
          : `Round ${lastCheck.round}: ${lastCheck.pass ? "passed" : "not a pass"}`
      : "Not checked yet";
    checkBadge = round;
  } else if (at("review")) {
    checkStatus = "done";
    checkSub = lastCheck ? (lastCheck.pass === true ? approvedBy(lastCheck) : `Round ${lastCheck.round}: not a pass, you went on`) : commandText;
    checkBadge = lastCheck && lastCheck.pass !== true ? "Not a pass" : "Passed";
  }
  add("check", { kind: "check", title: "Check", subtitle: checkSub, status: checkStatus, color: "var(--seat-chair)", badge: checkBadge, loop: "source" });
  link("run", "check", s === "checking" ? "active" : at("checking") || checkStopped ? "done" : s === "working" ? "active" : "idle");

  // The loop back: every round after the first one started with feedback, or after a wait for files.
  const rounds = t.round - 1 - checks.filter((c) => c.kind === "wait").length;
  if (rounds > 0) {
    const turned = !vertical && spots.steps[1]!.y !== spots.steps[2]!.y;
    edges.push({
      id: "loop",
      source: "check",
      target: "run",
      sourceHandle: "loop-out",
      targetHandle: "loop-in",
      type: turned ? "straight" : "smoothstep",
      pathOptions: { offset: spots.rows > 1 ? 24 : 36, borderRadius: 14 },
      label: `feedback, ${rounds} round${rounds === 1 ? "" : "s"}`,
      className: "rt-edge-loop rt-edge-done",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
      labelStyle,
      labelBgStyle,
    } as Edge);
  }

  if (s === "needs_you") {
    add("you", { kind: "you", title: "You", subtitle: "Approve, or send feedback for another round", status: "needs", badge: "Needs you", color: "var(--attention)" });
    link("check", "you", "active");
  }

  const prPrev = s === "needs_you" ? "you" : "check";
  // A pass with no commits (research, an answer) goes to Review with no pull request.
  const branch = onBranch(t) ? t.branch : null;
  const noCode = at("review") && !t.prUrl && !branch;
  // No pull request comes: no GitHub, so its branch is what you get.
  const local = !github && !t.prUrl && !noCode;
  const prWords = t.prUrl && t.prState ? PR_WORDS[t.prState] : null;
  const line = prWords && !(prIsOpen(t) && s !== "review") ? prLine(t) : t.prUrl ? (prIsOpen(t) ? "Open on GitHub" : "On GitHub") : null;
  add("pr", {
    kind: "pr",
    title: branch || local ? "Branch" : noCode ? "Result" : pr !== null ? `Pull request #${pr}` : "Pull request",
    subtitle: branch ?? (noCode ? "Saved as a note, no code changed" : (line ?? (local ? "Yours to merge once the check passes" : mine ? "Opened when you approve" : "Opened when the check passes"))),
    status: s === "review" ? "active" : s === "done" ? "done" : "upcoming",
    badge: s === "review" ? (prWords?.badge ?? (t.prUrl ? "Open" : "Review")) : s === "done" ? "Done" : "Later",
    color: prWords?.tone === "attention" ? "var(--attention)" : "var(--good)",
  });
  link(prPrev, "pr", s === "review" || s === "done" ? "done" : "idle");

  // Auto-merge leaves some to you: a check you overruled, changes nobody saw, a pull request GitHub holds back.
  const byItself = s === "review" ? t.prUrl !== null && mergesItself(t, { autoMerge }, lastCheck) : autoMerge && github;
  add("merge", {
    kind: "merge",
    title: branch || local ? "Merged by you" : noCode || (s === "done" && prWords && t.prState !== "merged") ? "Done" : "Merged on GitHub",
    subtitle:
      s === "done"
        ? prWords && t.prState !== "merged" ? "Marked done by you" : "Done"
        : branch || local
          ? "Merge the branch, then mark it done"
          : noCode
            ? "You mark it done"
            : byItself
              ? "Auto-merge is on, so Roundtable merges it"
              : s === "review" && t.prState === "closed"
                ? "Ask for changes, or mark it done"
                : s === "review" && t.prState === "merged" && t.prBase
                  ? `Merged into ${t.prBase}`
                  : autoMerge && github
                    ? "Auto-merge leaves this one to you"
                    : "You merge it on GitHub",
    status: s === "done" ? "done" : s === "review" ? (byItself ? "active" : "needs") : "upcoming",
    badge: s === "done" ? "Done" : s === "review" ? (byItself ? "Auto-merge" : "Your move") : "Later",
    color: "var(--good)",
  });
  link("pr", "merge", s === "done" ? "done" : s === "review" ? "active" : "idle");

  return { nodes, edges, spots };
}

/** A plan waiting for approval: the goal, then each planned task, dashed until approved. */
export function buildPlanFlow(goal: string, tasks: PlanTask[], planning: boolean, vertical: boolean) {
  const nodes: StepNode[] = [];
  const edges: Edge[] = [];
  const sides = sidesOf(vertical);
  const depth = new Map<string, number>();
  const depthOf = (key: string, seen = new Set<string>()): number => {
    const known = depth.get(key);
    if (known !== undefined) return known;
    if (seen.has(key)) return 1;
    seen.add(key);
    const t = tasks.find((x) => x.key === key);
    const d = !t || t.depends_on.length === 0 ? 1 : 1 + Math.max(...t.depends_on.map((k) => depthOf(k, seen)));
    depth.set(key, d);
    return d;
  };
  const rows = new Map<number, number>();
  nodes.push({
    id: "goal",
    type: "step",
    position: { x: 0, y: 0 },
    draggable: false,
    data: { kind: "goal", title: "Goal", subtitle: goal, status: planning ? "active" : "done", badge: planning ? "Planning" : "From you", color: "var(--seat-chair)", sides },
  });
  tasks.forEach((pt) => {
    const d = depthOf(pt.key);
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    nodes.push({
      id: `plan:${pt.key}`,
      type: "step",
      draggable: false,
      position: vertical ? { x: (d - 1) * 40, y: nodes.length * GAP_Y } : { x: d * GAP_X + 30, y: row * 130 },
      data: { kind: "plan-task", title: pt.title, subtitle: pt.why_this_seat, status: "draft", badge: SEAT_INFO[pt.seat].name, color: seatColor(pt.seat), sides },
    });
    const froms = pt.depends_on.length ? pt.depends_on.map((k) => `plan:${k}`) : ["goal"];
    for (const from of froms) {
      edges.push({
        id: `${from}-${pt.key}`,
        source: from,
        target: `plan:${pt.key}`,
        ...(from !== "goal" ? { label: "waits for" } : {}),
        className: "rt-edge-loop",
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
        labelStyle,
        labelBgStyle,
      });
    }
  });
  return { nodes, edges };
}
