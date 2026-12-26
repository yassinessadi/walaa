import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import ScheduleOutlined from "@mui/icons-material/ScheduleOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import { Alert, Box, Button, Chip, CircularProgress, IconButton, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type BlocInfo, type Schedule, type SkillSummary } from "../api";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { cronText, nextText, when } from "../words";
import { t } from "../i18n";

interface Row {
  key: string;
  kind: "skill" | "bloc";
  title: string;
  how: string;
  next: string | null;
  last?: string | null;
  lastStatus?: string | null;
  to: string;
  schedule?: Schedule;
}

/** Everything that runs by itself: skills on a schedule and blocs with a "when", in the order they run next. */
export default function Automations() {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [running, setRunning] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, b, k] = await Promise.all([api.schedules(), api.blocs(), api.skillList()]);
      const skills = new Map<string, SkillSummary>(k.map((x) => [x.name, x]));
      const blocs: BlocInfo[] = Array.isArray(b) ? b : b.blocs;
      setRunning(s.running);
      const out: Row[] = [
        ...s.schedules.map((e): Row => {
          const sk = skills.get(e.skill);
          return {
            key: `s:${e.id}`,
            kind: "skill",
            title: sk?.task ?? e.skill,
            how: cronText(e.cron),
            next: e.nextRun,
            last: sk?.record.lastAt,
            lastStatus: sk?.record.lastStatus,
            to: `/skills/${encodeURIComponent(e.skill)}`,
            schedule: e,
          };
        }),
        ...blocs
          .filter((x) => x.cron)
          .map((x): Row => ({
            key: `b:${x.name}`,
            kind: "bloc",
            title: x.title || x.name,
            how: x.when ?? cronText(x.cron ?? ""),
            next: x.nextRun ?? null,
            last: x.lastRun?.startedAt,
            lastStatus: x.lastRun?.status,
            to: `/editor?bloc=${encodeURIComponent(x.name)}`,
          })),
      ];
      out.sort((a, z) => (a.next ?? "9").localeCompare(z.next ?? "9"));
      setRows(out);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Alert severity="error">{error}</Alert>;
  return (
    <Stack spacing={3} sx={{ maxWidth: 1100 }}>
      {dialog}
      <Paper
        variant="outlined"
        sx={{
          p: { xs: 2.5, md: 3.5 },
          background: (t) =>
            `linear-gradient(135deg, color-mix(in srgb, ${t.palette.success.main} 12%, transparent), transparent 60%)`,
        }}
      >
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          {t("Automations")}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 760 }}>
          {t("What Walaa does by itself, and when. A risky step still waits for your yes (here, in Needs you or in Telegram).")}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button variant="contained" disableElevation component={RouterLink} to="/skills" startIcon={<SchoolOutlined />}>
            {t("Schedule a skill")}
          </Button>
          <Button variant="outlined" component={RouterLink} to="/editor" startIcon={<AccountTreeOutlined />}>
            {t("Make a bloc that runs by itself")}
          </Button>
        </Stack>
      </Paper>
      {!running && (
        <Alert severity="warning">
          {t(
            "The scheduler is off on this server (WALAA_SCHEDULER=0 or --no-scheduler): nothing below runs by itself until it is on.",
          )}
        </Alert>
      )}
      {!rows ? (
        <CircularProgress />
      ) : rows.length ? (
        <Stack spacing={1.25}>
          {rows.map((r) => (
            <Paper
              key={r.key}
              variant="outlined"
              sx={{ p: 2, display: "flex", gap: 2, alignItems: "center", flexWrap: { xs: "wrap", sm: "nowrap" } }}
            >
              <Box
                sx={{
                  width: 44,
                  height: 44,
                  borderRadius: 2.5,
                  display: "grid",
                  placeItems: "center",
                  flexShrink: 0,
                  color: r.kind === "skill" ? "primary.main" : "secondary.main",
                  bgcolor: "action.hover",
                }}
              >
                {r.kind === "skill" ? <SchoolOutlined /> : <AccountTreeOutlined />}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography
                  component={RouterLink}
                  to={r.to}
                  sx={{
                    fontWeight: 700,
                    color: "text.primary",
                    textDecoration: "none",
                    "&:hover": { textDecoration: "underline" },
                  }}
                  noWrap
                >
                  {r.title}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.5, flexWrap: "wrap", rowGap: 0.5 }}>
                  <Chip size="small" icon={<ScheduleOutlined />} label={r.how} variant="outlined" />
                  <Chip size="small" label={r.kind === "skill" ? t("Skill") : t("Bloc")} />
                  {r.last && (
                    <Typography variant="caption" color={r.lastStatus === "failed" ? "error" : "text.secondary"}>
                      last: {r.lastStatus ?? "ran"} {when(r.last)}
                    </Typography>
                  )}
                  {r.schedule?.lastRun?.status === "missed" && (
                    <Typography variant="caption" color="warning.main">
                      {t("Skipped {when}: the computer was off", { when: when(r.schedule.lastRun.at) })}
                    </Typography>
                  )}
                </Stack>
              </Box>
              <Box sx={{ textAlign: "right", minWidth: 120 }}>
                <Typography variant="caption" color="text.secondary">
                  next
                </Typography>
                <Typography sx={{ fontWeight: 700 }}>{r.next ? nextText(r.next) : "—"}</Typography>
              </Box>
              {r.schedule ? (
                <Tooltip title={t("Stop this schedule")}>
                  <IconButton
                    onClick={() =>
                      ask({
                        title: t("Stop this schedule?"),
                        text: t("“{name}” won't run {how} any more. The skill stays.", { name: r.title, how: r.how }),
                        label: t("Stop it"),
                        onYes: async () => {
                          try {
                            await api.removeSchedule(r.schedule!.id);
                            say(t("Schedule stopped."));
                            void load();
                          } catch (err) {
                            say(messageOf(err), true);
                          }
                        },
                      })
                    }
                  >
                    <DeleteOutlineOutlined />
                  </IconButton>
                </Tooltip>
              ) : (
                <Tooltip title={t("Change its “when” in the editor (Start)")}>
                  <Button size="small" component={RouterLink} to={r.to}>
                    {t("Open")}
                  </Button>
                </Tooltip>
              )}
            </Paper>
          ))}
        </Stack>
      ) : (
        <Paper variant="outlined" sx={{ p: 5, textAlign: "center", borderStyle: "dashed" }}>
          <ScheduleOutlined sx={{ fontSize: 40, color: "text.disabled" }} />
          <Typography sx={{ fontWeight: 600, mt: 1 }}>{t("Nothing runs by itself yet")}</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t("Put a skill on a schedule from its page, or give a bloc a “when” (every morning at 9, weekdays at 8…).")}
          </Typography>
          <Button variant="contained" component={RouterLink} to="/skills" startIcon={<AddRounded />}>
            {t("Schedule a skill")}
          </Button>
        </Paper>
      )}
    </Stack>
  );
}
