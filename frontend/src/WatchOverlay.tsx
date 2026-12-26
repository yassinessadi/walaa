import CheckOutlined from "@mui/icons-material/CheckOutlined";
import FiberManualRecord from "@mui/icons-material/FiberManualRecord";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type WatchSession } from "./api";
import { toExtension } from "./extension";
import { t } from "./i18n";

/** While the extension records, the whole app turns dark and says exactly what is being watched. */
export default function WatchOverlay() {
  const [w, setW] = useState<WatchSession | null>(null);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);

  // Walaa may have missed the extension's stop (it couldn't reach Walaa then): ask the extension
  // itself, and close this screen when it isn't watching any more.
  const watching = !!w;
  useEffect(() => {
    if (!watching) return;
    let stop = false;
    const check = async () => {
      try {
        const e = await api.extension();
        if (!e.connected || !e.id) return;
        const r = await toExtension<{ ok: boolean; watching: boolean }>(e.id, { kind: "walaa-watch-status" });
        if (!stop && r?.ok && !r.watching) {
          await api.clearWatch().catch(() => {});
          setW((now) => {
            if (now) setHiddenFor(now.startedAt); // even if Walaa still remembers it
            return null;
          });
        }
      } catch {
        // an older extension or Chrome not reachable: trust what Walaa was told
      }
    };
    void check();
    const timer = window.setInterval(check, 10000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [watching]);

  /** Done (keep what was shown) or stop without saving: asked of the extension itself. */
  async function finish(keep: boolean) {
    setBusy(true);
    setSaid("");
    try {
      const e = await api.extension();
      if (!e.connected || !e.id) throw new Error("not connected");
      const r = await toExtension<{ ok: boolean; error?: string; saved?: { steps: number } | null }>(e.id, {
        kind: keep ? "walaa-watch-done" : "walaa-watch-discard",
      });
      if (!r?.ok) {
        setSaid(t(r?.error || "The extension couldn't stop."));
        return;
      }
      await api.clearWatch().catch(() => {});
      setW(null);
    } catch {
      // an older extension, or Chrome isn't reachable from here: close this screen, say where to stop it
      await api.clearWatch().catch(() => {});
      setSaid(t("I couldn't reach the extension. In Chrome, click the Walaa icon → “Throw this away” (or Done)."));
      setHiddenFor(w?.startedAt ?? null);
    } finally {
      setBusy(false);
    }
  }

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

  if (!w || hiddenFor === w.startedAt || w.lesson)
    return said ? (
      <Alert
        severity="info"
        onClose={() => setSaid("")}
        sx={{ position: "fixed", bottom: 16, insetInlineStart: 16, zIndex: 2000 }}
      >
        {said}
      </Alert>
    ) : null;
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
                {w.paused ? t("Paused: nothing is recorded on") : t("Watching only")} {w.allowedHosts.join(" and ")} ·{" "}
                <b style={{ fontFamily: "monospace" }}>{timer}</b>
              </span>
            }
            sx={{ bgcolor: "rgba(239,68,68,.15)", color: "inherit" }}
          />
          <Typography variant="body2" sx={{ opacity: 0.7 }}>
            {t("When you finish, press “Done, I finished” here or in the Walaa icon.")}
          </Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button variant="contained" color="success" disabled={busy} onClick={() => void finish(true)}>
            {t("Done, I finished")}
          </Button>
          <Button variant="outlined" color="error" disabled={busy} onClick={() => void finish(false)}>
            {t("Stop without saving")}
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => setHiddenFor(w.startedAt)}>
            {t("Hide")}
          </Button>
        </Stack>
      </Stack>
      {said && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setSaid("")}>
          {said}
        </Alert>
      )}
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
