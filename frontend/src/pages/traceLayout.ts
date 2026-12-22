import type { TraceEvent } from "../api";

/** 1234 → "1.2 s", 61000 → "1 min 1 s". */
export function took(ms?: number) {
  if (ms === undefined || ms < 0) return "";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** Width of a lane (the bloc's steps, then one lane per agent depth) and the room for each event. */
export const LANE = 320;
export const GAP = 128;

export interface TracePoint {
  id: string;
  index: number; // in the trace
  lane: number; // 0: the bloc's steps; 1, 2…: agents, and the agents they ask
  x: number;
  y: number;
}

export interface TraceLink {
  id: string;
  source: string;
  target: string;
  kind: "next" | "asks"; // the next step or turn, or a step or turn that starts an agent
}

/**
 * A run's trace as a map: the bloc's steps down the first lane, each agent in the lane of its
 * depth with its turns one after the other, and a link from what started an agent (a step, or
 * another agent's turn) to that agent. Events keep their order from top to bottom.
 */
export function traceGraph(trace: TraceEvent[]): { points: TracePoint[]; links: TraceLink[] } {
  const points: TracePoint[] = [];
  const links: TraceLink[] = [];
  let lastStep: { id: string; index: number } | null = null;
  const chain: Record<number, { id: string; index: number }> = {}; // depth → its agent's last node
  const link = (source: string | undefined, target: string, kind: TraceLink["kind"]) => {
    if (source) links.push({ id: `${source}-${target}`, source, target, kind });
  };
  trace.forEach((e, index) => {
    const id = `e${index}`;
    const depth = Math.max(0, e.depth ?? 0);
    if (e.type === "step") {
      link(lastStep?.id, id, "next");
      lastStep = { id, index };
      points.push({ id, index, lane: 0, x: 0, y: index * GAP });
      return;
    }
    const lane = depth + 1;
    if (e.type === "agent") {
      // Started by the latest of: the bloc's step, or a turn of the agent one level up.
      const up = chain[depth - 1];
      const from = up && (!lastStep || up.index > lastStep.index) ? up : lastStep;
      link(from?.id, id, "asks");
      for (const d of Object.keys(chain).map(Number)) if (d >= depth) delete chain[d];
    } else {
      link(chain[depth]?.id, id, "next");
    }
    chain[depth] = { id, index };
    points.push({ id, index, lane, x: lane * LANE, y: index * GAP });
  });
  // Close the gaps: an event only needs room below the one before it.
  let y = 0;
  for (const p of points) {
    p.y = y;
    y += trace[p.index].type === "step" ? GAP - 28 : GAP;
  }
  return { points, links };
}
