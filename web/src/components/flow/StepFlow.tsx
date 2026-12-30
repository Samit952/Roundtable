// The graph for one task or one plan.
import { useMemo } from "react";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, type Edge } from "@xyflow/react";
import type { StepData, StepNode as StepNodeType } from "./buildFlow.ts";
import { KeepFitted } from "./KeepFitted.tsx";
import { StepNode, StepOpenContext } from "./StepNode.tsx";
import { EDGE, MAX_ZOOM } from "./steps.ts";
import { useMeasured } from "./useMeasured.ts";

const nodeTypes = { step: StepNode };

type Props = {
  nodes: StepNodeType[];
  edges: Edge[];
  /** Re-fits when this changes (another task, another state, phone or desktop). */
  shapeKey: string;
  vertical: boolean;
  reducedMotion: boolean;
  label: string;
  onOpenStep: (data: StepData) => void;
};

/** Another shape is another map, with nothing left of the one before. */
export function StepFlow(props: Props) {
  return <Steps key={`${props.shapeKey}-${props.vertical}`} {...props} />;
}

function Steps({ nodes, edges, vertical, reducedMotion, label, onOpenStep }: Props) {
  const fit = useMemo(() => ({ padding: { x: EDGE.x, top: EDGE.top, bottom: vertical ? EDGE.x : EDGE.bottom }, maxZoom: MAX_ZOOM, duration: reducedMotion ? 0 : 300 }), [reducedMotion, vertical]);
  const flowEdges = useMemo(() => (reducedMotion ? edges.map((e) => ({ ...e, animated: false })) : edges), [edges, reducedMotion]);
  const measured = useMeasured(nodes);
  return (
    <StepOpenContext.Provider value={onOpenStep}>
      <ReactFlowProvider>
        <ReactFlow<StepNodeType, Edge>
          {...measured}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={fit}
          minZoom={0.2}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          disableKeyboardA11y
          elementsSelectable={false}
          panOnScroll={false}
          // The wheel scrolls the page; the buttons and a pinch zoom.
          zoomOnScroll={false}
          preventScrolling={false}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
          aria-label={label}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="var(--dot)" />
          {!vertical && <Controls showInteractive={false} position="bottom-right" orientation="horizontal" fitViewOptions={fit} />}
          <KeepFitted shape={String(nodes.length)} options={fit} />
        </ReactFlow>
      </ReactFlowProvider>
    </StepOpenContext.Provider>
  );
}
