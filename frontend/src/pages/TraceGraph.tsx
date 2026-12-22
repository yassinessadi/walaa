import "@xyflow/react/dist/style.css";
import ErrorOutlineOutlined from "@mui/icons-material/ErrorOutlineOutlined";
import PsychologyOutlined from "@mui/icons-material/PsychologyOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import { Box, Stack, Typography, useColorScheme, useMediaQuery, useTheme } from "@mui/material";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { useEffect, useMemo } from "react";
import type { TraceEvent } from "../api";
import { StepIcon } from "../editor/icons";
import { took, traceGraph } from "./traceLayout";

type Data = { e: TraceEvent; picked: boolean; live: boolean };
type TraceNodeT = Node<Data, "trace">;

const clamp = (lines: number) => ({
  display: "-webkit-box",
  WebkitLineClamp: lines,
  WebkitBoxOrient: "vertical" as const,
  overflow: "hidden",
  overflowWrap: "anywhere" as const,
});

/** One event on the map: a step, an agent starting, or one turn of an agent. */
function TraceNode({ data }: NodeProps<TraceNodeT>) {
  const { e, picked, live } = data;
  const color = e.error
    ? "error.main"
    : e.type === "step"
      ? "primary.main"
      : e.action === "finish"
        ? "success.main"
        : "secondary.main";
  return (
    <Box
      sx={{
        width: 260,
        p: 1,
        borderRadius: 2,
        border: picked ? 2 : 1,
        borderColor: picked ? color : e.type === "agent" ? "secondary.main" : "divider",
        borderLeft: 4,
        borderLeftColor: color,
        bgcolor: "background.paper",
        boxShadow: picked ? 4 : 1,
        cursor: "pointer",
        animation: live ? "walaaPulse 1.4s ease-in-out infinite" : undefined,
        "@keyframes walaaPulse": { "50%": { boxShadow: "0 0 0 6px rgba(124,77,255,.18)" } },
      }}
    >
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <Handle type="target" id="side" position={Position.Left} style={{ opacity: 0 }} />
      {e.type === "step" && (
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
          <StepIcon kind={e.step ?? ""} fontSize="small" color={e.error ? "error" : "primary"} />
          <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }} noWrap>
            {e.step}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {e.took !== undefined ? took(e.took) : "…"}
          </Typography>
        </Stack>
      )}
      {e.type === "agent" && (
        <>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
            <SmartToyOutlined fontSize="small" color="secondary" />
            <Typography variant="body2" sx={{ fontWeight: 700, flex: 1 }} noWrap>
              {e.agent}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }} noWrap>
            {e.model}
          </Typography>
          <Typography variant="caption" sx={clamp(2)} dir="auto">
            {e.goal}
          </Typography>
        </>
      )}
      {e.type === "turn" && (
        <>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
            <PsychologyOutlined sx={{ fontSize: 16 }} color="secondary" />
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} noWrap>
              {e.agent} · turn {e.turn}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {took((e.thinking ?? 0) + (e.took ?? 0))}
            </Typography>
          </Stack>
          <Typography variant="caption" sx={{ ...clamp(2), fontStyle: "italic" }} dir="auto">
            {e.thought || "(no thought given)"}
          </Typography>
          <Typography variant="caption" sx={{ display: "block", fontFamily: "'JetBrains Mono', monospace", color: color }} noWrap>
            → {e.action}
            {e.input ? `(${e.input})` : ""}
          </Typography>
        </>
      )}
      {e.error && (
        <Stack direction="row" spacing={0.5} sx={{ color: "error.main", alignItems: "center" }}>
          <ErrorOutlineOutlined sx={{ fontSize: 14 }} />
          <Typography variant="caption" noWrap>
            {e.error}
          </Typography>
        </Stack>
      )}
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
      <Handle type="source" id="side" position={Position.Right} style={{ opacity: 0 }} />
    </Box>
  );
}

const TYPES = { trace: TraceNode };

function Map({
  trace,
  picked,
  running,
  onPick,
}: {
  trace: TraceEvent[];
  picked: number | null;
  running: boolean;
  onPick: (index: number) => void;
}) {
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));
  const { mode, systemMode } = useColorScheme();
  const dark = (mode === "system" ? systemMode : mode) === "dark";
  const flow = useReactFlow();
  const { points, links } = useMemo(() => traceGraph(trace), [trace]);
  const last = points.length - 1;
  const nodes: TraceNodeT[] = points.map((p, i) => ({
    id: p.id,
    type: "trace",
    position: { x: p.x, y: p.y },
    data: { e: trace[p.index], picked: picked === p.index, live: running && i === last },
    draggable: false,
    connectable: false,
  }));
  const edges: Edge[] = links.map((l) => ({
    id: l.id,
    source: l.source,
    target: l.target,
    sourceHandle: l.kind === "asks" ? "side" : undefined,
    targetHandle: l.kind === "asks" ? "side" : undefined,
    type: "smoothstep",
    animated: running && l.target === points[last]?.id,
    style: l.kind === "asks" ? { strokeDasharray: "6 4", strokeWidth: 1.5 } : { strokeWidth: 1.5 },
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    label: l.kind === "asks" ? "asks" : undefined,
  }));
  // Follow a live run to its newest event; otherwise show it all when it first opens.
  const count = points.length;
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (running && count > 6) {
        const p = points[count - 1];
        void flow.setCenter(p.x + 130, p.y + 40, { zoom: 0.9, duration: 300 });
      } else void flow.fitView({ padding: 0.15, maxZoom: 1, duration: 200 });
    }, 50);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, running]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={TYPES}
      forceColorMode={dark ? "dark" : "light"}
      onNodeClick={(_, n) => onPick(Number(n.id.slice(1)))}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      minZoom={0.15}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} size={1} />
      <Controls showInteractive={false} />
      {wide && count > 8 && <MiniMap pannable zoomable nodeStrokeWidth={3} />}
    </ReactFlow>
  );
}

/** The run as a map: steps, agents and their turns, linked in the order they happened. */
export default function TraceGraph(props: {
  trace: TraceEvent[];
  picked: number | null;
  running: boolean;
  onPick: (index: number) => void;
}) {
  return (
    <Box
      sx={{ height: { xs: 440, md: 560 }, border: 1, borderColor: "divider", borderRadius: 2, overflow: "hidden" }}
      role="figure"
      aria-label="The run as a map"
    >
      <ReactFlowProvider>
        <Map {...props} />
      </ReactFlowProvider>
    </Box>
  );
}
