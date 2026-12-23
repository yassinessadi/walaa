import VisibilityOutlined from "@mui/icons-material/VisibilityOutlined";
import { Box, Chip, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import type { PageScreen } from "../../api";

type Box4 = [number, number, number, number];
const at = (b: Box4) => ({
  left: `${b[0] * 100}%`,
  top: `${b[1] * 100}%`,
  width: `${(b[2] - b[0]) * 100}%`,
  height: `${(b[3] - b[1]) * 100}%`,
});

/**
 * "Watch it work": what the browser sees on each page as Walaa reads it, newest first. On the page,
 * a dashed box where its product photo is; beside it, that photo with the things found in it and how
 * much it looks like your picture.
 */
const STATE: Record<string, string> = {
  comparing: "comparing with yours…",
  seeing: "finding the things in it…",
  "no photo": "no product photo",
};

export default function Screens({ screens, close = 0.83 }: { screens: PageScreen[]; close?: number }) {
  if (!screens.length) return null;
  const busy = screens.filter((s) => s.state === "comparing" || s.state === "seeing").length;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1.5 }}>
        <VisibilityOutlined fontSize="small" color="primary" />
        <Typography sx={{ fontWeight: 600 }}>What Walaa sees</Typography>
        <Typography variant="caption" color="text.secondary">
          · {screens.length} pages{busy ? `, ${busy} still working` : ""} · a fresh browser with no cookies, reading only
        </Typography>
      </Stack>
      <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {screens.map((s, i) => (
          <Box
            key={s.url}
            sx={{
              border: "1px solid",
              borderColor: i === 0 ? "primary.main" : "divider",
              borderRadius: 1.5,
              overflow: "hidden",
              animation: i === 0 ? "walaaIn .35s ease-out" : undefined,
              "@keyframes walaaIn": { from: { opacity: 0, transform: "translateY(6px)" }, to: { opacity: 1 } },
            }}
          >
            <Box sx={{ position: "relative", aspectRatio: "10 / 7", bgcolor: "action.hover", overflow: "hidden" }}>
              <Box component="img" src={s.shot} alt={`The page on ${s.host}`} sx={{ width: 1, height: 1, display: "block" }} />
              {s.rect && (
                <Box
                  sx={{
                    position: "absolute",
                    ...at(s.rect),
                    border: "2px dashed",
                    borderColor: "primary.main",
                    borderRadius: 0.5,
                    boxShadow: "0 0 0 9999px rgba(0,0,0,.25)",
                  }}
                />
              )}
            </Box>
            <Stack direction="row" sx={{ gap: 1.25, p: 1, alignItems: "flex-start" }}>
              {s.photo && (
                <Box sx={{ position: "relative", width: 84, height: 84, flex: "none", bgcolor: "action.hover", borderRadius: 1 }}>
                  <Box
                    component="img"
                    src={s.photo}
                    alt=""
                    referrerPolicy="no-referrer"
                    sx={{ width: 1, height: 1, objectFit: "fill", borderRadius: 1, display: "block" }}
                  />
                  {(s.objects ?? []).map((o, k) => (
                    <Box
                      key={k}
                      title={o.label}
                      sx={{ position: "absolute", ...at(o.box), border: "1.5px solid", borderColor: "warning.main" }}
                    />
                  ))}
                </Box>
              )}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap dir="auto" title={s.title}>
                  {s.title || s.host}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="div" noWrap>
                  {s.host}
                  {typeof s.price === "number" ? ` · ${s.price.toLocaleString()} ${s.currency ?? ""}` : ""}
                </Typography>
                <Stack direction="row" sx={{ gap: 0.5, mt: 0.5, flexWrap: "wrap" }}>
                  {typeof s.photoScore === "number" && (
                    <Chip
                      size="small"
                      color={s.photoScore >= close ? "success" : "default"}
                      label={`${Math.round(s.photoScore * 100)}% alike${s.photoScore >= close ? " · close" : ""}`}
                    />
                  )}
                  {(s.objects ?? []).slice(0, 3).map((o, k) => (
                    <Chip key={k} size="small" variant="outlined" label={o.label} title={o.name || o.label} />
                  ))}
                  {s.state && STATE[s.state] && (
                    <Chip
                      size="small"
                      variant="outlined"
                      icon={s.state === "no photo" ? undefined : <CircularProgress size={10} />}
                      label={STATE[s.state]}
                    />
                  )}
                </Stack>
              </Box>
            </Stack>
          </Box>
        ))}
      </Box>
    </Paper>
  );
}
