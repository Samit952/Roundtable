import { useMemo } from "react";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import type { Plan, Seat, Task } from "../../types";
import { buildPlanFlow, buildTaskFlow, type StepKind } from "./buildFlow";
import { StepNode, StepOpenContext } from "./StepNode";

const nodeTypes = { step: StepNode };

export function Workflow({
  task,
  plan,
  tasks,
  seats,
  vertical,
  onOpenStep,
  reducedMotion,
}: {
  task?: Task;
  plan?: Plan;
  tasks: Task[];
  seats: Seat[];
  vertical: boolean;
  onOpenStep: (kind: StepKind) => void;
  reducedMotion: boolean;
}) {
  const { nodes, edges } = useMemo(() => {
    if (plan) return buildPlanFlow(plan, vertical);
    if (task) return buildTaskFlow(task, tasks, seats, vertical);
    return { nodes: [], edges: [] };
  }, [task, plan, tasks, seats, vertical]);

  const flowEdges = useMemo(() => (reducedMotion ? edges.map((e) => ({ ...e, animated: false })) : edges), [edges, reducedMotion]);

  // Re-fit when the shape changes (other task, other state, phone/desktop).
  const key = `${plan ? `p${plan.id}-${plan.status}-${plan.tasks.length}` : `t${task?.id}-${task?.state}-${task?.dependsOn.length}`}-${vertical}`;

  return (
    <StepOpenContext.Provider value={onOpenStep}>
      <ReactFlowProvider>
        <ReactFlow
          key={key}
          nodes={nodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: vertical ? 0.12 : 0.18, maxZoom: 1.05, duration: reducedMotion ? 0 : 300 }}
          minZoom={0.35}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          panOnScroll={false}
          zoomOnScroll={!vertical}
          preventScrolling={!vertical}
          proOptions={{ hideAttribution: true }}
          aria-label={plan ? "The Chair's plan" : `Workflow of task ${task?.id ?? ""}`}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="var(--dot)" />
          {!vertical && <Controls showInteractive={false} position="bottom-right" />}
        </ReactFlow>
      </ReactFlowProvider>
    </StepOpenContext.Provider>
  );
}
