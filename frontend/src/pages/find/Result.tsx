import LocationOnOutlined from "@mui/icons-material/LocationOnOutlined";
import MapOutlined from "@mui/icons-material/MapOutlined";
import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import StarRounded from "@mui/icons-material/StarRounded";
import { Box, Button, Card, Chip, Link, Stack, Typography } from "@mui/material";
import { useState } from "react";
import type { FindItem } from "../../api";
import { t } from "../../i18n";

export const KIND_ICON: Record<string, string> = {
  product: "🛍",
  place: "📍",
  video: "▶",
  article: "📰",
  service: "🛠",
  person: "👤",
  other: "🔗",
};

const safeUrl = (u?: string) => (/^https?:\/\//i.test(u ?? "") ? u : undefined);

export function money(r: FindItem): string {
  if (r.price == null) return r.price_text || "";
  return `${Number(r.price).toLocaleString()}${r.currency ? ` ${r.currency}` : ""}`;
}

/** One result: a card in the grid, or a row in the list. */
export default function Result({ r, best, view }: { r: FindItem; best: boolean; view: "grid" | "list" }) {
  const [broken, setBroken] = useState(false);
  const url = safeUrl(r.url);
  const kind = r.kind || (r.price != null ? "product" : "other");
  const pic = r.image?.startsWith("https://") && !broken ? r.image : null;
  const price = money(r);
  const text = [r.description, r.fits].filter(Boolean).filter((t, i, a) => a.indexOf(t) === i) as string[];
  const mapUrl =
    kind === "place"
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.title, r.address || r.location].filter(Boolean).join(" "))}`
      : null;
  const grid = view === "grid";

  const picture = (
    <Box
      sx={{
        flexShrink: 0,
        width: grid ? "100%" : 120,
        height: grid ? 160 : 96,
        bgcolor: "action.hover",
        display: "grid",
        placeItems: "center",
        fontSize: 32,
        overflow: "hidden",
        borderRadius: grid ? 0 : 1,
      }}
    >
      {pic ? (
        <Box
          component="img"
          src={pic}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          sx={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <span aria-hidden="true">{KIND_ICON[kind] || "🔗"}</span>
      )}
    </Box>
  );

  return (
    <Card
      variant="outlined"
      sx={{
        display: "flex",
        flexDirection: grid ? "column" : "row",
        gap: grid ? 0 : 2,
        p: grid ? 0 : 1.5,
        borderColor: best ? "secondary.main" : undefined,
        borderWidth: best ? 2 : 1,
      }}
    >
      {picture}
      <Stack spacing={0.75} sx={{ p: grid ? 1.75 : 0, flex: 1, minWidth: 0 }}>
        <Stack direction="row" sx={{ justifyContent: "space-between", gap: 1, alignItems: "flex-start" }}>
          <Box sx={{ minWidth: 0 }}>
            {best && <Chip size="small" color="secondary" label={t("Best pick for you")} sx={{ mb: 0.5 }} />}
            {url ? (
              <Link
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                underline="hover"
                dir="auto"
                sx={{
                  fontWeight: 600,
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                {r.title}
              </Link>
            ) : (
              <Typography sx={{ fontWeight: 600 }}>{r.title}</Typography>
            )}
          </Box>
          {price && <Typography sx={{ fontWeight: 700, color: "success.main", whiteSpace: "nowrap" }}>{price}</Typography>}
        </Stack>
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, alignItems: "center", color: "text.secondary", fontSize: 13 }}>
          <Chip size="small" variant="outlined" label={kind} />
          {r.location && (
            <Box sx={{ display: "flex", alignItems: "center" }}>
              <LocationOnOutlined sx={{ fontSize: 15 }} />
              {r.location}
            </Box>
          )}
          {r.rating != null && (
            <Box sx={{ display: "flex", alignItems: "center", color: "warning.main" }}>
              <StarRounded sx={{ fontSize: 16 }} />
              {r.rating}
              {r.reviews != null ? ` (${r.reviews.toLocaleString()})` : ""}
            </Box>
          )}
          {r.seller && <span>{r.seller}</span>}
          {r.condition && <span>{r.condition}</span>}
          {r.site && <Box sx={{ fontFamily: "monospace" }}>{r.site}</Box>}
        </Stack>
        {text.map((t) => (
          <Typography
            key={t}
            variant="body2"
            dir="auto"
            sx={
              grid ? { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } : undefined
            }
          >
            {t}
          </Typography>
        ))}
        {(r.address || r.hours || r.phone || r.channel || r.duration) && (
          <Typography variant="body2" color="text.secondary" component="div">
            {r.address && <div>🏠 {r.address}</div>}
            {r.hours && <div>🕒 {r.hours}</div>}
            {r.phone && (
              <div>
                📞 <Link href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</Link>
              </div>
            )}
            {r.channel && <div>📺 {r.channel}</div>}
            {r.duration && <div>⏱ {r.duration}</div>}
          </Typography>
        )}
        {kind === "person" && (
          <Typography variant="body2" color="text.secondary">
            {t("Public information only.")}
          </Typography>
        )}
        {(r.review || r.pros?.length || r.cons?.length) && (
          <Box sx={{ p: 1, borderRadius: 1, bgcolor: "action.hover" }} dir="auto">
            {r.review && <Typography variant="body2">{r.review}</Typography>}
            {(r.pros ?? []).map((x) => (
              <Typography key={x} variant="body2" color="success.main">
                ✓ {x}
              </Typography>
            ))}
            {(r.cons ?? []).map((x) => (
              <Typography key={x} variant="body2" color="error.main">
                ✗ {x}
              </Typography>
            ))}
          </Box>
        )}
        {r.notes && (
          <Typography variant="body2" color="warning.main">
            {r.notes}
          </Typography>
        )}
        {r.picked === false && (
          <Typography variant="caption" color="text.secondary">
            {t("Also matches on the page")}
          </Typography>
        )}
        <Stack direction="row" spacing={1} sx={{ pt: 0.5, mt: "auto" }}>
          {url && (
            <Button
              size="small"
              variant="outlined"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNewOutlined />}
            >
              {kind === "video" ? t("Watch") : kind === "product" ? t("Open offer") : t("Open")}
            </Button>
          )}
          {mapUrl && (
            <Button
              size="small"
              variant="outlined"
              href={mapUrl}
              target="_blank"
              rel="noopener noreferrer"
              startIcon={<MapOutlined />}
            >
              {t("Map")}
            </Button>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
