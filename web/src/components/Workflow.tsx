// The workflow graph (A6 middle): tasks as nodes, "waits for" as edges.
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { useEffect, useMemo } from "react";
import type { Plan, PlanTask, TaskInfo } from "../../../shared/types.ts";
import { NODE_H, NODE_W, layoutPreview, layout } from "../graph.ts";
import { cx, seatColor } from "../lib/meta.ts";
import { roundText, waitingOnYou } from "./bits.tsx";
import { SeatBadge, StateBadge } from "./ui.tsx";

type TaskNodeData = { task: TaskInfo; maxRounds: number };
type TaskNode = Node<TaskNodeData, "task">;
type PreviewNodeData = { task: PlanTask };
type PreviewNode = Node<PreviewNodeData, "preview">;
type AnyNode = TaskNode | PreviewNode;

/** Planned task ids in the graph start with this, so they never look like a task id. */
const PREVIEW_PREFIX = "plan:";

function PreviewNodeView({ data }: NodeProps<PreviewNode>) {
  const color = seatColor(data.task.seat);
  return (
    <div
      className="rounded-md border border-dashed bg-surface px-3 py-2.5 text-left transition-transform duration-200 hover:-translate-y-px"
      style={{ width: NODE_W, minHeight: NODE_H, borderColor: `color-mix(in oklab, ${color} 60%, transparent)` }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="flex items-center justify-between gap-2">
        <SeatBadge seat={data.task.seat} />
        <span className="text-xs text-ink-3">Planned</span>
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-semibold text-ink">{data.task.title}</p>
      {data.task.why_this_seat && <p className="mt-1 line-clamp-1 text-xs text-ink-3">{data.task.why_this_seat}</p>}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function TaskNodeView({ data, selected }: NodeProps<TaskNode>) {
  const { task, maxRounds } = data;
  const round = roundText(task.round, maxRounds);
  const color = seatColor(task.seat);
  const live = task.state === "working" || task.state === "checking";
  const wait = waitingOnYou(task);
  return (
    <div
      className={cx(
        "cursor-pointer rounded-md border bg-raised px-3 py-2.5 text-left transition-[border-color,box-shadow,opacity,transform] duration-200 hover:-translate-y-px",
        task.state === "done" && "opacity-70",
        task.state === "failed" && "border-[color-mix(in_oklab,var(--danger)_55%,transparent)]",
        task.state === "todo" && "border-dashed",
        !live && task.state !== "failed" && "border-line-strong",
      )}
      style={{
        width: NODE_W,
        minHeight: NODE_H,
        ...(selected
          ? { borderColor: "var(--ink-2)", boxShadow: "0 0 0 3px color-mix(in oklab, var(--ink-2) 18%, transparent), var(--shadow)" }
          : task.state === "needs_you" || wait
            ? { borderColor: "var(--attention)", boxShadow: "0 0 0 3px var(--attention-soft)" }
            : live
              ? { borderColor: color, boxShadow: `0 0 0 3px color-mix(in oklab, ${color} 16%, transparent)` }
              : {}),
      }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="flex items-center justify-between gap-2">
        <SeatBadge seat={task.seat} />
        <StateBadge state={task.state} />
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-semibold text-ink">
        <span className="tabular mr-1 font-normal text-ink-3">{task.id < 0 ? "…" : task.id}</span>
        {task.title}
      </p>
      {task.chairFills && task.state === "todo" && <p className="mt-1 text-xs text-ink-3 italic">Chair will fill in the details</p>}
      {round && <p className="tabular mt-1 text-xs text-ink-3">{round}</p>}
      {wait && <p className="mt-1 text-xs text-attention">{wait}</p>}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { task: TaskNodeView, preview: PreviewNodeView };

/** Re-fits the view when tasks are added or removed, not on every edit. */
function FitOnCountChange({ count }: { count: number }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const frame = requestAnimationFrame(() => void fitView({ padding: 0.2, maxZoom: 1 }));
    return () => cancelAnimationFrame(frame);
  }, [count, fitView]);
  return null;
}

type Props = {
  tasks: TaskInfo[];
  maxRounds: number;
  selected: number | null;
  onSelect: (id: number) => void;
  /** A plan waiting for approval: its tasks show as dashed boxes below the table's own. */
  preview?: Plan | null;
  onPreview?: () => void;
};

export function Workflow({ tasks, maxRounds, selected, onSelect, preview, onPreview }: Props) {
  const { nodes, edges } = useMemo(() => {
    const placed = new Map(layout(tasks).map((p) => [p.id, p]));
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
    const planned = preview?.tasks ?? [];
    const spots = layoutPreview(planned, tasks.length > 0 ? Math.max(...[...placed.values()].map((p) => p.y)) + NODE_H : null);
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
  }, [tasks, maxRounds, selected, preview]);

  return (
    <div className="absolute inset-0">
      <ReactFlow<AnyNode, Edge>
        nodes={nodes}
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
        onNodeClick={(_, node) => {
          if (node.id.startsWith(PREVIEW_PREFIX)) {
            onPreview?.();
            return;
          }
          const id = Number(node.id);
          if (id > 0) onSelect(id); // unsaved tasks have a temporary negative id
        }}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="var(--dot)" />
        <Controls showInteractive={false} position="bottom-right" />
        <FitOnCountChange count={tasks.length + (preview?.tasks.length ?? 0)} />
      </ReactFlow>
    </div>
  );
}
