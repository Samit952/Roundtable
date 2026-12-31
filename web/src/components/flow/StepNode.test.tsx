import { Position, ReactFlowProvider } from "@xyflow/react";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepNode } from "./StepNode.tsx";

describe("a step on a task's map", () => {
  it("takes a click, in a map that lets clicks through its boxes", () => {
    const data = { kind: "check", title: "Check", subtitle: "", status: "done", sides: { in: Position.Left, out: Position.Right, loop: Position.Bottom } };
    const html = renderToStaticMarkup(<ReactFlowProvider><StepNode {...({ id: "check", data } as unknown as ComponentProps<typeof StepNode>)} /></ReactFlowProvider>);
    expect(html).toMatch(/<button[^>]*pointer-events-auto/);
  });
});
