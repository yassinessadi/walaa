import { NO_NEXT } from "./steps";

/** The few parts of a node and an arrow this needs (React Flow's, or the server's graph). */
export interface LineNode {
  id: string;
  data: { kind: string };
}
export interface LineEdge {
  source: string;
  sourceHandle?: string | null;
  target: string;
}
/** A faint line, only drawn: where the work goes after the last step of a branch. */
export interface ThenLine {
  id: string;
  source: string;
  target: string;
  kind: "then" | "repeat";
}

const LOOPS = new Set(["for each", "repeat", "while"]);
const BRANCH = new Set(["body", "else", "fails"]);
/** Steps that end the run: nothing comes after them. */
const ENDS = new Set(["stop", "return", "fail"]);

/**
 * The arrows a person expects but a bloc doesn't need: the last step inside an If, Else or Try
 * goes on to the step after it ("then"), the last step inside a loop goes back to the loop
 * ("repeat"). Worked out from the real arrows each time; never saved, never changes the bloc.
 */
export function thenLines(nodes: LineNode[], edges: LineEdge[]): ThenLine[] {
  const kind = new Map(nodes.map((n) => [n.id, n.data.kind]));
  const next = new Map<string, string>();
  const into = new Map<string, { from: string; handle: string }>();
  for (const e of edges) {
    const h = e.sourceHandle || "next";
    if (h === "next") next.set(e.source, e.target);
    into.set(e.target, { from: e.source, handle: h });
  }

  /** The first step of the chain this node is in, and what the chain hangs from. */
  const owner = (id: string): { from: string; handle: string } | null => {
    let at = id;
    for (let guard = 0; guard < 500; guard++) {
      const back = into.get(at);
      if (!back) return null;
      if (BRANCH.has(back.handle)) return back;
      at = back.from;
    }
    return null;
  };

  /** Where the work goes after this node is done, and whether that is a loop's next round. */
  const after = (id: string, depth = 0): { to: string; repeat: boolean } | null => {
    if (depth > 50) return null;
    const n = next.get(id);
    if (n) return { to: n, repeat: false };
    const up = owner(id);
    if (!up) return null; // the end of the bloc
    const k = kind.get(up.from) ?? "";
    if (k === "define") return null; // a step you made: it ends where it is used
    if (up.handle === "body" && LOOPS.has(k)) return { to: up.from, repeat: true };
    return after(up.from, depth + 1);
  };

  const out: ThenLine[] = [];
  for (const n of nodes) {
    if (next.has(n.id) || NO_NEXT.has(n.data.kind) || ENDS.has(n.data.kind) || n.data.kind === "start" || !owner(n.id)) continue;
    const where = after(n.id);
    if (where && where.to !== n.id && kind.has(where.to))
      out.push({ id: `then-${n.id}`, source: n.id, target: where.to, kind: where.repeat ? "repeat" : "then" });
  }
  return out;
}
