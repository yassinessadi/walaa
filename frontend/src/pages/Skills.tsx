import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import AddOutlined from "@mui/icons-material/AddOutlined";
import DesktopWindowsOutlined from "@mui/icons-material/DesktopWindowsOutlined";
import FiberManualRecordOutlined from "@mui/icons-material/FiberManualRecordOutlined";
import RateReviewOutlined from "@mui/icons-material/RateReviewOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api, type Schedule, type SkillSummary } from "../api";
import { messageOf, useNotify } from "../notify";
import { EXAMPLES } from "../editor/examples";
import { RUN_STATUS, plural } from "../words";

const LOOP_EXAMPLE = EXAMPLES.find(([label]) => label === "Find, check, keep")?.[2] ?? "";

/** The ways to make Walaa do something new, side by side. */
function WaysToMake() {
  const ways = [
    {
      icon: <FiberManualRecordOutlined color="error" />,
      title: t("Record it once"),
      text: t(
        "Do the task in Chrome while Walaa watches (forms, sites, clicks). It learns the steps and the values that change.",
      ),
      to: "/teach",
      state: undefined,
      label: t("Start recording"),
    },
    {
      icon: <DesktopWindowsOutlined color="error" />,
      title: t("Show it on the desktop"),
      text: t(
        "Do it once in Notepad, Excel or another app you allowed. Walaa writes down the buttons and fields, you read the steps, then it can do it alone.",
      ),
      to: "/teach/desktop",
      state: undefined,
      label: t("Teach on the desktop"),
    },
    {
      icon: <AccountTreeOutlined color="primary" />,
      title: t("Build it from steps"),
      text: t("Search, read, ask the AI, fill a sheet, run your skills: put steps together in the Blocs editor."),
      to: "/editor",
      state: undefined,
      label: t("Open the editor"),
    },
    {
      icon: <RateReviewOutlined color="secondary" />,
      title: t("You check, then it acts"),
      text: t("Walaa finds or writes something, you fix and approve it in Needs you, then it saves or sends it."),
      to: "/editor",
      state: { draft: LOOP_EXAMPLE },
      label: t("Try the example"),
    },
  ];
  return (
    <Box
      sx={{
        display: "grid",
        gap: 2,
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))", lg: "repeat(4, minmax(0, 1fr))" },
      }}
    >
      {ways.map((w) => (
        <Paper key={w.title} variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column", gap: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            {w.icon}
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {w.title}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            {w.text}
          </Typography>
          <Box>
            <Button size="small" component={Link} to={w.to} state={w.state}>
              {w.label} →
            </Button>
          </Box>
        </Paper>
      ))}
    </Box>
  );
}
import DeleteSkillsDialog from "./skill/DeleteSkillsDialog";
import ReadyTasks from "./skill/ReadyTasks";
import { t } from "../i18n";

/** On (scheduled), Learning (shown once), or Off. */
export function skillStatus(
  s: { name: string; learnedFrom?: number },
  schedules: Schedule[],
): [string, "success" | "warning" | "default"] {
  if (schedules.some((x) => x.skill === s.name && x.enabled !== false)) return ["On", "success"];
  if ((s.learnedFrom ?? 0) < 2) return ["Learning", "warning"];
  return ["Off", "default"];
}

function Tile({ s, schedules, copy }: { s: SkillSummary; schedules: Schedule[]; copy: boolean }) {
  const [label, color] = skillStatus(s, schedules);
  const vars = Object.keys(s.variables).length;
  const rec = s.record;
  const last = rec.lastStatus ? RUN_STATUS[rec.lastStatus] : undefined;
  return (
    <>
      <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "flex-start", mb: 1 }}>
        <Typography
          variant="subtitle1"
          sx={{ fontWeight: 600, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
        >
          {s.task}
        </Typography>
        <Chip size="small" color={color} label={label} />
      </Stack>
      <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", gap: 0.5, mb: 1.5 }}>
        <Chip size="small" variant="outlined" label={plural(s.steps, "step")} />
        {vars > 0 && <Chip size="small" variant="outlined" color="secondary" label={plural(vars, "value")} />}
        {s.asks > 0 && <Chip size="small" variant="outlined" color="warning" label={t("asks you {asks}×", { asks: s.asks })} />}
        {copy && (
          <Chip
            size="small"
            variant="outlined"
            color="error"
            label={t("maybe a copy")}
            title={t("Another skill has the same name")}
          />
        )}
      </Stack>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: 1 }}>
        <Typography variant="caption" color="text.secondary" noWrap>
          {s.hosts.join(" · ") || t("any site")}
        </Typography>
        {rec.total ? (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
            {last && <Chip size="small" color={last[1]} label={t(last[0])} />}
            <Typography variant="caption">
              {t("{successRate}% of {total}", { successRate: rec.successRate, total: rec.total })}
            </Typography>
          </Stack>
        ) : (
          <Typography variant="caption" color="text.secondary">
            {t("never run")}
          </Typography>
        )}
      </Stack>
    </>
  );
}

