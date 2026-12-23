import RestartAltOutlined from "@mui/icons-material/RestartAltOutlined";
import { Alert, Box, Button, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PictureFind } from "../../api";
import { dragBy, GROUP_COLORS, layoutMap, type Spot } from "./pictureMap";

const W = 900;
const H = 560;
const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const shown = (img: string) => (img.startsWith("https://") || img.startsWith("/") ? img : "");

/**
 * The similarity map: your picture in the middle, look-alikes close, linked pictures together.
 * Drag a picture to move it: the pictures linked to it follow. A short click opens it.
 */
export default function SimilarityMap({ found }: { found: PictureFind }) {
  const placed = useMemo(() => layoutMap(found.map.nodes, found.map.links, W, H), [found]);
  const start = useMemo(() => Object.fromEntries(placed.map((p) => [p.id, { x: p.x, y: p.y }])), [placed]);
  const [pos, setPos] = useState<Record<string, Spot>>(start);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: number } | null>(null);
  useEffect(() => setPos(start), [start]);

  if (placed.length < 2)
    return <Alert severity="info">The map needs results with pictures that Walaa could compare with yours.</Alert>;

  const toMap = (e: React.PointerEvent) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const near = (id: string) =>
    !over || id === over || found.map.links.some((l) => (l.a === over && l.b === id) || (l.b === over && l.a === id));
  const moved = Object.keys(pos).some((k) => pos[k].x !== start[k]?.x || pos[k].y !== start[k]?.y);

  return (
    <Paper variant="outlined" sx={{ p: 1, bgcolor: "background.default" }}>
      <Box
        component="svg"
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        sx={{ width: "100%", height: "auto", display: "block", touchAction: "none", userSelect: "none" }}
        onPointerMove={(e: React.PointerEvent) => {
          const d = drag.current;
          if (!d) return;
          const p = toMap(e);
          const dx = p.x - d.x;
          const dy = p.y - d.y;
          d.x = p.x;
          d.y = p.y;
          d.moved += Math.abs(dx) + Math.abs(dy);
          setPos((now) => dragBy(placed, now, found.map.links, d.id, dx, dy, W, H));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          setDragging(null);
          if (d && d.moved < 4) {
            const p = placed.find((n) => n.id === d.id);
            const link = p?.url?.startsWith("http") ? p.url : p?.kind === "folder" ? p.image : "";
            if (link) window.open(link, "_blank", "noopener,noreferrer");
          }
        }}
        onPointerLeave={() => {
          drag.current = null;
          setDragging(null);
        }}
      >
        <defs>
          {placed.map((p) => (
            <clipPath key={p.id} id={`clip-${found.id}-${p.id}`}>
              <circle cx={pos[p.id]?.x ?? p.x} cy={pos[p.id]?.y ?? p.y} r={p.r} />
            </clipPath>
          ))}
        </defs>
        {found.map.links.map((l, i) => {
          const a = pos[l.a];
          const b = pos[l.b];
          const group = placed.find((p) => p.id === l.a)?.group ?? 0;
          if (!a || !b) return null;
          const lit = !over || l.a === over || l.b === over;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={GROUP_COLORS[group % GROUP_COLORS.length]}
              strokeWidth={1 + (l.w - 0.6) * 10}
              strokeOpacity={lit ? 0.25 + (l.w - 0.6) * 1.5 : 0.06}
            />
          );
        })}
        {placed.map((p) => {
          const { x, y } = pos[p.id] ?? p;
          const color = GROUP_COLORS[p.group % GROUP_COLORS.length];
          const img = shown(p.image);
          return (
            <g
              key={p.id}
              role="button"
              aria-label={p.kind === "you" ? "Your picture" : p.title || host(p.url ?? "")}
              opacity={near(p.id) ? 1 : 0.3}
              style={{ cursor: dragging === p.id ? "grabbing" : "grab", transition: "opacity .15s" }}
              onMouseEnter={() => !drag.current && setOver(p.id)}
              onMouseLeave={() => !drag.current && setOver(null)}
              onPointerDown={(e) => {
                e.preventDefault();
                const at = toMap(e);
                drag.current = { id: p.id, x: at.x, y: at.y, moved: 0 };
                setDragging(p.id);
                setOver(p.id);
              }}
            >
              <title>
                {`${p.kind === "you" ? "Your picture" : p.title || host(p.url ?? "")}${
                  typeof p.score === "number" && p.kind !== "you" ? ` · ${Math.round(p.score * 100)}% alike` : ""
                }`}
              </title>
              <circle
                cx={x}
                cy={y}
                r={p.r + (dragging === p.id ? 6 : 3)}
                fill={color}
                fillOpacity={p.kind === "you" ? 1 : 0.85}
              />
              {img ? (
                <image
                  href={img}
                  x={x - p.r}
                  y={y - p.r}
                  width={p.r * 2}
                  height={p.r * 2}
                  preserveAspectRatio="xMidYMid slice"
                  clipPath={`url(#clip-${found.id}-${p.id})`}
                  style={{ pointerEvents: "none" }}
                  {...({ referrerPolicy: "no-referrer" } as object)}
                />
              ) : (
                <circle cx={x} cy={y} r={p.r} fill="#ddd" />
              )}
              {p.kind === "you" && (
                <text x={x} y={y + p.r + 20} textAnchor="middle" fontSize="13" fontWeight="600" fill="currentColor">
                  You
                </text>
              )}
            </g>
          );
        })}
      </Box>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, px: 1, pb: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
          Closer to the middle = looks more like yours. Lines join pictures that look alike; one colour = one group of
          look-alikes. Drag a picture to move it (its linked pictures follow); click it to open it.
        </Typography>
        {moved && (
          <Button size="small" startIcon={<RestartAltOutlined />} onClick={() => setPos(start)}>
            Put back
          </Button>
        )}
      </Stack>
    </Paper>
  );
}
