// The graph for one task or one plan (prototype/src/components/flow/Workflow.tsx).
import { useMemo } from "react";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, type Edge } from "@xyflow/react";
import type { StepData, StepNode as StepNodeType } from "./buildFlow.ts";
import { StepNode, StepOpenContext } from "./StepNode.tsx";

const nodeTypes = { step: StepNode };

export function StepFlow({
  nodes,
  edges,
  shapeKey,
  vertical,
  reducedMotion,
  label,
  onOpenStep,
}: {
  nodes: StepNodeType[];
  edges: Edge[];
  /** Re-fits when this changes (another task, another state, phone or desktop). */
  shapeKey: string;
  vertical: boolean;
  reducedMotion: boolean;
  label: string;
  onOpenStep: (data: StepData) => void;
}) {
  const flowEdges = useMemo(() => (reducedMotion ? edges.map((e) => ({ ...e, animated: false })) : edges), [edges, reducedMotion]);
  return (
    <StepOpenContext.Provider value={onOpenStep}>
      <ReactFlowProvider>
        <ReactFlow<StepNodeType, Edge>
          key={`${shapeKey}-${vertical}`}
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
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
          aria-label={label}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="var(--dot)" />
          {!vertical && <Controls showInteractive={false} position="bottom-right" />}
        </ReactFlow>
      </ReactFlowProvider>
    </StepOpenContext.Provider>
  );
}