/** Tasks Walaa learned by watching you. */
export default function Skills() {
  const say = useNotify();
  const [skills, setSkills] = useState<SkillSummary[] | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, sch] = await Promise.all([api.skillList(), api.schedules()]);
      setSkills(list);
      setSchedules(sch.schedules);
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (name: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  // Skills with the same task are often a re-recording: say so, so they're easy to clean up.
  const copyOf = (s: SkillSummary) =>
    (skills ?? []).some((o) => o.name !== s.name && o.task.trim().toLowerCase() === s.task.trim().toLowerCase());

  return (
    <Stack spacing={3} sx={{ maxWidth: 1100 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 2 }}>
        <Box>
          <Typography variant="h5">{t("Skills")}</Typography>
          <Typography color="text.secondary">
            {t("Tasks Walaa learned by watching you. Open one to test it, schedule it or change it.")}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {!!skills?.length && (
            <Button
              variant="outlined"
              onClick={() => {
                setPicking(!picking);
                setPicked(new Set());
              }}
            >
              {picking ? t("Done") : t("Select")}
            </Button>
          )}
          <Button variant="contained" startIcon={<AddOutlined />} component={Link} to="/teach">
            {t("Teach a new task")}
          </Button>
        </Stack>
      </Stack>

      <WaysToMake />
      <ReadyTasks />

      {error && <Alert severity="error">{t("Can't load the skills: {error}", { error: error })}</Alert>}
      {!skills && !error && <CircularProgress />}

      {skills && skills.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: "center" }}>
          <Typography variant="h6">{t("No skills yet")}</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t("Show Walaa a task once in Chrome and it becomes a skill you can run any time.")}
          </Typography>
          <Button variant="contained" component={Link} to="/teach">
            {t("Teach a new task")}
          </Button>
        </Paper>
      )}

      {picking && (
        <Paper variant="outlined" sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 2 }}>
          <Typography sx={{ flex: 1 }}>
            {picked.size ? `${plural(picked.size, "skill")} selected` : t("Tick the skills to delete")}
          </Typography>
          <Button color="error" variant="contained" disabled={!picked.size} onClick={() => setConfirm(true)}>
            {t("Delete selected")}
          </Button>
        </Paper>
      )}

      {!!skills?.length && (
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
          {skills.map((s) => (
            <Card key={s.name} variant="outlined" sx={picked.has(s.name) ? { borderColor: "error.main" } : undefined}>
              {picking ? (
                <CardActionArea onClick={() => toggle(s.name)} sx={{ height: "100%" }}>
                  <CardContent>
                    <Stack direction="row" sx={{ alignItems: "center", mb: 1 }}>
                      <Checkbox
                        size="small"
                        checked={picked.has(s.name)}
                        sx={{ p: 0, mr: 1 }}
                        slotProps={{ input: { "aria-label": t("Select {name}", { name: s.task }) } }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>
                        {s.name}
                      </Typography>
                    </Stack>
                    <Tile s={s} schedules={schedules} copy={copyOf(s)} />
                  </CardContent>
                </CardActionArea>
              ) : (
                <CardActionArea component={Link} to={`/skills/${encodeURIComponent(s.name)}`} sx={{ height: "100%" }}>
                  <CardContent>
                    <Tile s={s} schedules={schedules} copy={copyOf(s)} />
                  </CardContent>
                </CardActionArea>
              )}
            </Card>
          ))}
        </Box>
      )}

      <DeleteSkillsDialog
        open={confirm}
        names={[...picked]}
        onClose={() => setConfirm(false)}
        onDone={(done) => {
          setConfirm(false);
          setPicking(false);
          setPicked(new Set());
          say(`Deleted ${plural(done, "skill")}.`);
          void load();
        }}
      />
    </Stack>
  );
}
