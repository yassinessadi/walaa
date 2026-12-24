import CheckBoxRounded from "@mui/icons-material/CheckBoxRounded";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import CancelRounded from "@mui/icons-material/CancelRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import FiberManualRecord from "@mui/icons-material/FiberManualRecord";
import KeyboardRounded from "@mui/icons-material/KeyboardRounded";
import MyLocationRounded from "@mui/icons-material/MyLocationRounded";
import PanToolRounded from "@mui/icons-material/PanToolRounded";
import PauseRounded from "@mui/icons-material/PauseRounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import TabRounded from "@mui/icons-material/TabRounded";
import TouchAppRounded from "@mui/icons-material/TouchAppRounded";
import WebAssetRounded from "@mui/icons-material/WebAssetRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { api, type DesktopStep, type DesktopTeach, type DesktopTrial } from "../api";
import { t, tn } from "../i18n";
import { messageOf, useNotify } from "../notify";

/** 75 → "1:15". */
function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** What a control is, in words: "button", "menu item", "tab"… (as the step remembers it). */
const CONTROLS: Record<string, string> = {
  button: "button",
  "menu item": "menu item",
  tab: "tab",
  "list item": "list item",
  item: "item",
  "check box": "check box",
  option: "option",
  link: "link",
  list: "list",
  slider: "slider",
  field: "field",
  page: "page",
};

/** "a button in Tools", "a tab", "": what a pressed control was and where, so you can follow it. */
function placeOf(s: Pick<DesktopStep, "control" | "section">): string {
  const control = s.control && CONTROLS[s.control] ? t(CONTROLS[s.control]) : "";
  if (control && s.section) return t("{control} in “{section}”", { control, section: s.section });
  if (s.section) return t("in “{section}”", { section: s.section });
  return control;
}

/** One step in plain words, with its icon: "Pressed “Save”", "Typed in Subject". */
function said(s: DesktopStep): { icon: ReactNode; what: string; where?: string; detail?: string } {
  if (s.action === "window")
    return { icon: <WebAssetRounded fontSize="small" />, what: t("The window “{name}” opened", { name: s.name ?? "" }) };
  if (s.action === "hand")
    return { icon: <PanToolRounded fontSize="small" />, what: t("You do this by hand: {note}", { note: s.text ?? "" }) };
  if (s.action === "type")
    return {
      icon: <KeyboardRounded fontSize="small" />,
      what: s.field ? t("Typed in “{field}”", { field: s.field }) : t("Typed the text"),
      detail: s.text,
    };
  const where = placeOf(s) || undefined;
  const name = s.name ?? "";
  const tool = s.control === "button" || s.control === "option"; // Paint's Pencil: a tool you chose, not a box
  if (s.kind === "check" && !tool)
    return { icon: <CheckBoxRounded fontSize="small" />, what: t("Ticked “{name}”", { name }), where };
  if (s.kind === "item" || s.kind === "check" || s.control === "menu item" || s.control === "tab" || s.control === "list item")
    return { icon: <TabRounded fontSize="small" />, what: t("Chose “{name}”", { name }), where };
  return { icon: <TouchAppRounded fontSize="small" />, what: t("Pressed “{name}”", { name }), where };
}

/** The bloc line it is on, in plain words: "Opening calculator", "Pressing “Equals”". */
function doing(line: string | undefined): string {
  if (!line) return t("Starting…");
  const app = /app = "([^"]*)"/.exec(line)?.[1] ?? "";
  if (line.includes("desktop.open")) return t("Opening {app} and waiting for its window", { app });
  const button = /button = "([^"]*)"/.exec(line)?.[1] ?? "";
  if (line.includes("desktop.click")) return t("Pressing “{button}” in {app}", { button, app });
  const field = /field = "([^"]*)"/.exec(line)?.[1];
  if (line.includes("desktop.type"))
    return field ? t("Typing in “{field}” ({app})", { field, app }) : t("Typing the text ({app})", { app });
  if (line.startsWith("ask me")) return t("Waiting for you to do the part by hand");
  if (line.startsWith("tell me")) return t("Finishing");
  return line;
}

