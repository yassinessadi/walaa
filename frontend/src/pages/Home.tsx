import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import AddCircleOutlineOutlined from "@mui/icons-material/AddCircleOutlineOutlined";
import CheckCircleOutlined from "@mui/icons-material/CheckCircleOutlined";
import ChecklistOutlined from "@mui/icons-material/ChecklistOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import StopCircleOutlined from "@mui/icons-material/StopCircleOutlined";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import RadioButtonUncheckedOutlined from "@mui/icons-material/RadioButtonUncheckedOutlined";
import TipsAndUpdatesOutlined from "@mui/icons-material/TipsAndUpdatesOutlined";
import { Alert, Box, Button, Chip, LinearProgress, Link, Paper, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import {
  api,
  type AppSettings,
  type BlocInfo,
  type FindJob,
  type Health,
  type Insight,
  type ListInfo,
  type Overview,
  type Schedule,
  type SkillSummary,
} from "../api";
import { useRole } from "../auth";
import { usePendingContext } from "../Shell";
import { useAdvanced } from "../mode";
import { RUN_STATUS, cronText, duration, hhmm, nextText, plural, sourceText, when } from "../words";
import AskCard from "./home/AskCard";
import { StatusChip } from "./History";
import { skillStatus } from "./Skills";
import { Question } from "./Waiting";
import { locale, t } from "../i18n";

const SKILLS_SHOWN = 6;
const TODAY_SHOWN = 6;

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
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

type ActiveBloc = Awaited<ReturnType<typeof api.activeBlocs>>[number];

/** Steps worth showing from a run's output: the last few that say something. */
const tail = (lines: string[], n: number, only?: RegExp) =>
  lines
    .map((l) => l.trim())
    .filter((l) => l && (!only || only.test(l)))
    .slice(-n);

/** What runs right now: a skill in the browser, and blocs (which may be waiting for you). */
function Working() {
  const [run, setRun] = useState<Awaited<ReturnType<typeof api.activeRun>>>(null);
  const [blocs, setBlocs] = useState<ActiveBloc[]>([]);
  const [finds, setFinds] = useState<FindJob[]>([]);
  useEffect(() => {
    let stop = false;
    const look = () =>
      Promise.all([
        api.activeRun().catch(() => null),
        api.activeBlocs().catch(() => [] as ActiveBloc[]),
        api.findJobs().catch(() => [] as FindJob[]),
      ]).then(([r, b, f]) => {
        if (stop) return;
        setRun(r);
        setBlocs(Array.isArray(b) ? b : []);
        setFinds(Array.isArray(f) ? f.filter((j) => j.status === "running") : []);
      });
    void look();
    const timer = window.setInterval(look, 2000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);
  if (!run && blocs.length === 0 && finds.length === 0) return null;
  return (
    <Card
      title={t("Working now")}
      action={<Chip size="small" color="primary" label={plural((run ? 1 : 0) + blocs.length + finds.length, "run")} />}
    >
      <LinearProgress sx={{ mb: 1.5, borderRadius: 1 }} />
      <Stack spacing={1.5}>
        {run && (
          <Box>
            <Typography variant="subtitle2">
              {run.skill}{" "}
              <Typography component="span" variant="caption" color="text.secondary">
                {t("skill · {source} · started {when}", { source: sourceText(run.source), when: when(run.startedAt) })}
              </Typography>
            </Typography>
            {(tail(run.lines, 3, /^[✓✗⏸↷◌]/).length ? tail(run.lines, 3, /^[✓✗⏸↷◌]/) : [t("Starting the browser…")]).map(
              (l, i) => (
                <Typography key={i} variant="body2" color="text.secondary" noWrap>
                  {l}
                </Typography>
              ),
            )}
          </Box>
        )}
        {finds.map((j) => (
          <Box key={j.id}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }} noWrap dir="auto">
                {t("Finding “")}
                {j.request.query}”{" "}
                <Typography component="span" variant="caption" color="text.secondary">
                  {t("search · started {when}", { when: when(j.startedAt) })}
                </Typography>
              </Typography>
              <Button size="small" component={RouterLink} to="/find">
                {t("Follow")}
              </Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" noWrap dir="auto">
              {j.steps[j.steps.length - 1]?.text ?? t("Starting…")}
            </Typography>
          </Box>
        ))}
        {blocs.map((b) => {
          const isAgent = b.bloc.startsWith("agent-");
          const turn = [...(b.trace ?? [])].reverse().find((e) => e.type === "turn");
          return (
            <Box key={b.id ?? b.startedAt}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {isAgent ? t("Agent {name}", { name: b.bloc.slice(6) }) : b.title || b.bloc}{" "}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {t(isAgent || turn ? "agent · {source} · started {when}" : "bloc · {source} · started {when}", {
                      source: sourceText(b.source),
                      when: when(b.startedAt),
                    })}
                  </Typography>
                </Typography>
                {b.id && (
                  <Button size="small" component={RouterLink} to={`/history/steps/${b.id}`}>
                    {t("Inspect")}
                  </Button>
                )}
                {b.id && (
                  <Button
                    size="small"
                    color="error"
                    startIcon={<StopCircleOutlined />}
                    onClick={() => api.stop(b.id!).catch(() => undefined)}
                  >
                    {t("Stop")}
                  </Button>
                )}
              </Stack>
              {turn ? (
                <Typography variant="body2" color="text.secondary" noWrap dir="auto">
                  💭 {turn.agent}: {turn.thought} → {turn.action}
                  {turn.result === undefined && !turn.error ? "…" : ""}
                </Typography>
              ) : (
                (tail(b.lines ?? [], 3).length ? tail(b.lines ?? [], 3) : ["Starting…"]).map((l, i) => (
                  <Typography key={i} variant="body2" color="text.secondary" noWrap>
                    {l}
                  </Typography>
                ))
              )}
            </Box>
          );
        })}
      </Stack>
    </Card>
  );
}

function greeting(now = new Date()) {
  const h = now.getHours();
  return t(h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
}

// [label, page, icon, only in advanced mode]
const QUICK: [string, string, ReactNode, boolean?][] = [
  ["Teach a task", "/teach", <AddCircleOutlineOutlined key="t" />],
  ["Search", "/search", <TravelExploreOutlined key="f" />],
  ["New bloc", "/editor", <AccountTreeOutlined key="b" />, true],
  ["Agents", "/agents", <SmartToyOutlined key="a" />, true],
  ["Lists & notes", "/lists", <ChecklistOutlined key="l" />],
];

export default function Home() {
  const navigate = useNavigate();
  const advanced = useAdvanced();
  const { items: pending, refresh } = usePendingContext();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);
  const [lists, setLists] = useState<ListInfo[] | null>(null);

  const load = useCallback(async () => {
    const [o, s, sch, ins, h, st, b, l] = await Promise.all([
      api.overview().catch(() => null),
      api.skillList().catch(() => []),
      api.schedules().catch(() => ({ schedules: [] as Schedule[] })),
      api.insights().catch(() => []),
      api.health().catch(() => null),
      api.settings().catch(() => null),
      api.blocs().catch(() => []),
      api.lists().catch(() => null),
    ]);
    setOverview(o);
    setSkills(s);
    setSchedules(sch.schedules);
    setInsights(ins);
    setHealth(h);
    setSettings(st);
    setBlocs(Array.isArray(b) ? b : b.blocs);
    setLists(l ? l.lists : null);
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
      ? t("I saved you {time} this week.", { time: duration(o.savedMinutesWeek) })
      : o.runsWeek
        ? t("I ran {tasks} for you this week.", { tasks: plural(o.runsWeek, "task") })
        : skills.length
          ? t("Ready when you are.")
          : t("Show me a task, and I'll learn it.");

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

  const role = useRole();
  const setup: [boolean, string, string][] = settings
    ? [
        [
          !!health?.aiReady,
          t("Connect an AI"),
          t("Claude, ChatGPT, Gemini or a local model: for Find for me and smarter skills."),
        ],
        [settings.telegram.paired, t("Connect Telegram"), t("Run skills, approve steps and search from your phone.")],
        [
          settings.claudeDesktop.connected,
          t("Add Walaa to Claude Desktop"),
          t("Manage Walaa by chatting with Claude, no API key."),
        ],
      ]
    : [];

  return (
    <Stack spacing={3} sx={{ maxWidth: 1200 }}>
      {role === "owner" && settings && !settings.setup.done && (
        <Alert
          severity="info"
          action={
            <Button color="inherit" size="small" component={RouterLink} to="/setup">
              {t("Set up")}
            </Button>
          }
        >
          {t("Finish setting up Walaa: your AI (a key or a local model), Telegram, and where your keys are kept.")}
        </Alert>
      )}
      <Paper
        variant="outlined"
        sx={{
          p: { xs: 2.5, sm: 3.5 },
          borderRadius: 4,
          display: "flex",
          flexWrap: "wrap",
          gap: 3,
          alignItems: "center",
          justifyContent: "space-between",
          background: (t) =>
            `radial-gradient(circle at 0% 0%, ${t.vars?.palette.primary.main ?? t.palette.primary.main}33, transparent 55%), radial-gradient(circle at 100% 100%, ${t.vars?.palette.secondary.main ?? t.palette.secondary.main}22, transparent 50%)`,
        }}
      >
        <Box sx={{ flex: "1 1 380px", minWidth: 0 }}>
          <Typography variant="overline" color="text.secondary">
            {greeting()} · {new Date().toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" })}
          </Typography>
          <Typography variant="h4" sx={{ fontWeight: 700, fontSize: { xs: 26, sm: 34 } }}>
            {headline}
          </Typography>
          {!o.timeKnown && skills.length > 0 && (
            <Typography color="text.secondary" sx={{ mt: 1 }}>
              {t("Tell me how long each task takes you by hand (on a skill's page) and I'll count the time I save you.")}
            </Typography>
          )}
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mt: 2 }}>
            {QUICK.filter((q) => advanced || !q[3]).map(([label, to, icon]) => (
              <Button
                key={to}
                component={RouterLink}
                to={to}
                variant="outlined"
                size="small"
                startIcon={icon}
                sx={{ borderRadius: 5, bgcolor: "background.paper" }}
              >
                {t(label)}
              </Button>
            ))}
          </Stack>
        </Box>
        <Stack direction="row" spacing={2}>
          <Count n={o.runsWeek} label={t("runs")} />
          <Count n={o.skillsOn} label={t("skills on")} />
          <Count n={o.mistakesWeek} label={o.mistakesWeek === 1 ? t("mistake") : t("mistakes")} />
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
                {t("Needs you")} {pending.length > 1 ? `(${pending.length})` : ""}
              </Typography>
              <Question a={pending[0]} onDone={refresh} />
            </Box>
          )}
          <Working />
          <Card
            title={t("Your skills")}
            action={
              skills.length > 0 && (
                <Link component={RouterLink} to="/skills">
                  {t("All {length} →", { length: skills.length })}
                </Link>
              )
            }
          >
            {skills.length === 0 ? (
              <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
                <Typography color="text.secondary">{t("Show Walaa a task once in Chrome and it becomes a skill.")}</Typography>
                <Button variant="contained" component={RouterLink} to="/teach">
                  {t("Teach a new task")}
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
                        {s.hosts.join(" → ") || t("any site")} ·{" "}
                        {sch.length
                          ? `${sch.map((x) => cronText(x.cron)).join(" + ")}${next ? `, next ${nextText(next)}` : ""}`
                          : "on demand"}
                      </Typography>
                    </Box>
                    {s.record.lastStatus ? (
                      <StatusChip status={s.record.lastStatus} />
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        {t("not run")}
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
            title={t("Today")}
            action={
              today.length > TODAY_SHOWN && (
                <Link component={RouterLink} to="/history">
                  {today.length - TODAY_SHOWN} {t("more →")}
                </Link>
              )
            }
          >
            {today.length === 0 && <Typography color="text.secondary">{t("Nothing has run today yet.")}</Typography>}
            {today.slice(0, TODAY_SHOWN).map((e, i) => (
              <Stack key={i} direction="row" spacing={1.5} sx={{ py: 0.75, alignItems: "center" }}>
                <Typography variant="body2" color="text.secondary" sx={{ fontFamily: "monospace" }}>
                  {hhmm(e.at)}
                </Typography>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {e.skill}:{" "}
                  {e.status === "done"
                    ? t("finished, {steps}", { steps: plural(e.stepsDone || 0, "step") })
                    : t(RUN_STATUS[e.status]?.[0] ?? e.status).toLowerCase()}
                </Typography>
                <StatusChip status={e.status} />
              </Stack>
            ))}
          </Card>

          <Card
            title={t("Your lists")}
            action={
              <Link component={RouterLink} to="/lists">
                {t("Open →")}
              </Link>
            }
          >
            {lists?.length ? (
              lists.slice(0, 4).map((l) => (
                <Stack
                  key={l.name}
                  component={RouterLink}
                  to={`/lists/${l.name}`}
                  direction="row"
                  spacing={1.5}
                  sx={{
                    py: 1,
                    px: 1,
                    mx: -1,
                    borderRadius: 1,
                    alignItems: "center",
                    color: "inherit",
                    textDecoration: "none",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                >
                  <ChecklistOutlined fontSize="small" color="primary" />
                  <Typography sx={{ flex: 1, minWidth: 0, fontWeight: 500 }} noWrap>
                    {l.title}
                  </Typography>
                  <Chip size="small" variant="outlined" label={plural(l.count, "item")} />
                </Stack>
              ))
            ) : (
              <Typography variant="body2" color="text.secondary">
                {t("Walaa finds things, you check them, it keeps what you approve: an anime list, things to buy, notes.")}{" "}
                <Link component={RouterLink} to="/lists">
                  {t("Start a list")}
                </Link>
              </Typography>
            )}
          </Card>

          {insights.slice(0, 2).map((n) => (
            <Paper key={n.title} variant="outlined" sx={{ p: 2.5, borderColor: "secondary.main", borderStyle: "dashed" }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "secondary.main", mb: 1 }}>
                <TipsAndUpdatesOutlined fontSize="small" />
                <Typography variant="overline">{t("I noticed something")}</Typography>
              </Stack>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {n.title}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {n.text}
              </Typography>
              <Button variant="contained" color="secondary" size="small" onClick={() => noticed(n)}>
                {n.action?.label || t("Teach me")}
              </Button>
            </Paper>
          ))}

          {setup.length > 0 && !setup.every(([done]) => done) && (
            <Card title={t("Finish setting up")}>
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
                {t("All optional. Walaa works on this computer without them.")}
              </Typography>
            </Card>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}
