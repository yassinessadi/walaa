import PanToolOutlined from "@mui/icons-material/PanToolOutlined";
import StopCircleOutlined from "@mui/icons-material/StopCircleOutlined";
import { Box, Button, Chip, CircularProgress, Collapse, LinearProgress, Link, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api } from "../../api";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";

type Active = { skill: string; source: string; lines: string[]; startedAt: string };

/** What the run's lines say: the step it's on, the total, and whether it waits for you. */
export function readLines(lines: string[]) {
  let step = 0;
  let total = 0;
  let done = 0;
  for (const line of lines) {
    const m = line.match(/(\d+)\/(\d+)/);
    if (m) {
      step = Number(m[1]);
      total = Number(m[2]);
      if (/^\s*[✓↷📖]/u.test(line)) done = Math.max(done, step);
    }
  }
  const last = [...lines].reverse().find((l) => l.trim() && !/^\s*◉/.test(l)) ?? "";
  const waiting = /^\s*(🖐|⏸)/.test(last);
  const inChrome = lines.some((l) => /in your Chrome/.test(l));
  // "🖐 2/7 I couldn't find it…: do it in the Chrome tab, then answer in Walaa." → the words only
  const now = last
    .replace(/^\s*[^\p{L}\p{N}“"]+/u, "")
    .replace(/^\d+\/\d+\s*/, "")
    .trim();
  return { step, total, done, waiting, inChrome, now };
}

function clock(since: string, now: number) {
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The skill running now: where it is, what it waits for, and Stop. */
export default function LiveRun({ name, tick }: { name: string; tick: number }) {
  const say = useNotify();
  const [run, setRun] = useState<Active | null>(null);
  const [now, setNow] = useState(Date.now());
  const [details, setDetails] = useState(false);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    let stop = false;
    const look = async () => {
      try {
        const r = await api.activeRun();
        if (!stop) setRun(r && r.skill === name ? r : null);
      } catch {
        if (!stop) setRun(null);
      }
    };
    void look();
    const timer = window.setInterval(look, 1500);
    const second = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      window.clearInterval(timer);
      window.clearInterval(second);
    };
  }, [name, tick]);

  useEffect(() => {
    if (!run) setStopping(false);
  }, [run]);

  if (!run) return null;
  const r = readLines(run.lines);
  const color = r.waiting ? "warning" : "info";

  async function stop() {
    setStopping(true);
    try {
      await api.stopRun();
      say(t("Stopping the run…"));
    } catch (err) {
      setStopping(false);
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2, borderColor: `${color}.main`, borderWidth: 2 }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        {r.waiting ? <PanToolOutlined color="warning" /> : <CircularProgress size={20} />}
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          {stopping ? t("Stopping…") : r.waiting ? t("Waiting for you") : t("Running now")}
        </Typography>
        {r.total > 0 && <Chip size="small" label={t("Step {n} of {total}", { n: r.step, total: r.total })} />}
        {r.inChrome && <Chip size="small" variant="outlined" label={t("in your Chrome")} />}
        {run.source === "schedule" && <Chip size="small" variant="outlined" label={t("on schedule")} />}
        <Typography variant="body2" color="text.secondary" sx={{ fontFamily: "monospace" }}>
          {clock(run.startedAt, now)}
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        {r.waiting && (
          <Button variant="contained" color="warning" component={RouterLink} to="/waiting">
            {t("Answer in Needs you")}
          </Button>
        )}
        <Button
          variant="outlined"
          color="error"
          startIcon={<StopCircleOutlined />}
          disabled={stopping}
          onClick={() => void stop()}
        >
          {t("Stop")}
        </Button>
      </Stack>
      {r.total > 0 && (
        <LinearProgress
          variant="determinate"
          color={color}
          value={(Math.max(r.done, r.step - 1) / r.total) * 100}
          sx={{ mt: 1.5, height: 6, borderRadius: 3 }}
        />
      )}
      <Typography variant="body1" sx={{ mt: 1.5 }} dir="auto">
        {r.now || t("Starting…")}
      </Typography>
      {r.waiting && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {r.inChrome
            ? t("Do it in the Walaa tab in Chrome, then press “I did it” in Needs you. Or Stop.")
            : t("Do it in Walaa's browser window, then press “I did it” in Needs you. Or Stop.")}
        </Typography>
      )}
      <Link component="button" type="button" variant="caption" onClick={() => setDetails(!details)} sx={{ mt: 1 }}>
        {details ? t("Hide details") : t("Details")}
      </Link>
      <Collapse in={details}>
        <Box
          component="pre"
          sx={{
            m: 0,
            mt: 1,
            p: 1,
            bgcolor: "action.hover",
            borderRadius: 1,
            fontSize: 12,
            whiteSpace: "pre-wrap",
            maxHeight: 200,
            overflow: "auto",
          }}
          dir="auto"
        >
          {run.lines.slice(-12).join("\n")}
        </Box>
      </Collapse>
    </Paper>
  );
}