/** A step's mark while trying: a spinner, a tick or a cross in place of its number. */
function Mark({ mark, n }: { mark?: DesktopTrial["steps"][number]; n: number }) {
  if (mark === "running") return <CircularProgress size={16} sx={{ mt: 0.4 }} />;
  if (mark === "done") return <CheckCircleRounded fontSize="small" color="success" sx={{ mt: 0.25 }} />;
  if (mark === "failed") return <CancelRounded fontSize="small" color="error" sx={{ mt: 0.25 }} />;
  return <>{n}</>;
}

interface Group {
  app: string;
  window: string;
  steps: { step: DesktopStep; index: number }[];
}

/** Steps in a row that happened in the same app and window go together, so a long task reads as
 * parts: "Notepad · Untitled", then "Notepad · Save As", then "Excel · Book1". */
function grouped(steps: DesktopStep[]): Group[] {
  const out: Group[] = [];
  steps.forEach((step, index) => {
    const window = (step.action === "window" ? step.name : step.window) ?? "";
    const last = out[out.length - 1];
    if (last && last.app === step.app && (!window || last.window === window)) last.steps.push({ step, index });
    else out.push({ app: step.app, window, steps: [{ step, index }] });
  });
  return out;
}

const pulse = {
  "@keyframes walaaBlink": { "50%": { opacity: 0.25 } },
  animation: "walaaBlink 1.2s ease-in-out infinite",
};

/** A step that just came in glows for a moment, so you see Walaa caught it. */
const arrived = {
  "@keyframes walaaArrive": {
    from: { backgroundColor: "rgba(124,77,255,.22)", transform: "translateY(4px)" },
    to: { backgroundColor: "transparent", transform: "none" },
  },
  animation: "walaaArrive .9s ease-out",
};

