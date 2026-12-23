import CategoryOutlined from "@mui/icons-material/CategoryOutlined";
import { Box, ButtonBase, Chip, Paper, Stack, Typography } from "@mui/material";
import type { PictureHit, PictureThing } from "../../api";

/**
 * "Every thing at once": one lane per thing found in the picture, with its cut-out, the search
 * Walaa made for it, how many results came and the closest. Clicking a lane shows only its results.
 */
export default function Things({
  things,
  results,
  only,
  onPick,
}: {
  things: PictureThing[];
  results: PictureHit[];
  only?: number | null;
  onPick?: (thing: number | null) => void;
}) {
  if (!things.length) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1.5 }}>
        <CategoryOutlined fontSize="small" color="primary" />
        <Typography sx={{ fontWeight: 600 }}>Every thing in your picture</Typography>
        {only != null && onPick && (
          <Chip size="small" label={`only the ${things[only]?.label ?? "thing"} · show all`} onDelete={() => onPick(null)} />
        )}
      </Stack>
      <Box sx={{ display: "grid", gap: 1.25, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {things.map((t, i) => {
          const mine = results.filter((h) => h.thing === i);
          const best = Math.max(0, ...mine.map((h) => h.score ?? 0));
          const on = only === i;
          return (
            <ButtonBase
              key={i}
              disabled={!onPick}
              onClick={() => onPick?.(on ? null : i)}
              aria-pressed={on}
              sx={{
                display: "flex",
                gap: 1.25,
                p: 1,
                justifyContent: "flex-start",
                textAlign: "start",
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: on ? "primary.main" : "divider",
                bgcolor: on ? "action.selected" : "transparent",
              }}
            >
              {t.image ? (
                <Box
                  component="img"
                  src={t.image}
                  alt=""
                  sx={{ width: 56, height: 56, objectFit: "contain", bgcolor: "action.hover", borderRadius: 1, flex: "none" }}
                />
              ) : (
                <Box sx={{ width: 56, height: 56, bgcolor: "action.hover", borderRadius: 1, flex: "none" }} />
              )}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, textTransform: "capitalize" }}>
                  {t.label}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="div" noWrap dir="auto" title={t.query}>
                  {t.query ? <bdi>“{t.query}”</bdi> : "…"}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="div">
                  {mine.length} results{best ? ` · best ${Math.round(best * 100)}% alike` : ""}
                </Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
    </Paper>
  );
}
