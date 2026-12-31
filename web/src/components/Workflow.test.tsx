import { ReactFlowProvider } from "@xyflow/react";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TaskState } from "../../../shared/types.ts";
import { PreviewNodeView, TaskNodeView } from "./Workflow.tsx";

describe("the boxes on the All tasks map", () => {
  const task = (state: TaskState) => {
    const props = { data: { task: { id: 1, title: "T", seat: "claude", state, round: 0 }, maxRounds: 3 } } as unknown as ComponentProps<typeof TaskNodeView>;
    return renderToStaticMarkup(<ReactFlowProvider><TaskNodeView {...props} /></ReactFlowProvider>);
  };

  it("are dashed only for a plan that waits for your Approve", () => {
    const planned = { data: { task: { title: "T", seat: "claude" } } } as unknown as ComponentProps<typeof PreviewNodeView>;
    expect(renderToStaticMarkup(<ReactFlowProvider><PreviewNodeView {...planned} /></ReactFlowProvider>)).toContain("border-dashed");
    for (const s of ["todo", "working", "done"] as const) expect(task(s)).not.toContain("border-dashed");
  });
});
