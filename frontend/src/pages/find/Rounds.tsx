import ArrowUpwardOutlined from "@mui/icons-material/ArrowUpwardOutlined";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import FlagOutlined from "@mui/icons-material/FlagOutlined";
import { Box, Chip, CircularProgress, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import type { SearchRound } from "../../api";

const SAW = ["kind", "brand", "model", "colour", "material"];

/**
 * The deep search, round by round: what the local model saw, the searches it made (and how many
 * new results each brought), what it learned from the closest look-alikes, and the best match.
 * Clicking a search shows only its results.
 */
export default function Rounds({
  rounds,
  running = false,
  only,
  onPick,
}: {
  rounds: SearchRound[];
  running?: boolean;
  only?: string | null;
  onPick?: (query: string | null) => void;
}) {
  if (!rounds.length) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1.5 }}>
        <AutoAwesomeOutlined fontSize="small" color="primary" />
        <Typography sx={{ fontWeight: 600 }}>How Walaa searched</Typography>
        {only && onPick && <Chip size="small" label={`only “${only}” · show all`} onDelete={() => onPick(null)} />}
      </Stack>
      <Box component="ol" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {rounds.map((r, i) => {
          const last = i === rounds.length - 1;
          const searching = Object.values(r.queries).some((v) => v === null);
          const ended = !!r.stop && !Object.keys(r.queries).length; // a round that only says why it stopped
          const saw = SAW.filter((k) => r.saw?.[k]).map((k) => r.saw![k]);
          return (
            <Box component="li" key={r.n} sx={{ display: "flex", gap: 1.5 }}>
              <Stack sx={{ alignItems: "center" }}>
                <Box
                  sx={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 13,
                    fontWeight: 700,
                    color: ended ? "text.secondary" : "primary.contrastText",
                    bgcolor: ended ? "action.selected" : "primary.main",
                    flexShrink: 0,
                  }}
                >
                  {ended ? <FlagOutlined sx={{ fontSize: 16 }} /> : r.n}
                </Box>
                {!last && <Box sx={{ flex: 1, width: 2, bgcolor: "divider", my: 0.5 }} />}
              </Stack>
              <Box sx={{ pb: last ? 0 : 2, minWidth: 0, flex: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: "28px" }}>
                  {ended ? "Done" : r.n === 1 ? "Looked at your picture and planned" : "Learned from the closest look-alikes"}
                </Typography>
                {r.saw?.what && (
                  <Typography variant="body2" dir="auto">
                    It sees <b>{r.saw.what}</b>
                  </Typography>
                )}
                {saw.length > 0 && (
                  <Stack direction="row" sx={{ gap: 0.5, flexWrap: "wrap", mt: 0.5 }}>
                    {saw.map((t) => (
                      <Chip key={t} size="small" variant="outlined" label={t} dir="auto" />
                    ))}
                  </Stack>
                )}
                {r.learned && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    dir="auto"
                    sx={{ fontStyle: "italic", borderLeft: 3, borderColor: "primary.light", pl: 1, my: 0.5 }}
                  >
                    {r.learned}
                  </Typography>
                )}
                {Object.keys(r.queries).length > 0 && (
                  <Stack direction="row" sx={{ gap: 0.75, flexWrap: "wrap", mt: 0.75 }}>
                    {Object.entries(r.queries).map(([q, n]) => (
                      <Chip
                        key={q}
                        size="small"
                        dir="ltr"
                        color={only === q ? "primary" : "default"}
                        variant={only === q ? "filled" : "outlined"}
                        icon={n === null ? <CircularProgress size={12} sx={{ ml: "6px !important" }} /> : undefined}
                        label={
                          <>
                            <bdi>{q}</bdi>
                            {n === null ? "" : ` · ${n}`}
                          </>
                        }
                        onClick={onPick && n ? () => onPick(only === q ? null : q) : undefined}
                      />
                    ))}
                  </Stack>
                )}
                {typeof r.best === "number" && (
                  <Stack direction="row" sx={{ alignItems: "center", gap: 1, mt: 1, maxWidth: 360 }}>
                    <LinearProgress
                      variant="determinate"
                      value={Math.max(0, Math.min(1, r.best)) * 100}
                      color={r.best >= 0.85 ? "success" : "primary"}
                      sx={{ flex: 1, height: 6, borderRadius: 3 }}
                    />
                    <Typography variant="caption" sx={{ whiteSpace: "nowrap" }}>
                      best {Math.round(r.best * 100)}% alike
                    </Typography>
                    {r.better && r.n > 1 && <Chip size="small" color="success" icon={<ArrowUpwardOutlined />} label="closer" />}
                  </Stack>
                )}
                {last && running && !r.stop && !searching && typeof r.best !== "number" && (
                  <Typography variant="caption" color="text.secondary">
                    comparing pictures…
                  </Typography>
                )}
                {r.stop && (
                  <Typography variant="body2" color="text.secondary">
                    {r.stop}
                  </Typography>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Paper>
  );
}
