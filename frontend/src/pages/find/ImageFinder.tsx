import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import ImageSearchOutlined from "@mui/icons-material/ImageSearchOutlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Box, Chip, LinearProgress, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useState } from "react";
import BubbleChartOutlined from "@mui/icons-material/BubbleChartOutlined";
import GridViewOutlined from "@mui/icons-material/GridViewOutlined";
import type { PictureChecked, PictureFind, PictureImage, PictureImageGroup } from "../../api";
import SimilarityMap from "./SimilarityMap";

export type TileState = "queued" | "looking" | "kept" | "dropped" | "failed" | "seen";
export type Tile = { state: TileState; check?: PictureChecked; reading?: boolean };
export const tileKey = (p: PictureImage) => p.image;

type Box4 = [number, number, number, number];
const at = (b: Box4) => ({
  left: `${b[0] * 100}%`,
  top: `${b[1] * 100}%`,
  width: `${(b[2] - b[0]) * 100}%`,
  height: `${(b[3] - b[1]) * 100}%`,
});
const pct = (s: number | null | undefined) => (typeof s === "number" ? `${Math.round(s * 100)}%` : "");

/** A picture with the things found in it drawn on it (the boxes follow the picture's own size). */
function Framed({
  src,
  check,
  maxHeight,
  close,
  labels = true,
}: {
  src: string;
  check?: PictureChecked;
  maxHeight: number | string;
  close: number;
  labels?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  if (broken || !src.startsWith("https://"))
    return (
      <Typography variant="caption" color="text.secondary">
        no picture
      </Typography>
    );
  return (
    <Box sx={{ position: "relative", display: "inline-block", lineHeight: 0, maxWidth: "100%" }}>
      <Box
        component="img"
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        sx={{ display: "block", maxWidth: "100%", maxHeight, borderRadius: 1 }}
      />
      {(check?.objects ?? []).map((o, k) => {
        const best = check?.best === k;
        const near = typeof o.score === "number" && o.score >= close;
        return (
          <Box
            key={k}
            sx={{
              position: "absolute",
              ...at(o.box),
              border: best ? "2.5px solid" : "1.5px dashed",
              borderColor: near ? "success.main" : best ? "primary.main" : "warning.main",
              borderRadius: 0.5,
              boxShadow: best ? "0 0 0 2000px rgba(0,0,0,.28)" : "none", // the closest thing stands out
              animation: "wfBox .35s ease-out",
              "@keyframes wfBox": { from: { opacity: 0, transform: "scale(1.12)" }, to: { opacity: 1 } },
            }}
          >
            {labels && (
              <Box
                component="span"
                sx={{
                  position: "absolute",
                  top: -1,
                  left: -1,
                  px: 0.5,
                  lineHeight: 1.5,
                  fontSize: 10,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  bgcolor: near ? "success.main" : best ? "primary.main" : "warning.main",
                  color: near || best ? "#fff" : "#000",
                  borderBottomRightRadius: 4,
                }}
              >
                {o.name || o.label}
                {typeof o.score === "number" ? ` · ${pct(o.score)}` : ""}
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}

function TileView({ p, t, close, onLens }: { p: PictureImage; t: Tile; close: number; onLens: () => void }) {
  const looking = t.state === "looking";
  const kept = t.state === "kept";
  const out = t.state === "dropped" || t.state === "failed" || t.state === "seen";
  const score = t.check?.score;
  return (
    <Tooltip title={`${p.title || p.host}${t.check?.why ? ` · ${t.check.why}` : ""}`} placement="top">
      <Box
        onClick={onLens}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === "Enter" && onLens()}
        sx={{
          position: "relative",
          aspectRatio: "1",
          borderRadius: 1.5,
          overflow: "hidden",
          cursor: "pointer",
          bgcolor: "action.hover",
          display: "grid",
          placeItems: "center",
          outline: "2.5px solid",
          outlineOffset: -2.5,
          outlineColor: kept ? "success.main" : looking ? "primary.main" : "transparent",
          opacity: out ? 0.38 : t.state === "queued" ? 0.85 : 1,
          filter: out ? "grayscale(.85)" : "none",
          transform: looking ? "scale(1.04)" : "none",
          zIndex: looking ? 1 : 0,
          transition: "opacity .4s, filter .4s, transform .25s, outline-color .25s",
          boxShadow: looking ? 6 : 0,
        }}
      >
        <Framed src={p.thumb || p.image} check={t.check} maxHeight="100%" close={close} labels={false} />
        {looking && (
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              left: 0,
              right: 0,
              height: "30%",
              background: "linear-gradient(180deg, transparent, rgba(80,140,255,.45), transparent)",
              animation: "wfScan 1.1s ease-in-out infinite alternate",
              "@keyframes wfScan": { from: { top: "-30%" }, to: { top: "100%" } },
            }}
          />
        )}
        {kept && (
          <CheckCircleRounded
            color="success"
            sx={{ position: "absolute", top: 4, right: 4, bgcolor: "background.paper", borderRadius: "50%", fontSize: 20 }}
          />
        )}
        {typeof score === "number" && (
          <Box
            component="span"
            sx={{
              position: "absolute",
              bottom: 4,
              left: 4,
              px: 0.6,
              borderRadius: 1,
              fontSize: 11,
              fontWeight: 700,
              bgcolor: kept ? "success.main" : "background.paper",
              color: kept ? "#fff" : "text.primary",
            }}
          >
            {pct(score)}
          </Box>
        )}
        {looking && (
          <Box
            component="span"
            sx={{
              position: "absolute",
              bottom: 4,
              left: 4,
              px: 0.6,
              borderRadius: 1,
              fontSize: 10,
              bgcolor: "primary.main",
              color: "#fff",
            }}
          >
            {t.check ? "comparing…" : "segmenting…"}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}

/**
 * Walaa Images as a small browser: an address bar with the search, a tab per search (from the
 * model's list), the pictures it found, each looked at in turn (segmented, compared, kept when it
 * reaches your score, else dimmed), a lens on the latest one and the pictures kept.
 */
export default function ImageFinder({
  groups,
  tiles,
  tab,
  onTab,
  close,
  running,
  checked,
  total,
  lens,
  onLens,
  found = null,
}: {
  groups: PictureImageGroup[];
  tiles: Record<string, Tile>;
  tab: number;
  onTab: (i: number) => void;
  close: number;
  running: boolean;
  checked: number;
  total: number;
  lens: PictureImage | null;
  onLens: (p: PictureImage) => void;
  /** the finished search: adds the All pictures and Map tabs */
  found?: PictureFind | null;
}) {
  const g = groups[tab];
  const allTab = !!found && tab === groups.length;
  const mapTab = !!found && tab === groups.length + 1;
  const all = groups.flatMap((x) => x.images);
  const kept = all
    .filter((p) => tiles[tileKey(p)]?.state === "kept")
    .sort((a, b) => (tiles[tileKey(b)]?.check?.score ?? 0) - (tiles[tileKey(a)]?.check?.score ?? 0));
  const lt = lens ? tiles[tileKey(lens)] : undefined;

  return (
    <Paper
      variant="outlined"
      sx={{ overflow: "hidden", borderRadius: 3, boxShadow: "0 12px 40px -18px rgba(0,0,0,.35)" }}
      aria-label="Walaa Images"
    >
      {/* the browser's bar */}
      <Box sx={{ px: 1.5, pt: 1.25, pb: 1, bgcolor: "action.hover", borderBottom: 1, borderColor: "divider" }}>
        <Stack direction="row" sx={{ alignItems: "center", gap: 1.25 }}>
          <Stack direction="row" sx={{ gap: 0.6 }} aria-hidden>
            {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
              <Box key={c} sx={{ width: 11, height: 11, borderRadius: "50%", bgcolor: c }} />
            ))}
          </Stack>
          <Stack
            direction="row"
            sx={{
              flex: 1,
              minWidth: 0,
              alignItems: "center",
              gap: 0.75,
              px: 1.5,
              py: 0.5,
              borderRadius: 5,
              bgcolor: "background.paper",
              border: 1,
              borderColor: "divider",
            }}
          >
            <LockOutlined sx={{ fontSize: 14, color: "text.secondary" }} />
            <Typography variant="body2" noWrap sx={{ color: "text.secondary" }}>
              walaa images
            </Typography>
            <Typography variant="body2" noWrap dir="auto" sx={{ fontWeight: 600 }}>
              {allTab
                ? "all pictures, closest first"
                : mapTab
                  ? "map"
                  : g
                    ? g.source === "google"
                      ? `Google · ${g.query}`
                      : g.query
                    : "…"}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
            {checked}/{total} · <b style={{ color: "inherit" }}>{kept.length} kept</b>
          </Typography>
        </Stack>
        {/* a tab per search */}
        <Stack direction="row" sx={{ gap: 0.75, mt: 1, overflowX: "auto", pb: 0.25 }}>
          {groups.map((x, i) => {
            const done = x.images.filter((p) => {
              const s = tiles[tileKey(p)]?.state;
              return s && s !== "queued" && s !== "looking";
            }).length;
            const k = x.images.filter((p) => tiles[tileKey(p)]?.state === "kept").length;
            return (
              <Chip
                key={`${x.source}-${x.query}-${i}`}
                size="small"
                icon={<ImageSearchOutlined />}
                label={
                  <span dir="auto">
                    {x.source === "google" ? "Google" : x.query} · {x.error ? "didn't work" : `${done}/${x.images.length}`}
                    {k ? ` · ✓${k}` : ""}
                  </span>
                }
                color={i === tab ? "primary" : k ? "success" : "default"}
                variant={i === tab ? "filled" : "outlined"}
                onClick={() => onTab(i)}
                sx={{ flex: "none", maxWidth: 260 }}
              />
            );
          })}
          {found && (
            <>
              <Chip
                size="small"
                icon={<GridViewOutlined />}
                label={`All pictures · ${checked}`}
                color={allTab ? "primary" : "default"}
                variant={allTab ? "filled" : "outlined"}
                onClick={() => onTab(groups.length)}
                sx={{ flex: "none" }}
              />
              <Chip
                size="small"
                icon={<BubbleChartOutlined />}
                label="Map"
                color={mapTab ? "primary" : "default"}
                variant={mapTab ? "filled" : "outlined"}
                onClick={() => onTab(groups.length + 1)}
                sx={{ flex: "none" }}
              />
            </>
          )}
        </Stack>
      </Box>
      <LinearProgress
        variant={running && !total ? "indeterminate" : "determinate"}
        value={total ? (checked / total) * 100 : 0}
        sx={{ height: 3, opacity: running ? 1 : 0, transition: "opacity .4s" }}
      />

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0,1fr)", md: "minmax(0,1fr) 440px" } }}>
        {/* the page: the pictures of this search */}
        <Box sx={{ p: 1.5, minHeight: 420, maxHeight: mapTab ? "none" : "78vh", overflowY: "auto" }}>
          {mapTab && found && <SimilarityMap found={found} />}
          {allTab && (
            <Box sx={{ display: "grid", gap: 1.25, gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
              {all
                .filter((p) => tiles[tileKey(p)]?.check && tiles[tileKey(p)].state !== "failed")
                .sort((a, b) => (tiles[tileKey(b)]?.check?.score ?? 0) - (tiles[tileKey(a)]?.check?.score ?? 0))
                .map((p) => {
                  const t = tiles[tileKey(p)];
                  const ok = t.state === "kept";
                  return (
                    <Box
                      key={tileKey(p)}
                      component="a"
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onMouseEnter={() => onLens(p)}
                      sx={{
                        display: "block",
                        color: "inherit",
                        textDecoration: "none",
                        borderRadius: 1.5,
                        overflow: "hidden",
                        border: ok ? 2 : 1,
                        borderColor: ok ? "success.main" : "divider",
                        bgcolor: "background.paper",
                        transition: "transform .15s, box-shadow .15s",
                        "&:hover": { transform: "translateY(-2px)", boxShadow: 4 },
                      }}
                    >
                      <Box sx={{ aspectRatio: "1", bgcolor: "action.hover", display: "grid", placeItems: "center" }}>
                        <Box
                          component="img"
                          src={t.check?.image || p.thumb || p.image}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block" }}
                        />
                      </Box>
                      <Box sx={{ p: 0.75 }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, color: ok ? "success.main" : "text.secondary" }}>
                          {pct(t.check?.score)} {ok ? "· kept" : ""}
                        </Typography>
                        <Typography variant="caption" component="div" noWrap dir="auto" title={p.title}>
                          {t.check?.page?.title || p.title || p.host}
                        </Typography>
                        <Typography variant="caption" component="div" noWrap color="text.secondary">
                          {p.host}
                          {typeof t.check?.page?.price === "number"
                            ? ` · ${t.check.page.price.toLocaleString()} ${t.check.page.currency ?? ""}`
                            : ""}
                        </Typography>
                      </Box>
                    </Box>
                  );
                })}
            </Box>
          )}
          {g?.error && (
            <Typography variant="body2" color="error" sx={{ mb: 1 }}>
              {g.error}
            </Typography>
          )}
          {g && !g.images.length && !g.error && (
            <Typography variant="body2" color="text.secondary">
              No pictures for this search.
            </Typography>
          )}
          {!g && running && (
            <Typography variant="body2" color="text.secondary">
              Searching for pictures…
            </Typography>
          )}
          <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }}>
            {(g?.images ?? []).map((p) => (
              <TileView
                key={tileKey(p)}
                p={p}
                t={tiles[tileKey(p)] ?? { state: "queued" }}
                close={close}
                onLens={() => onLens(p)}
              />
            ))}
          </Box>
        </Box>

        {/* the lens and what is kept */}
        <Box
          sx={{
            borderLeft: { md: 1 },
            borderTop: { xs: 1, md: 0 },
            borderColor: "divider",
            p: 1.5,
            bgcolor: "background.default",
          }}
        >
          <Typography variant="overline" color="text.secondary">
            {lt?.state === "looking" ? "Looking at" : "Last looked at"}
          </Typography>
          {lens ? (
            <Box>
              <Box
                sx={{
                  display: "grid",
                  placeItems: "center",
                  minHeight: 240,
                  bgcolor: "action.hover",
                  borderRadius: 1.5,
                  p: 0.75,
                }}
              >
                <Framed src={lt?.check?.image || lens.image} check={lt?.check} maxHeight={380} close={close} />
              </Box>
              <Typography
                variant="body2"
                noWrap
                dir="auto"
                component="a"
                href={lens.url}
                target="_blank"
                rel="noopener noreferrer"
                sx={{ display: "block", mt: 0.75, fontWeight: 600, color: "inherit", textDecoration: "none" }}
              >
                {lt?.check?.page?.title || lens.title || lens.host}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="div">
                {lens.host}
                {typeof lt?.check?.score === "number" ? ` · ${pct(lt.check.score)} alike` : ""}
                {typeof lt?.check?.best === "number" && typeof lt.check.whole === "number"
                  ? ` (the ${lt.check.objects[lt.check.best]?.label ?? "thing"}; whole photo ${pct(lt.check.whole)})`
                  : ""}
                {typeof lt?.check?.page?.price === "number"
                  ? ` · ${lt.check.page.price.toLocaleString()} ${lt.check.page.currency ?? ""}`
                  : ""}
                {lt?.check?.page?.stock ? ` · ${lt.check.page.stock}` : ""}
              </Typography>
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Each picture comes here while it is looked at.
            </Typography>
          )}

          <Typography variant="overline" color="text.secondary" component="div" sx={{ mt: 1.5 }}>
            Kept ({kept.length}) · from {Math.round(close * 100)}%
          </Typography>
          {kept.length ? (
            <Box sx={{ display: "grid", gap: 0.75, gridTemplateColumns: "repeat(4, 1fr)" }}>
              {kept.map((p) => {
                const t = tiles[tileKey(p)];
                return (
                  <Tooltip key={tileKey(p)} title={`${p.title || p.host} · ${pct(t?.check?.score)}`}>
                    <Box
                      onClick={() => onLens(p)}
                      sx={{
                        position: "relative",
                        aspectRatio: "1",
                        borderRadius: 1,
                        overflow: "hidden",
                        cursor: "pointer",
                        outline: "2px solid",
                        outlineColor: "success.main",
                        animation: "wfIn .4s ease-out",
                        "@keyframes wfIn": { from: { opacity: 0, transform: "translateY(-10px) scale(.8)" }, to: { opacity: 1 } },
                      }}
                    >
                      <Box
                        component="img"
                        src={p.thumb || p.image}
                        alt=""
                        referrerPolicy="no-referrer"
                        sx={{ width: 1, height: 1, objectFit: "cover", display: "block" }}
                      />
                      {t?.reading && (
                        <LinearProgress
                          sx={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 3 }}
                          aria-label="reading the page"
                        />
                      )}
                    </Box>
                  </Tooltip>
                );
              })}
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Nothing close yet.
            </Typography>
          )}
        </Box>
      </Box>
    </Paper>
  );
}
