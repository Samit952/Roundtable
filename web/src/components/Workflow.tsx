// The workflow graph (A6 middle): tasks as nodes, "waits for" as edges.
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type FitViewOptions,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { createContext, useContext, useMemo, useRef } from "react";
import type { Plan, PlanTask, TaskInfo } from "../../../shared/types.ts";
import { NODE_H, NODE_W, PLAN_GAP, layoutPreview, layout } from "../graph.ts";
import { useSize } from "../lib/hooks.ts";
import { cx, seatColor } from "../lib/meta.ts";
import { roundText } from "./bits.tsx";
import { KeepFitted } from "./flow/KeepFitted.tsx";
import { useMeasured } from "./flow/useMeasured.ts";
import { SeatBadge, StateBadge } from "./ui.tsx";

type TaskNodeData = { task: TaskInfo; maxRounds: number };
type TaskNode = Node<TaskNodeData, "task">;
type PreviewNodeData = { task: PlanTask };
type PreviewNode = Node<PreviewNodeData, "preview">;
type AnyNode = TaskNode | PreviewNode;

/** Planned task ids in the graph start with this, so they never look like a task id. */
const PREVIEW_PREFIX = "plan:";

/** Opens a box's task, or the plan it belongs to. */
const OpenContext = createContext<(id: string) => void>(() => {});

/** The free edge around the boxes. The zoom buttons sit in the bottom one. */
const EDGE = { x: 24, top: 24, bottom: 56 };
const FIT: FitViewOptions = { padding: EDGE, maxZoom: 1 };

export function PreviewNodeView({ id, data }: NodeProps<PreviewNode>) {
  const open = useContext(OpenContext);
  const color = seatColor(data.task.seat);
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button
        type="button"
        onClick={() => open(id)}
        className="flex flex-col rounded-md border border-dashed bg-surface px-3 py-2.5 text-left transition-transform duration-200 hover:-translate-y-px"
        style={{ width: NODE_W, minHeight: NODE_H, borderColor: `color-mix(in oklab, ${color} 60%, transparent)` }}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <SeatBadge seat={data.task.seat} />
          <span className="text-xs text-ink-3">Planned</span>
        </span>
        <span dir="auto" className="mt-2 line-clamp-2 text-sm font-semibold text-ink">{data.task.title}</span>
        {data.task.why_this_seat && <span dir="auto" className="mt-1 line-clamp-1 text-xs text-ink-3">{data.task.why_this_seat}</span>}
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}

export function TaskNodeView({ id, data, selected }: NodeProps<TaskNode>) {
  const open = useContext(OpenContext);
  const { task, maxRounds } = data;
  const round = roundText(task.round, maxRounds);
  const color = seatColor(task.seat);
  const live = task.state === "working" || task.state === "checking";
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button
        type="button"
        onClick={() => open(id)}
        className={cx(
          "flex cursor-pointer flex-col rounded-md border bg-raised px-3 py-2.5 text-left transition-[border-color,box-shadow,opacity,transform] duration-200 hover:-translate-y-px",
          task.state === "done" && "opacity-70",
          task.state === "failed" && "border-[color-mix(in_oklab,var(--danger)_55%,transparent)]",
          !live && task.state !== "failed" && "border-line-strong",
        )}
        style={{
          width: NODE_W,
          minHeight: NODE_H,
          ...(selected
            ? { borderColor: "var(--ink-2)", boxShadow: "0 0 0 3px color-mix(in oklab, var(--ink-2) 18%, transparent), var(--shadow)" }
            : task.state === "needs_you"
              ? { borderColor: "var(--attention)", boxShadow: "0 0 0 3px var(--attention-soft)" }
              : live
                ? { borderColor: color, boxShadow: `0 0 0 3px color-mix(in oklab, ${color} 16%, transparent)` }
                : {}),
        }}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <SeatBadge seat={task.seat} chairPicks={task.chairFills} />
          <StateBadge state={task.state} />
        </span>
        <span dir="auto" className="mt-2 line-clamp-2 text-sm font-semibold text-ink">
          <span className="tabular me-1 font-normal text-ink-3">{task.id < 0 ? "…" : task.id}</span>
          {task.title}
        </span>
        {task.chairFills && task.state === "todo" && <span className="mt-1 text-xs text-ink-3 italic">Chair will fill in the details</span>}
        {round && <span className="tabular mt-1 text-xs text-ink-3">{round}</span>}
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}

const nodeTypes = { task: TaskNodeView, preview: PreviewNodeView };

