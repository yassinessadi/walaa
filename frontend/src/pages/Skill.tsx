import ArrowBackOutlined from "@mui/icons-material/ArrowBackOutlined";
import PlayArrowOutlined from "@mui/icons-material/PlayArrowOutlined";
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type Health, type RunStats, type Schedule, type Skill as SkillData } from "../api";
import { messageOf, useNotify } from "../notify";
import { plural } from "../words";
import { AiChanges, EditInWords, ExtendCard, ScheduleCard, TimeCard, TrackRecord } from "./skill/Cards";
import DeleteSkillsDialog from "./skill/DeleteSkillsDialog";
import RunDialog from "./skill/RunDialog";
import { BatchCard } from "./skill/Batch";
import { LessonsCard, TeachMoreCard } from "./skill/Lessons";
import StepsCard from "./skill/StepsCard";
import { t } from "../i18n";

/** The line a running skill shows while it works (polled while this page is open). */
function LiveRun({ name, tick }: { name: string; tick: number }) {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const look = async () => {
      try {
        const run = await api.activeRun();
        if (!stop) setLine(run && run.skill === name ? (run.lines.at(-1) ?? t("Starting…")) : null);
      } catch {
        if (!stop) setLine(null);
      }
    };
    void look();
    const timer = window.setInterval(look, 1500);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [name, tick]);
  if (!line) return null;
  return (
    <Alert severity="info" icon={<CircularProgress size={18} />} action={<Button href="/app/">{t("Watch")}</Button>}>
      {t("Running now:")} {line}
    </Alert>
  );
}

/** One skill: test it, schedule it, change it. */
export default function Skill() {
  const { name = "" } = useParams();
  const navigate = useNavigate();
  const say = useNotify();
  const [skill, setSkill] = useState<SkillData | null>(null);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const [s, st, sch, h] = await Promise.all([api.skill(name), api.skillStats(name), api.schedules(), api.health()]);
      setSkill(s);
      setStats(st);
      setSchedules(sch.schedules);
      setHealth(h);
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, [name]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <Button component={Link} to="/skills" startIcon={<ArrowBackOutlined />} sx={{ alignSelf: "flex-start" }}>
      {t("Skills")}
    </Button>
  );
  if (error)
    return (
      <Stack spacing={2}>
        {back}
        <Alert severity="error">{error}</Alert>
      </Stack>
    );
  if (!skill || !stats) return <CircularProgress />;

  const ready = (skill.learnedFrom ?? 0) >= 2 && !(skill.warnings ?? []).length;
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1100 }}>
      {back}
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 2 }}>
        <Box>
          <Typography variant="h5" gutterBottom>
            {skill.task}
          </Typography>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5 }}>
            <Chip
              size="small"
              color={ready ? "success" : "warning"}
              label={ready ? t("Ready") : t("Learning · show me once more")}
            />
            <Chip
              size="small"
              variant="outlined"
              label={t("learned from {plural}", { plural: plural(skill.learnedFrom || 1, "recording") })}
            />
            <Chip size="small" variant="outlined" label={skill.name} sx={{ fontFamily: "monospace" }} />
          </Stack>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button color="error" onClick={() => setDeleting(true)}>
            {t("Delete")}
          </Button>
          <Button variant="contained" startIcon={<PlayArrowOutlined />} onClick={() => setRunning(true)}>
            {t("Test run")}
          </Button>
        </Stack>
      </Stack>
      <LiveRun name={skill.name} tick={tick} />
      <TrackRecord skill={skill} stats={stats} onCleared={load} />
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2}>
          <LessonsCard skill={skill} onKept={setSkill} />
          <StepsCard skill={skill} onChanged={setSkill} />
          <BatchCard skill={skill} />
          <AiChanges skill={skill} />
        </Stack>
        <Stack spacing={2}>
          <TeachMoreCard skill={skill} />
          <ScheduleCard skill={skill} schedules={schedules} onChanged={load} />
          <EditInWords skill={skill} health={health} onChanged={setSkill} />
          <ExtendCard skill={skill} />
          <TimeCard skill={skill} />
        </Stack>
      </Box>
      <RunDialog skill={skill} open={running} onClose={() => setRunning(false)} onStarted={() => setTick((t) => t + 1)} />
      <DeleteSkillsDialog
        open={deleting}
        names={[skill.name]}
        onClose={() => setDeleting(false)}
        onDone={() => {
          say(t("Deleted. It's in the trash for 7 days."));
          navigate("/skills");
        }}
      />
    </Stack>
  );
}
