import { useColorScheme } from "@mui/material";
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import type { SavedAgent } from "../../api";
import { hueOf } from "../tools/parts";

/** Who can ask whom: each agent is a box, an arrow goes from the agent that asks to the one it asks. */
export default function TeamMap({ agents }: { agents: SavedAgent[] }) {
  const navigate = useNavigate();
  const { mode, systemMode } = useColorScheme();
  const dark = (mode === "system" ? systemMode : mode) === "dark";
  const { nodes, edges } = useMemo(() => {
    const n = agents.length;
    const r = Math.max(160, n * 55);
    const nodes: Node[] = agents.map((a, i) => {
      const angle = (2 * Math.PI * i) / Math.max(n, 1) - Math.PI / 2;
      const c = hueOf(a.name);
      const n2 = (k: number, one: string) => (k ? `${k} ${one}${k > 1 ? "s" : ""}` : "");
      const facts = [
        n2(a.rules?.length ?? 0, "rule"),
        n2(a.notes ?? 0, "note"),
        (a.tools ?? []).includes("team notes") ? "team notes" : "",
      ].filter(Boolean);
      return {
        id: a.name,
        position: { x: n > 1 ? r * Math.cos(angle) : 0, y: n > 1 ? r * Math.sin(angle) : 0 },
        data: {
          label: `${a.title || a.name}${
            facts.length
              ? `
${facts.join(" · ")}`
              : ""
          }`,
        },
        style: {
          whiteSpace: "pre-line",
          fontSize: 12,
          width: 170,
          borderRadius: 12,
          border: `2px solid ${c}`,
          background: dark ? "#1c1c24" : "#fff",
          color: dark ? "#eee" : "#222",
          cursor: "pointer",
        },
      };
    });
    const names = new Set(agents.map((a) => a.name));
    const edges: Edge[] = agents.flatMap((a) =>
      (a.tools ?? [])
        .filter((t) => t.startsWith("ask agent ") && names.has(t.slice(10)))
        .map((t) => ({
          id: `${a.name}->${t.slice(10)}`,
          source: a.name,
          target: t.slice(10),
          label: "asks",
          animated: true,
          markerEnd: { type: MarkerType.ArrowClosed, color: hueOf(a.name) },
          style: { stroke: hueOf(a.name), strokeWidth: 2 },
        })),
    );
    return { nodes, edges };
  }, [agents, dark]);

  return (
    <div style={{ height: 480, borderRadius: 14, overflow: "hidden" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        nodesConnectable={false}
        forceColorMode={dark ? "dark" : "light"}
        onNodeClick={(_, node) => navigate(`/agents/${node.id}`)}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