type Props = {
  tasks: TaskInfo[];
  maxRounds: number;
  selected: number | null;
  onSelect: (id: number) => void;
  /** What waits for approval: planned tasks show as dashed boxes below the table's own. */
  preview?: Plan | null;
  onPreview?: (key: string) => void;
};

export function Workflow({ tasks, maxRounds, selected, onSelect, preview, onPreview }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const size = useSize(frame);
  const { nodes, edges } = useMemo(() => {
    const free = size ? { width: Math.max(1, size.width - 2 * EDGE.x), height: Math.max(1, size.height - EDGE.top - EDGE.bottom) } : undefined;
    const planned = preview?.tasks ?? [];
    const planHeight = planned.length > 0 ? PLAN_GAP + NODE_H + Math.max(...[...layoutPreview(planned, null, free).values()].map((p) => p.y)) : 0;
    const placed = new Map(layout(tasks, free, planHeight).map((p) => [p.id, p]));
    const ids = new Set(tasks.map((t) => t.id));
    const nodes: TaskNode[] = tasks.map((task) => {
      const p = placed.get(task.id);
      return {
        id: String(task.id),
        type: "task",
        position: { x: p?.x ?? 0, y: p?.y ?? 0 },
        data: { task, maxRounds },
        selected: task.id === selected,
        deletable: false,
        ariaLabel: `Task ${task.id}: ${task.title}`,
      } as TaskNode;
    });
    const edges: Edge[] = tasks.flatMap((task) =>
      task.dependsOn
        .filter((d) => ids.has(d))
        .map((d) => ({
          id: `${d}-${task.id}`,
          source: String(d),
          target: String(task.id),
          type: "smoothstep",
          selectable: false,
          deletable: false,
          className: tasks.find((x) => x.id === d)?.state === "done" ? "rt-edge-done" : undefined,
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
          ariaLabel: `Task ${task.id} waits for task ${d}`,
        })),
    );
    const spots = layoutPreview(planned, tasks.length > 0 ? Math.max(...[...placed.values()].map((p) => p.y)) + NODE_H : null, free);
    const previewNodes: PreviewNode[] = planned.map((task) => ({
      id: PREVIEW_PREFIX + task.key,
      type: "preview",
      position: spots.get(task.key) ?? { x: 0, y: 0 },
      data: { task },
      deletable: false,
      ariaLabel: `Planned task: ${task.title}`,
    }));
    const previewEdges: Edge[] = planned.flatMap((task) =>
      task.depends_on.map((d) => ({
        id: `${PREVIEW_PREFIX}${d}-${task.key}`,
        source: PREVIEW_PREFIX + d,
        target: PREVIEW_PREFIX + task.key,
        type: "smoothstep",
        selectable: false,
        deletable: false,
        className: "rt-edge-loop",
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--ink-3)" },
        ariaLabel: `Planned: ${task.title} waits for another planned task`,
      })),
    );
    return { nodes: [...nodes, ...previewNodes] as AnyNode[], edges: [...edges, ...previewEdges] };
  }, [tasks, maxRounds, selected, preview, size]);
  // How the boxes lie: when that changes, the map is fitted again.
  const lie = `${nodes.length}-${Math.max(0, ...nodes.map((n) => n.position.x))}-${Math.max(0, ...nodes.map((n) => n.position.y))}`;

  const measured = useMeasured(nodes);

  const open = (node: string) => {
    if (node.startsWith(PREVIEW_PREFIX)) {
      onPreview?.(node.slice(PREVIEW_PREFIX.length));
      return;
    }
    const id = Number(node);
    if (id > 0) onSelect(id); // unsaved tasks have a temporary negative id
  };

  return (
    <OpenContext.Provider value={open}>
      <div ref={frame} className="absolute inset-0">
        <ReactFlow<AnyNode, Edge>
          {...measured}
          edges={edges}
          nodeTypes={nodeTypes}
          // View-only: links and tasks change in the drawer, never from the keyboard here.
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          nodesFocusable={false} // each box is a button of its own
          disableKeyboardA11y
          // The wheel scrolls the page; the buttons and a pinch zoom.
          zoomOnScroll={false}
          preventScrolling={false}
          fitView
          fitViewOptions={FIT}
          minZoom={0.1}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="var(--dot)" />
          <Controls showInteractive={false} position="bottom-right" orientation="horizontal" fitViewOptions={FIT} />
          <KeepFitted shape={lie} options={FIT} />
        </ReactFlow>
      </div>
    </OpenContext.Provider>
  );
}
