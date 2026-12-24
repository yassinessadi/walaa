import CheckOutlined from "@mui/icons-material/CheckOutlined";
import FiberManualRecord from "@mui/icons-material/FiberManualRecord";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type WatchSession } from "./api";
import { t } from "./i18n";

/** While the extension records, the whole app turns dark and says exactly what is being watched. */
export default function WatchOverlay() {
  const [w, setW] = useState<WatchSession | null>(null);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let stop = false;
    const look = () =>
      api
        .watch()
        .then((s) => !stop && setW(s))
        .catch(() => {});
    void look();
    const poll = window.setInterval(look, 1500);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, []);

  if (!w || hiddenFor === w.startedAt) return null;
  const s = Math.max(0, Math.floor((now - new Date(w.startedAt).getTime()) / 1000));
  const timer = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const tile = { p: 2, borderRadius: 2, border: 1, borderColor: "rgba(255,255,255,.15)" };

  return (
    <Box
      role="dialog"
      aria-label={t("Walaa is watching")}
      sx={{
        position: "fixed",
        inset: 0,
        zIndex: 2000,
        bgcolor: "#0b0d12",
        color: "#e8eaf0",
        overflow: "auto",
        p: { xs: 2, md: 5 },
      }}
    >
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 2, mb: 3 }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Chip
            icon={
              <FiberManualRecord
                sx={{
                  color: "#ef4444 !important",
                  animation: "pulse 1.4s infinite",
                  "@keyframes pulse": { "50%": { opacity: 0.3 } },
                }}
              />
            }
            label={
              <span>
                {t("Watching only")} {w.allowedHosts.join(" and ")} · <b style={{ fontFamily: "monospace" }}>{timer}</b>
              </span>
            }
            sx={{ bgcolor: "rgba(239,68,68,.15)", color: "inherit" }}
          />
          <Typography variant="body2" sx={{ opacity: 0.7 }}>
            {t("When you finish, press “Done, I finished” in the Walaa icon.")}
          </Typography>
        </Stack>
        <Button variant="outlined" color="inherit" onClick={() => setHiddenFor(w.startedAt)}>
          {t("Hide")}
        </Button>
      </Stack>
      <Typography variant="h4" sx={{ fontWeight: 700, mb: 4 }}>
        {w.task || t("Watching")}
      </Typography>
      <Box sx={{ display: "grid", gap: 4, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" } }}>
        <Box>
          <Typography variant="h6" sx={{ mb: 2 }}>
            {t("What I can see right now")}
          </Typography>
          <Stack spacing={1.5}>
            {w.allowedHosts.map((h) => (
              <Stack key={h} direction="row" sx={{ ...tile, justifyContent: "space-between", borderColor: "#8b8cf8" }}>
                <b>{h}</b>
                <Chip size="small" label={t("Learning")} sx={{ bgcolor: "#8b8cf833", color: "#c4c5ff" }} />
              </Stack>
            ))}
            <Stack direction="row" sx={{ ...tile, justifyContent: "space-between", opacity: 0.6 }}>
              <b>{t("Other sites and apps")}</b>
              <span>hidden</span>
            </Stack>
            <Stack direction="row" sx={{ ...tile, justifyContent: "space-between", opacity: 0.6 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <LockOutlined fontSize="small" />
                <b>{t("Passwords, cards, bank")}</b>
              </Stack>
              <span>{t("never seen")}</span>
            </Stack>
          </Stack>
        </Box>
        <Box>
          <Typography variant="h6" sx={{ mb: 2 }}>
            {t("Steps I've learned")}
          </Typography>
          {w.steps.length === 0 && (
            <Typography sx={{ opacity: 0.7 }}>
              {t("Do the first step of the task. I'll list each one here as I see it.")}
            </Typography>
          )}
          <Stack component="ol" spacing={1} sx={{ m: 0, p: 0, listStyle: "none" }}>
            {w.steps.map((st, i) => (
              <Stack
                component="li"
                key={i}
                direction="row"
                spacing={1.5}
                sx={{
                  alignItems: "center",
                  p: 1,
                  borderRadius: 1,
                  bgcolor: i === w.steps.length - 1 ? "rgba(139,140,248,.15)" : "transparent",
                }}
              >
                <CheckOutlined fontSize="small" sx={{ color: "#22c55e" }} />
                <span>
                  {st.text}
                  {st.private ? (
                    <Box component="span" sx={{ opacity: 0.6 }}>
                      {t("(private, not saved)")}
                    </Box>
                  ) : st.value ? (
                    <Chip size="small" label={st.value} sx={{ ml: 1, bgcolor: "#8b8cf833", color: "#c4c5ff" }} />
                  ) : null}
                </span>
              </Stack>
            ))}
          </Stack>
        </Box>
      </Box>
    </Box>
  );
}
