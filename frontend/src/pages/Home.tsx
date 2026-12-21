import CheckCircleOutlined from "@mui/icons-material/CheckCircleOutlined";
import RadioButtonUncheckedOutlined from "@mui/icons-material/RadioButtonUncheckedOutlined";
import TipsAndUpdatesOutlined from "@mui/icons-material/TipsAndUpdatesOutlined";
import { Box, Button, Chip, LinearProgress, Link, Paper, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import {
  api,
  type AppSettings,
  type BlocInfo,
  type Health,
  type Insight,
  type Overview,
  type Schedule,
  type SkillSummary,
} from "../api";
import { usePendingContext } from "../Shell";
import { RUN_STATUS, cronText, duration, hhmm, nextText, plural, sourceText, when } from "../words";
import AskCard from "./home/AskCard";
import { StatusChip } from "./History";
import { skillStatus } from "./Skills";
import { Question } from "./Waiting";

const SKILLS_SHOWN = 6;
const TODAY_SHOWN = 6;

function Card({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6">{title}</Typography>
        {action}
      </Stack>
      {children}
    </Paper>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  return (
    <Box sx={{ textAlign: "center", minWidth: 72 }}>
      <Typography variant="h4" sx={{ fontWeight: 700, lineHeight: 1.1 }}>
        {n}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}

/** What a run is doing right now. */
function Working() {
  const [run, setRun] = useState<Awaited<ReturnType<typeof api.activeRun>>>(null);
  useEffect(() => {
    let stop = false;
    const look = () =>
      api
        .activeRun()
        .then((r) => !stop && setRun(r))
        .catch(() => !stop && setRun(null));
    void look();
    const timer = window.setInterval(look, 2000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);
  if (!run) return null;
  const lines = run.lines.filter((l) => /^[✓✗⏸↷◌]/.test(l.trim())).slice(-4);
  return (
    <Card
      title="Working now"
      action={
        <Typography
          variant="caption"
          color="text.secondary"
        >{`${run.skill} · ${sourceText(run.source)} · started ${when(run.startedAt)}`}</Typography>
      }
    >
      <LinearProgress sx={{ mb: 1.5 }} />
      {(lines.length ? lines : ["Starting the browser…"]).map((l, i) => (
        <Typography key={i} variant="body2">
          {l.trim()}
        </Typography>
      ))}
    </Card>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { items: pending, refresh } = usePendingContext();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);

  const load = useCallback(async () => {
    const [o, s, sch, ins, h, st, b] = await Promise.all([
      api.overview().catch(() => null),
      api.skillList().catch(() => []),
      api.schedules().catch(() => ({ schedules: [] as Schedule[] })),
      api.insights().catch(() => []),
      api.health().catch(() => null),
      api.settings().catch(() => null),
      api.blocs().catch(() => []),
    ]);
    setOverview(o);
    setSkills(s);
    setSchedules(sch.schedules);
    setInsights(ins);
    setHealth(h);
    setSettings(st);
    setBlocs(Array.isArray(b) ? b : b.blocs);
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), 30000);
    return () => window.clearInterval(timer);
  }, [load]);

  const o = overview ?? {
    savedMinutesWeek: 0,
    runsWeek: 0,
    skillsOn: 0,
    mistakesWeek: 0,
    today: [],
    timeKnown: false,
    doneWeek: 0,
  };
  const headline =
    o.timeKnown && o.savedMinutesWeek
      ? `I saved you ${duration(o.savedMinutesWeek)} this week.`
      : o.runsWeek
        ? `I ran ${plural(o.runsWeek, "task")} for you this week.`
        : skills.length
          ? "Ready when you are."
          : "Show me a task, and I'll learn it.";

  const mine = (name: string) => schedules.filter((x) => x.skill === name && x.enabled !== false);
  const recent = (s: SkillSummary) => s.record?.lastAt || s.createdAt || "";
  const sorted = [...skills].sort(
    (a, b) => (mine(b.name).length ? 1 : 0) - (mine(a.name).length ? 1 : 0) || recent(b).localeCompare(recent(a)),
  );
  const today = [...o.today].reverse();

  const noticed = (n: Insight) => {
    const a = n.action ?? { type: "" };
    if ((a.type === "schedule" || a.type === "review") && a.skill) navigate(`/skills/${encodeURIComponent(a.skill)}`);
    else if (a.type === "make") navigate("/teach", { state: { recordings: a.recordings } });
    else if (a.type === "teach") navigate("/teach", { state: { task: a.task, hosts: a.hosts } });
  };

  const setup: [boolean, string, string][] = settings
    ? [
        [!!health?.aiReady, "Connect an AI", "Claude, ChatGPT, Gemini or a local model: for Find for me and smarter skills."],
        [settings.telegram.paired, "Connect Telegram", "Run skills, approve steps and search from your phone."],
        [settings.claudeDesktop.connected, "Add Walaa to Claude Desktop", "Manage Walaa by chatting with Claude, no API key."],
      ]
    : [];

  return (
    <Stack spacing={3} sx={{ maxWidth: 1200 }}>
      <Paper
        variant="outlined"
        sx={{
          p: 3,
          display: "flex",
          flexWrap: "wrap",
          gap: 3,
          alignItems: "center",
          justifyContent: "space-between",
          background: (t) =>
            `linear-gradient(135deg, ${t.vars?.palette.primary.main ?? t.palette.primary.main}22, transparent 60%)`,
        }}
      >
        <Box>
          <Typography variant="h4" sx={{ fontWeight: 700 }}>
            {headline}
          </Typography>
          {!o.timeKnown && skills.length > 0 && (
            <Typography color="text.secondary" sx={{ mt: 1 }}>
              Tell me how long each task takes you by hand (on a skill's page) and I'll count the time I save you.
            </Typography>
          )}
        </Box>
        <Stack direction="row" spacing={2}>
          <Count n={o.runsWeek} label="runs" />
          <Count n={o.skillsOn} label="skills on" />
          <Count n={o.mistakesWeek} label={o.mistakesWeek === 1 ? "mistake" : "mistakes"} />
        </Stack>
      </Paper>

      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2.5}>
          <AskCard health={health} skills={skills} blocTitle={blocs[0]?.title || blocs[0]?.name} />
          {pending[0] && (
            <Box>
              <Typography variant="overline" color="warning.main">
                Needs you {pending.length > 1 ? `(${pending.length})` : ""}
              </Typography>
              <Question a={pending[0]} onDone={refresh} />
            </Box>
          )}
          <Working />
          <Card
            title="Your skills"
            action={
              skills.length > 0 && (
                <Link component={RouterLink} to="/skills">
                  All {skills.length} →
                </Link>
              )
            }
          >
            {skills.length === 0 ? (
              <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
                <Typography color="text.secondary">Show Walaa a task once in Chrome and it becomes a skill.</Typography>
                <Button variant="contained" component={RouterLink} to="/teach">
                  Teach a new task
                </Button>
              </Stack>
            ) : (
              sorted.slice(0, SKILLS_SHOWN).map((s) => {
                const sch = mine(s.name);
                const next = sch
                  .map((x) => x.nextRun)
                  .filter(Boolean)
                  .sort()[0];
                const [label, color] = skillStatus(s, schedules);
                return (
                  <Stack
                    key={s.name}
                    component={RouterLink}
                    to={`/skills/${encodeURIComponent(s.name)}`}
                    direction="row"
                    spacing={1.5}
                    sx={{
                      py: 1.25,
                      px: 1,
                      mx: -1,
                      borderRadius: 1,
                      alignItems: "center",
                      color: "inherit",
                      textDecoration: "none",
                      "&:hover": { bgcolor: "action.hover" },
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography noWrap sx={{ fontWeight: 500 }}>
                        {s.task}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {s.hosts.join(" → ") || "any site"} ·{" "}
                        {sch.length
                          ? `${sch.map((x) => cronText(x.cron)).join(" + ")}${next ? `, next ${nextText(next)}` : ""}`
                          : "on demand"}
                      </Typography>
                    </Box>
                    {s.record.lastStatus ? (
                      <StatusChip status={s.record.lastStatus} />
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        not run
                      </Typography>
                    )}
                    <Chip size="small" variant="outlined" color={color} label={label} />
                  </Stack>
                );
              })
            )}
          </Card>
        </Stack>

        <Stack spacing={2.5}>
          <Card
            title="Today"
            action={
              today.length > TODAY_SHOWN && (
                <Link component={RouterLink} to="/history">
                  {today.length - TODAY_SHOWN} more →
                </Link>
              )
            }
          >
            {today.length === 0 && <Typography color="text.secondary">Nothing has run today yet.</Typography>}
            {today.slice(0, TODAY_SHOWN).map((e, i) => (
              <Stack key={i} direction="row" spacing={1.5} sx={{ py: 0.75, alignItems: "center" }}>
                <Typography variant="body2" color="text.secondary" sx={{ fontFamily: "monospace" }}>
                  {hhmm(e.at)}
                </Typography>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {e.skill}:{" "}
                  {e.status === "done"
                    ? `finished, ${plural(e.stepsDone || 0, "step")}`
                    : (RUN_STATUS[e.status]?.[0] ?? e.status).toLowerCase()}
                </Typography>
                <StatusChip status={e.status} />
              </Stack>
            ))}
          </Card>

          {insights.slice(0, 2).map((n) => (
            <Paper key={n.title} variant="outlined" sx={{ p: 2.5, borderColor: "secondary.main", borderStyle: "dashed" }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "secondary.main", mb: 1 }}>
                <TipsAndUpdatesOutlined fontSize="small" />
                <Typography variant="overline">I noticed something</Typography>
              </Stack>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {n.title}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {n.text}
              </Typography>
              <Button variant="contained" color="secondary" size="small" onClick={() => noticed(n)}>
                {n.action?.label || "Teach me"}
              </Button>
            </Paper>
          ))}

          {setup.length > 0 && !setup.every(([done]) => done) && (
            <Card title="Finish setting up">
              {setup.map(([done, title, text]) => (
                <Stack key={title} direction="row" spacing={1.5} sx={{ py: 0.75 }}>
                  {done ? <CheckCircleOutlined color="success" /> : <RadioButtonUncheckedOutlined color="disabled" />}
                  <Box>
                    {done ? (
                      <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
                    ) : (
                      <Link component={RouterLink} to="/settings" sx={{ fontWeight: 600 }}>
                        {title}
                      </Link>
                    )}
                    <Typography variant="body2" color="text.secondary">
                      {text}
                    </Typography>
                  </Box>
                </Stack>
              ))}
              <Typography variant="caption" color="text.secondary">
                All optional. Walaa works on this computer without them.
              </Typography>
            </Card>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}
