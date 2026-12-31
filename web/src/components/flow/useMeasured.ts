// Hands the map library back the size it measured of each box. A box without one is drawn
// hidden until it is measured, so new data would blink, and could leave the map empty.
import { useCallback, useMemo, useState } from "react";
import type { Node, NodeChange, OnNodesChange } from "@xyflow/react";

export type Sizes = ReadonlyMap<string, { width: number; height: number }>;

/** The sizes with what the library measured now. The same object when nothing changed. */
export function withSizes(was: Sizes, changes: NodeChange[]): Sizes {
  const next = new Map(was);
  let changed = false;
  for (const c of changes) {
    if (c.type !== "dimensions" || !c.dimensions) continue;
    const old = next.get(c.id);
    if (old?.width === c.dimensions.width && old.height === c.dimensions.height) continue;
    next.set(c.id, c.dimensions);
    changed = true;
  }
  return changed ? next : was;
}

export function measuredNodes<N extends Node>(nodes: N[], sizes: Sizes): N[] {
  return nodes.map((n) => {
    const measured = sizes.get(n.id);
    return measured ? { ...n, measured } : n;
  });
}

export function useMeasured<N extends Node>(nodes: N[]) {
  const [sizes, setSizes] = useState<Sizes>(() => new Map());
  const onNodesChange = useCallback<OnNodesChange<N>>((changes) => {
    const measured = changes.getByType("dimensions");
    setSizes((was) => withSizes(was, measured));
  }, []);
  return { nodes: useMemo(() => measuredNodes(nodes, sizes), [nodes, sizes]), onNodesChange };
}
