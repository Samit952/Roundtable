// The workflow graph (A6 middle): tasks as nodes, "waits for" as edges.
import {
  Background,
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
import "@xyflow/react/dist/base.css";
import { useEffect, useMemo } from "react";
import type { Plan, PlanTask, TaskInfo } from "../../../shared/types.ts";
import { NODE_H, NODE_W, layoutPreview, layout } from "../graph.ts";
import { ChairFillsTag, SeatBadge, StateChip, roundText, waitingOnYou } from "./bits.tsx";
import { PreviewNodeBody } from "./PlanReview.tsx";

type TaskNodeData = { task: TaskInfo; maxRounds: number };
type TaskNode = Node<TaskNodeData, "task">;
type PreviewNodeData = { task: PlanTask };
type PreviewNode = Node<PreviewNodeData, "preview">;
type AnyNode = TaskNode | PreviewNode;

/** Planned task ids in the graph start with this, so they never look like a task id. */
const PREVIEW_PREFIX = "plan:";

function PreviewNodeView({ data }: NodeProps<PreviewNode>) {
  return (
    <div className="flow-node flow-node--preview" style={{ width: NODE_W, minHeight: NODE_H }}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <PreviewNodeBody task={data.task} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function TaskNodeView({ data, selected }: NodeProps<TaskNode>) {
  const { task, maxRounds } = data;
  const round = roundText(task.round, maxRounds);
  return (
    <div className="flow-node" data-state={task.state} data-selected={selected ? "true" : undefined} style={{ width: NODE_W, minHeight: NODE_H }}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="flow-node__top">
        <SeatBadge seat={task.seat} />
        <StateChip state={task.state} />
      </div>
      <p className="flow-node__title">
        <span className="task-card__id">{task.id < 0 ? "Saving" : `#${task.id}`}</span> {task.title}
      </p>
      {task.chairFills && (
        <p className="flow-node__tag">
          <ChairFillsTag task={task} />
        </p>
      )}
      {round && <p className="flow-node__round">{round}</p>}
      {waitingOnYou(task) && <p className="flow-node__wait">{waitingOnYou(task)}</p>}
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
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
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
        className: "flow-edge--preview",
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        ariaLabel: `Planned: ${task.title} waits for another planned task`,
      })),
    );
    return { nodes: [...nodes, ...previewNodes] as AnyNode[], edges: [...edges, ...previewEdges] };
  }, [tasks, maxRounds, selected, preview]);

  return (
    <div className="flow">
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
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-right" />
        <FitOnCountChange count={tasks.length + (preview?.tasks.length ?? 0)} />
      </ReactFlow>
    </div>
  );
}
