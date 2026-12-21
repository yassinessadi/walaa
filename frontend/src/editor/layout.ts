// Places nodes that have no saved position, so a bloc reads top to bottom like its text:
// the next step below, the steps inside to the right, else / if it fails below the steps inside.

import type { GraphEdge, GraphNode } from "../api";

export const ROW = 120;
export const COL = 320;

export function autoLayout(nodes: GraphNode[], edges: GraphEdge[]): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  const next = new Map<string, string>();
  for (const e of edges) next.set(`${e.source}|${e.sourceHandle || "next"}`, e.target);
  const placed = new Set<string>();

  // Returns the y below everything it placed.
  const place = (first: string | undefined, x: number, y: number): number => {
    let id = first;
    let bottom = y;
    while (id && !placed.has(id)) {
      placed.add(id);
      out[id] = { x, y: bottom };
      let below = bottom + ROW;
      const body = next.get(`${id}|body`);
      if (body) below = Math.max(below, place(body, x + COL, bottom + ROW));
      const branch = next.get(`${id}|else`) ?? next.get(`${id}|fails`);
      if (branch) below = place(branch, x, below);
      bottom = below;
      id = next.get(`${id}|next`);
    }
    return bottom;
  };

  let bottom = place("start", 0, 0);
  // Functions (define) and anything not joined yet: further down, on their own.
  for (const n of nodes) {
    if (!placed.has(n.id) && n.kind === "define") bottom = place(n.id, 0, bottom + ROW / 2);
  }
  for (const n of nodes) {
    if (!placed.has(n.id)) bottom = place(n.id, -COL, bottom);
  }
  return out;
}