/** The live view: the server pushes each change; if that isn't possible, it asks every 1.5 s. */
function useTeachState(onError: (err: unknown) => void) {
  const [state, setState] = useState<DesktopTeach | null>(null);
  const [live, setLive] = useState(false);
  const receivedAt = useRef(Date.now());
  const take = useCallback((next: DesktopTeach) => {
    receivedAt.current = Date.now();
    setState((old) => (old && old.version > next.version && old.recording === next.recording ? old : next));
  }, []);

  const load = useCallback(async () => {
    try {
      take(await api.desktopTeach());
    } catch (err) {
      onError(err);
    }
  }, [take, onError]);

  useEffect(() => {
    load();
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(api.desktopTeachLive);
    source.onopen = () => setLive(true);
    source.onmessage = (e) => {
      try {
        take(JSON.parse(e.data) as DesktopTeach);
      } catch {
        /* a half message: the next one has it all */
      }
    };
    source.onerror = () => setLive(false); // the browser tries again by itself
    return () => source.close();
  }, [load, take]);

  // No live line (an old proxy, or it dropped): fall back to asking.
  useEffect(() => {
    if (live || !state?.recording) return;
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, [live, state?.recording, load]);

  return { state, take, live, receivedAt };
}

/** Teach on the desktop: Walaa watches only the apps you allowed, only while you press Record. */
export default function TeachDesktop() {
  const say = useNotify();
  const navigate = useNavigate();
  const onError = useCallback((err: unknown) => say(messageOf(err), true), [say]);
  const { state, take, live, receivedAt } = useTeachState(onError);
  const [busy, setBusy] = useState(false);
  const [hand, setHand] = useState<string | null>(null);
  const [, tick] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(0);

  const recording = !!state?.recording;
  const paused = !!state?.paused;
  const steps = useMemo(() => state?.steps ?? [], [state?.steps]);
  const groups = useMemo(() => grouped(steps), [steps]);
  const typing = state?.typing ?? null;
  const now = state?.now ?? null;
  const trial = state?.trial ?? null;
  const trying = trial?.status === "running" || trial?.status === "starting";

  // The clock moves every second between pushes.
  useEffect(() => {
    if (!recording || paused) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [recording, paused]);

  // Follow the newest step while recording, like a chat.
  useEffect(() => {
    if (recording && (steps.length > seen.current || typing))
      end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    seen.current = steps.length;
  }, [steps.length, typing, recording]);

  async function act(run: () => Promise<DesktopTeach>): Promise<boolean> {
    setBusy(true);
    try {
      take(await run());
      return true;
    } catch (err) {
      onError(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addHand() {
    if (hand?.trim() && (await act(() => api.handDesktopTeach(hand)))) setHand(null);
  }

  const elapsed =
    recording && state?.elapsed != null ? state.elapsed + (paused ? 0 : (Date.now() - receivedAt.current) / 1000) : 0;
  const typed = steps.filter((s) => s.action === "type").length;
  const windows = new Set(steps.map((s) => (s.action === "window" ? s.name : s.window)).filter(Boolean)).size;
  const apps = new Set(steps.map((s) => s.app)).size;

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 900 }}>
      <Box>
        <Typography variant="h4">{t("Teach on the desktop")}</Typography>
        <Typography color="text.secondary">
          {t(
            "Press Record, do the task once in an app you allowed, then press Stop. Each button you press, tool or colour you choose and what you type shows up here as you do it, with where it is in the app. You read the steps, take out what you didn't mean, and it becomes a bloc Walaa can do by itself.",
          )}
        </Typography>
      </Box>

      <Alert severity="info">
        {t("It only watches while you press Record (an hour at most, and never while paused), only in the apps you allowed in")}{" "}
        <Link to="/tools">{t("Tools → desktop")}</Link>.{" "}
        {t(
          "It keeps the names of buttons, fields and windows, never the mouse, the screen or passwords. Drawing or dragging has no name: add it as a step you do by hand. When it does the task later, pressing send, delete or pay still asks you first.",
        )}
      </Alert>

      {state?.error && <Alert severity="warning">{state.error}</Alert>}

      <Paper
        variant="outlined"
        sx={(t) => ({
          p: 2,
          position: "sticky",
          top: 8,
          zIndex: 2,
          borderColor: recording && !paused ? t.palette.error.main : undefined,
          boxShadow: recording && !paused ? `0 0 0 3px ${alpha(t.palette.error.main, 0.12)}` : undefined,
        })}
      >
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
          {recording ? (
            <>
              <Button
                variant="contained"
                color="error"
                startIcon={<StopRounded />}
                disabled={busy}
                onClick={() => act(api.stopDesktopTeach)}
              >
                {t("Stop")}
              </Button>
              <Button
                variant="outlined"
                color="inherit"
                startIcon={paused ? <PlayArrowRounded /> : <PauseRounded />}
                disabled={busy}
                onClick={() => act(() => api.pauseDesktopTeach(!paused))}
              >
                {paused ? t("Resume") : t("Pause")}
              </Button>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <FiberManualRecord
                  fontSize="small"
                  sx={{ color: paused ? "text.disabled" : "error.main", ...(paused ? {} : pulse) }}
                />
                <Typography sx={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                  {paused ? t("Paused") : t("Recording")} · {clock(elapsed)}
                </Typography>
              </Stack>
            </>
          ) : (
            <Button
              variant="contained"
              color="error"
              startIcon={<FiberManualRecord />}
              disabled={busy}
              onClick={() => act(api.startDesktopTeach)}
            >
              {steps.length ? t("Record again") : t("Record")}
            </Button>
          )}
          {(recording || steps.length > 0) && !trying && hand === null && (
            <Tooltip title={t("For what Walaa can't see: drawing, dragging, a part without a name")}>
              <Button color="inherit" startIcon={<PanToolRounded />} disabled={busy} onClick={() => setHand("")}>
                {t("I do this part by hand")}
              </Button>
            </Tooltip>
          )}
          <Box sx={{ flex: 1 }} />
          <Tooltip title={live ? t("Steps show up the moment they happen") : t("Checking every 1.5 seconds")}>
            <Chip
              size="small"
              variant="outlined"
              color={live ? "success" : "default"}
              label={live ? t("Live") : t("Not live")}
              icon={<FiberManualRecord sx={{ fontSize: "10px !important" }} />}
            />
          </Tooltip>
          {steps.length > 0 && !recording && (
            <Button color="inherit" disabled={busy} onClick={() => act(api.forgetDesktopTeach)}>
              {t("Forget it")}
            </Button>
          )}
        </Stack>
        {hand !== null && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, alignItems: "flex-start", flexWrap: "wrap", rowGap: 1 }}>
            <TextField
              size="small"
              autoFocus
              value={hand}
              onChange={(e) => setHand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addHand();
                if (e.key === "Escape") setHand(null);
              }}
              placeholder={t("What you do, like: draw the logo in the corner")}
              helperText={t("When the bloc runs, it stops here and asks you to do it, then goes on when you answer yes.")}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              sx={{ flex: 1, minWidth: 260 }}
            />
            <Button variant="contained" disabled={busy || !hand.trim()} onClick={addHand}>
              {t("Add the step")}
            </Button>
            <Button color="inherit" onClick={() => setHand(null)}>
              {t("Cancel")}
            </Button>
          </Stack>
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: "wrap", rowGap: 1, alignItems: "center" }}>
          <Typography variant="body2" color="text.secondary">
            {t("Watching:")}
          </Typography>
          {(state?.apps ?? []).length ? (
            (state?.apps ?? []).map((a) => <Chip key={a} size="small" label={a} />)
          ) : (
            <Typography variant="body2" color="text.secondary">
              {t("the apps you allow in")} <Link to="/tools">{t("Tools → desktop")}</Link>
            </Typography>
          )}
          {steps.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ ml: "auto !important" }}>
              {tn(steps.length, "{n} step", "{n} steps")} · {t("{n} typed", { n: typed })} · {tn(apps, "{n} app", "{n} apps")}
              {windows ? ` · ${tn(windows, "{n} window", "{n} windows")}` : ""}
            </Typography>
          )}
        </Stack>
        {recording && !paused && (
          <Stack
            direction="row"
            spacing={1}
            sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: "divider", alignItems: "center", minWidth: 0 }}
          >
            <MyLocationRounded
              fontSize="small"
              color={now && !now.away ? "primary" : "disabled"}
              sx={now && !now.away ? pulse : undefined}
            />
            {now?.away ? (
              <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                {t("Last in {app}: you are in another app now, and nothing there is seen.", { app: now.app })}
              </Typography>
            ) : now ? (
              <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
                <strong>{t("You are in {app}", { app: now.app })}</strong>
                {now.window ? ` · ${now.window}` : ""}
                {now.on ? (
                  <Typography component="span" variant="body2" color="text.secondary">
                    {" · "}
                    {now.control && CONTROLS[now.control]
                      ? t("on the {control} “{name}”", { control: t(CONTROLS[now.control]), name: now.on })
                      : t("on “{name}”", { name: now.on })}
                  </Typography>
                ) : null}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {t("Not in an app you allowed: nothing there is seen. Switch to one of them.")}
              </Typography>
            )}
          </Stack>
        )}
      </Paper>

      {trial && !recording && (
        <Alert
          severity={trial.status === "done" ? "success" : trial.status === "failed" ? "error" : trial.asks ? "warning" : "info"}
          icon={trying ? <CircularProgress size={20} /> : undefined}
          action={
            trying ? (
              <Button color="inherit" size="small" disabled={busy} onClick={() => act(api.stopTryDesktopTeach)}>
                {t("Stop")}
              </Button>
            ) : undefined
          }
        >
          {trying && (
            <>
              <strong>{t("Trying it:")} </strong>
              {trial.asks ? (
                <>
                  {t("waiting for your OK: “{asks}”. Answer it in", { asks: trial.asks })}{" "}
                  <Link to="/waiting">{t("Needs you")}</Link>.
                </>
              ) : (
                doing(trial.doing)
              )}
            </>
          )}
          {trial.status === "done" && t("It did every step by itself. Open it as a bloc to keep it.")}
          {trial.status === "failed" && (
            <>
              <strong>{t("It stopped at the step marked ✗:")} </strong>
              {(trial.error ?? "").replace(/^line \d+: /, "")}.{" "}
              {t(
                "Take that step out or record it again; if a name changed, setting up an AI in Settings lets it find the closest button.",
              )}
            </>
          )}
          {trial.status === "stopped" && t("You stopped it.")}
          {trial.status === "waiting" && t("Nobody answered its question in time.")}
        </Alert>
      )}

      {steps.length === 0 && !typing ? (
        <Paper variant="outlined" sx={{ p: 4, textAlign: "center", borderStyle: "dashed" }}>
          <Typography variant="h6" sx={{ mb: 0.5 }}>
            {recording ? (paused ? t("Paused: nothing is being watched") : t("Watching… do the task now")) : t("Nothing yet")}
          </Typography>
          <Typography color="text.secondary">
            {recording
              ? t(
                  "Switch to the app and work as usual. Each button you press, tool or colour you choose and field you type in appears here. Opening a file or a video, play and pause are buttons too.",
                )
              : t("Press Record, then do the task once in one of your allowed apps.")}
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={1.5}>
          {groups.map((g, gi) => (
            <Paper key={`${gi}-${g.steps[0].index}`} variant="outlined" sx={{ overflow: "hidden" }}>
              <Stack
                direction="row"
                spacing={1.25}
                sx={{ px: 2, py: 1, alignItems: "center", bgcolor: "action.hover", borderBottom: 1, borderColor: "divider" }}
              >
                <Avatar sx={{ width: 26, height: 26, fontSize: 13, bgcolor: "primary.main" }}>
                  {(g.app || "?").slice(0, 1).toUpperCase()}
                </Avatar>
                <Typography sx={{ fontWeight: 600 }}>{g.app}</Typography>
                {g.window && (
                  <Typography color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                    · {g.window}
                  </Typography>
                )}
              </Stack>
              <Box>
                {g.steps.map(({ step, index }) => {
                  const { icon, what, where, detail } = said(step);
                  const fresh = recording && index === steps.length - 1;
                  const mark = trial?.steps[index];
                  return (
                    <Stack
                      key={`${index}-${step.at ?? ""}`}
                      direction="row"
                      spacing={1.5}
                      sx={{
                        px: 2,
                        py: 1,
                        alignItems: "flex-start",
                        borderTop: 1,
                        borderColor: "divider",
                        "&:first-of-type": { borderTop: 0 },
                        ...(fresh ? arrived : {}),
                        ...(mark === "running" ? { bgcolor: (t) => alpha(t.palette.primary.main, 0.1) } : {}),
                        ...(mark === "failed" ? { bgcolor: (t) => alpha(t.palette.error.main, 0.1) } : {}),
                        transition: "background-color .3s",
                      }}
                    >
                      <Typography
                        color="text.secondary"
                        sx={{ width: 26, textAlign: "right", fontVariantNumeric: "tabular-nums", pt: 0.25, flexShrink: 0 }}
                      >
                        <Mark mark={mark} n={index + 1} />
                      </Typography>
                      <Box
                        sx={{
                          color:
                            step.action === "window"
                              ? "text.secondary"
                              : step.action === "hand"
                                ? "warning.main"
                                : "primary.main",
                          pt: 0.25,
                          display: "flex",
                        }}
                      >
                        {icon}
                      </Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography
                          sx={{ fontStyle: step.action === "window" ? "italic" : undefined }}
                          color={step.action === "window" ? "text.secondary" : undefined}
                        >
                          {what}
                          {where && (
                            <Typography component="span" variant="body2" color="text.secondary">
                              {" · "}
                              {where}
                            </Typography>
                          )}
                        </Typography>
                        {detail !== undefined && (
                          <Box
                            sx={{
                              mt: 0.5,
                              px: 1.25,
                              py: 0.75,
                              borderRadius: 1,
                              bgcolor: "action.hover",
                              fontFamily: "monospace",
                              fontSize: 13,
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                              maxHeight: 140,
                              overflow: "auto",
                            }}
                          >
                            {detail || t("(left empty)")}
                          </Box>
                        )}
                      </Box>
                      {step.at != null && (
                        <Typography variant="caption" color="text.secondary" sx={{ pt: 0.5, fontVariantNumeric: "tabular-nums" }}>
                          {clock(step.at)}
                        </Typography>
                      )}
                      {!recording && !trying && (
                        <IconButton
                          size="small"
                          aria-label={t("Remove step {n}", { n: index + 1 })}
                          disabled={busy}
                          onClick={() => act(() => api.removeDesktopStep(index))}
                        >
                          <CloseRounded fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  );
                })}
              </Box>
            </Paper>
          ))}

          {typing && (
            <Paper variant="outlined" sx={{ px: 2, py: 1.25, borderStyle: "dashed", borderColor: "primary.main" }}>
              <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                <KeyboardRounded fontSize="small" sx={{ color: "primary.main", mt: 0.25, ...pulse }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography>
                    {typing.field ? t("Typing in “{field}”", { field: typing.field }) : t("Typing the text")}{" "}
                    <Typography component="span" color="text.secondary">
                      ({typing.app}
                      {typing.window ? ` · ${typing.window}` : ""})
                    </Typography>
                  </Typography>
                  <Box
                    sx={{
                      mt: 0.5,
                      fontFamily: "monospace",
                      fontSize: 13,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      maxHeight: 140,
                      overflow: "auto",
                    }}
                  >
                    {typing.text}
                    <Box component="span" sx={{ borderRight: 2, borderColor: "primary.main", ml: 0.25, ...pulse }} />
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                    {t("Becomes a step when you leave the field or press a button.")}
                  </Typography>
                </Box>
              </Stack>
            </Paper>
          )}
          <div ref={end} />
        </Stack>
      )}

      {state?.bloc && !recording && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
            <Box sx={{ flex: 1, minWidth: 220 }}>
              <Typography sx={{ fontWeight: 600 }}>{t("Ready to become a bloc")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t(
                  "Try it here to watch Walaa do each step again, lit up as it goes. What you typed becomes an input you can change each run; windows that opened stay as notes; a part by hand asks you to do it.",
                )}
              </Typography>
            </Box>
            <Button
              variant="outlined"
              startIcon={<PlayArrowRounded />}
              disabled={busy || trying}
              onClick={() => act(api.tryDesktopTeach)}
            >
              {trial ? t("Try it again") : t("Try it here")}
            </Button>
            <Button variant="contained" onClick={() => navigate("/editor", { state: { draft: state.bloc } })}>
              {t("Open as a bloc →")}
            </Button>
          </Stack>
          <Accordion disableGutters elevation={0} sx={{ mt: 1.5, "&:before": { display: "none" }, bgcolor: "transparent" }}>
            <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ px: 0 }}>
              <Typography variant="body2">{t("Show the bloc")}</Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ px: 0 }}>
              <Box
                component="pre"
                sx={{ m: 0, p: 1.5, borderRadius: 1, bgcolor: "action.hover", fontSize: 13, overflow: "auto", maxHeight: 360 }}
              >
                {state.bloc}
              </Box>
            </AccordionDetails>
          </Accordion>
        </Paper>
      )}
    </Stack>
  );
}
