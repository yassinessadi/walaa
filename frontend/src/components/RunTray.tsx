// The bar at the top of every page: what is running now (and what it waits on), what just ended
// and where its outputs went. A run never needs you on its page: when one ends, a notice says
// how it went with links to what it made, wherever you are in the app.
import PlayCircleOutlineRounded from "@mui/icons-material/PlayCircleOutlineRounded";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Popover,
  Portal,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type RunNow } from "../api";
import { grouped, OutputLink } from "../editor/Outputs";
import { t as tr } from "../i18n";

const TOAST_MS = 7000; // how long a run's notice stays in the corner
const SEEN = "walaa:runs-seen"; // runs whose end you were told about (so a reload doesn't tell you again)
type Ended = RunNow["ended"][number];

function seen(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(SEEN) ?? "[]") as string[];
  } catch {
    return [];
  }
}

const openRun = (bloc: string, id: string) =>
  bloc.startsWith("agent-")
    ? `/agents/${bloc.slice(6)}`
    : `/editor?bloc=${encodeURIComponent(bloc)}&run=${encodeURIComponent(id)}`;

const STATUS: Record<string, "success" | "error" | "warning" | "info"> = {
  done: "success",
  failed: "error",
  stopped: "warning",
};

export default function RunTray() {
  const [now, setNow] = useState<RunNow>({ running: [], ended: [] });
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [toasts, setToasts] = useState<Ended[]>([]);
  const first = useRef(true);
  const running = useRef(0);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const n = await api.runsNow();
          if (!alive) return;
          setNow(n);
          running.current = n.running.length;
          const known = seen();
          // the first look only remembers what had already ended: you are told about new ends only
          const fresh = first.current ? [] : n.ended.filter((e) => !known.includes(e.id));
          sessionStorage.setItem(SEEN, JSON.stringify([...new Set([...known, ...n.ended.map((e) => e.id)])].slice(-100)));
          first.current = false;
          if (fresh.length) setToasts((t) => [...t, ...fresh].slice(-3));
        } catch {
          // signed out or the server is restarting: try again later
        }
      }
      // look again soon while something runs, less often when nothing does
      if (alive) timer = window.setTimeout(tick, running.current ? 1500 : 4000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  const close = (id: string) => setToasts((all) => all.filter((x) => x.id !== id));
  // every notice goes away by itself after 7 seconds (not while the mouse is on it); a failed run
  // stays in the list at the top, under "Ended in the last 15 minutes"
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    if (!toasts.length || hovered) return;
    const timer = setTimeout(() => setToasts((all) => all.slice(1)), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toasts, hovered]);

  const waiting = now.running.filter((r) => r.waiting).length;
  const busy = now.running.length > 0;
  return (
    <>
      {(busy || now.ended.length > 0) && (
        <Chip
          size="small"
          clickable
          onClick={(e) => setAnchor(e.currentTarget)}
          color={waiting ? "warning" : busy ? "info" : "default"}
          variant={busy ? "filled" : "outlined"}
          icon={
            busy ? <CircularProgress size={12} color="inherit" sx={{ ml: "6px !important" }} /> : <PlayCircleOutlineRounded />
          }
          label={
            busy
              ? `${now.running.length} running${waiting ? tr(" · {waiting} waiting for you", { waiting: waiting }) : ""}`
              : tr("Runs")
          }
          sx={{ mr: 1 }}
          aria-label={tr("What is running")}
        />
      )}
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { width: 380, maxHeight: 480, p: 1.5 } } }}
      >
        {now.running.map((r) => (
          <Box key={r.id} sx={{ mb: 1.5 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <CircularProgress size={14} />
              <Typography sx={{ fontWeight: 600, flex: 1 }} noWrap>
                {r.bloc}
              </Typography>
              <Button size="small" component={RouterLink} to={openRun(r.bloc, r.id)} onClick={() => setAnchor(null)}>
                {tr("Open")}
              </Button>
            </Stack>
            {r.waiting ? (
              <Alert severity="warning" sx={{ py: 0, mt: 0.5 }}>
                <span dir="auto">{r.waiting.question}?</span>{" "}
                <RouterLink to="/waiting" onClick={() => setAnchor(null)}>
                  {tr("Answer")}
                </RouterLink>
              </Alert>
            ) : (
              <Typography variant="caption" color="text.secondary" dir="auto" component="div" noWrap>
                {r.line ? `line ${r.line} · ` : ""}
                {r.last}
              </Typography>
            )}
            <Stack spacing={0.25} sx={{ mt: 0.5 }}>
              {grouped(r.outputs).map((o, i) => (
                <OutputLink key={i} o={o} />
              ))}
            </Stack>
          </Box>
        ))}
        {now.running.length > 0 && now.ended.length > 0 && <Divider sx={{ my: 1 }} />}
        {now.ended.length > 0 && (
          <Typography variant="overline" color="text.secondary">
            {tr("Ended in the last 15 minutes")}
          </Typography>
        )}
        {now.ended.map((r) => (
          <Box key={r.id} sx={{ mb: 1.25 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Chip size="small" color={STATUS[r.status] ?? "default"} label={r.status} />
              <Typography sx={{ fontWeight: 600, flex: 1 }} noWrap>
                {r.bloc}
              </Typography>
              <Button size="small" component={RouterLink} to={openRun(r.bloc, r.id)} onClick={() => setAnchor(null)}>
                {tr("Open")}
              </Button>
            </Stack>
            {(r.error || r.result) && (
              <Typography variant="caption" color={r.error ? "error" : "text.secondary"} dir="auto" component="div" noWrap>
                {r.error || r.result}
              </Typography>
            )}
            <Stack spacing={0.25}>
              {grouped(r.outputs).map((o, i) => (
                <OutputLink key={i} o={o} />
              ))}
            </Stack>
          </Box>
        ))}
      </Popover>
      {/* outside the top bar (its blur would hold them inside it): the corner of the window */}
      <Portal>
        <Stack
          spacing={1}
          sx={{ position: "fixed", right: 16, bottom: 16, zIndex: 1400, width: 400, maxWidth: "calc(100vw - 32px)" }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {toasts.map((t) => (
            <Alert
              key={t.id}
              severity={STATUS[t.status] ?? "info"}
              variant="outlined"
              sx={{ bgcolor: "background.paper", boxShadow: 6 }}
              onClose={() => close(t.id)}
              action={
                <Button size="small" component={RouterLink} to={openRun(t.bloc, t.id)} onClick={() => close(t.id)}>
                  {tr("Open")}
                </Button>
              }
            >
              <AlertTitle sx={{ mb: 0 }}>
                {t.bloc}: {t.status}
              </AlertTitle>
              {(t.error || t.result) && (
                <Typography
                  variant="body2"
                  dir="auto"
                  sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
                >
                  {t.error || t.result}
                </Typography>
              )}
              {t.outputs.length > 0 && (
                <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                  {grouped(t.outputs)
                    .slice(-4)
                    .map((o, i) => (
                      <OutputLink key={i} o={o} />
                    ))}
                </Stack>
              )}
            </Alert>
          ))}
        </Stack>
      </Portal>
    </>
  );
}
