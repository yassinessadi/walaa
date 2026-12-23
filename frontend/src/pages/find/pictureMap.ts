import type { MapNode } from "../../api";

export interface Placed extends MapNode {
  x: number;
  y: number;
  r: number;
}

/**
 * Where each picture sits on the similarity map: yours in the middle, each result at a distance
 * that grows as it looks less alike, and pictures linked to each other pulled together (a few
 * rounds of a small spring layout). The same input always gives the same map.
 */
export function layoutMap(nodes: MapNode[], links: { a: string; b: string; w: number }[], width = 900, height = 560): Placed[] {
  const cx = width / 2;
  const cy = height / 2;
  const reach = Math.min(width, height) / 2 - 50;
  const ring = new Map<string, number>(); // how far from yours each one belongs
  // Spread the scores over the map: when all are close (0.85–0.98), the differences still show.
  const scores = nodes.filter((n) => n.kind !== "you" && typeof n.score === "number").map((n) => n.score as number);
  const lo = Math.min(...scores);
  const hi = Math.max(...scores);
  const spread = (s: number | undefined) =>
    typeof s !== "number" ? 0.3 : hi - lo > 0.02 ? 0.15 + ((s - lo) / (hi - lo)) * 0.85 : Math.max(0, Math.min(1, s));
  const placed: Placed[] = nodes.map((n, i) => {
    if (n.kind === "you") return { ...n, x: cx, y: cy, r: 44 };
    const look = spread(n.score);
    const dist = 90 + (1 - look) * (reach - 90) * 1.6;
    const angle = i * 2.399963; // the golden angle: spread evenly, never on top of each other
    ring.set(n.id, Math.min(dist, reach));
    return {
      ...n,
      x: cx + Math.cos(angle) * Math.min(dist, reach),
      y: cy + Math.sin(angle) * Math.min(dist, reach) * 0.85,
      r: 18 + look * 14,
    };
  });
  const at = new Map(placed.map((p) => [p.id, p]));
  for (let round = 0; round < 120; round++) {
    // linked pictures pull together
    for (const l of links) {
      const a = at.get(l.a);
      const b = at.get(l.b);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const want = 70 + (1 - l.w) * 260;
      const f = ((d - want) / d) * 0.02;
      if (a.kind !== "you") {
        a.x += dx * f;
        a.y += dy * f;
      }
      if (b.kind !== "you") {
        b.x -= dx * f;
        b.y -= dy * f;
      }
    }
    // each stays about as far from yours as it looks unlike it
    for (const p of placed) {
      const want = ring.get(p.id);
      if (want === undefined) continue;
      const dx = p.x - cx;
      const dy = (p.y - cy) / 0.85;
      const d = Math.hypot(dx, dy) || 1;
      const f = 1 + ((want - d) / d) * 0.15;
      p.x = cx + dx * f;
      p.y = cy + dy * f * 0.85;
    }
    // and no two overlap
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const gap = a.r + b.r + 8;
        if (d < gap) {
          const push = (gap - d) / 2 / d;
          if (a.kind !== "you") {
            a.x -= dx * push;
            a.y -= dy * push;
          }
          if (b.kind !== "you") {
            b.x += dx * push;
            b.y += dy * push;
          }
        }
      }
    }
    for (const p of placed) {
      p.x = Math.max(p.r + 4, Math.min(width - p.r - 4, p.x));
      p.y = Math.max(p.r + 4, Math.min(height - p.r - 4, p.y));
    }
  }
  return placed;
}

/** A colour for each group of look-alikes (the same thing, or nearly). */
export const GROUP_COLORS = ["#6d5dfc", "#e8590c", "#0ca678", "#d6336c", "#1c7ed6", "#f59f00", "#7048e8", "#2b8a3e"];

export type Spot = { x: number; y: number };

/**
 * Drag one picture of the map by (dx, dy): the pictures linked to it follow part of the way (more
 * for a stronger link), so a group moves together. Your picture only moves when it is the one dragged.
 * Everything stays inside the map.
 */
export function dragBy(
  placed: Placed[],
  pos: Record<string, Spot>,
  links: { a: string; b: string; w: number }[],
  id: string,
  dx: number,
  dy: number,
  width = 900,
  height = 560,
): Record<string, Spot> {
  const r = new Map(placed.map((p) => [p.id, p.r]));
  const next = { ...pos };
  const move = (key: string, f: number) => {
    const p = next[key];
    const rad = (r.get(key) ?? 20) + 3;
    if (!p) return;
    next[key] = {
      x: Math.min(width - rad, Math.max(rad, p.x + dx * f)),
      y: Math.min(height - rad, Math.max(rad, p.y + dy * f)),
    };
  };
  move(id, 1);
  for (const l of links) {
    const other = l.a === id ? l.b : l.b === id ? l.a : null;
    if (other && other !== "you") move(other, Math.min(0.7, Math.max(0.2, (l.w - 0.6) * 2 + 0.3)));
  }
  return next;
}
