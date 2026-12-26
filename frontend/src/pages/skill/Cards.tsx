// The smaller cards of a skill's page: its run record, schedules, changes in words, time, and the AI's changes.
import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Link,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type Engine, type Health, type RunStats, type Schedule, type Skill } from "../../api";
import { DRIVE_VERSION, atLeast, toExtension } from "../../extension";
import { messageOf, useNotify } from "../../notify";
import { TZ_CITY, cronOf, cronText, nextText, plural, when } from "../../words";
import ClearRunsDialog from "../../components/ClearRunsDialog";
import { useValues } from "./RunDialog";
import { t } from "../../i18n";

function Stat({ value, label, title }: { value: string | number; label: string; title?: string }) {
  return (
    <Box title={title}>
      <Typography variant="h6" sx={{ lineHeight: 1.2 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}

/** How this skill's runs went, with a way to clear them. */
export function TrackRecord({ skill, stats, onCleared }: { skill: Skill; stats: RunStats; onCleared: () => void }) {
  const [open, setOpen] = useState(false);
  if (!stats.total)
    return (
      <Typography variant="body2" color="text.secondary">
        {t("It hasn't run yet. Press Test run to try it with the browser visible.")}
      </Typography>
    );
  return (
    <Paper variant="outlined" sx={{ p: 2, display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
      <Stat value={stats.total} label={stats.total === 1 ? t("run") : t("runs")} />
      <Stat value={`${stats.successRate ?? 0}%`} label={t("finished")} />
      <Stat value={stats.failed ?? 0} label={t("failed")} />
      <Stat value={when(stats.lastAt) || "—"} label={t("last run")} />
      {stats.lastScore?.total ? (
        <Stat
          value={`${stats.lastScore.done} of ${stats.lastScore.total}`}
          label={t("steps went like you showed")}
          title={t("Steps of the last run that went the way you showed them")}
        />
      ) : null}
      <Stack direction="row" spacing={1} sx={{ ml: "auto" }}>
        <Button variant="outlined" component={RouterLink} to={`/history/${encodeURIComponent(skill.name)}`}>
          {t("See runs")}
        </Button>
        <Button color="error" onClick={() => setOpen(true)}>
          {t("Clear history")}
        </Button>
      </Stack>
      <ClearRunsDialog
        open={open}
        kind="skills"
        skill={skill.name}
        title={skill.task}
        onClose={() => setOpen(false)}
        onCleared={onCleared}
      />
    </Paper>
  );
}

const PRESETS: [string, string, string][] = [
  ["weekdays", "Weekdays", "1-5"],
  ["daily", "Every day", "*"],
  ["weekly", "Mondays", "1"],
];

/** Run it on its own: the schedules it has, and a new one. */
export function ScheduleCard({ skill, schedules, onChanged }: { skill: Skill; schedules: Schedule[]; onChanged: () => void }) {
  const say = useNotify();
  const [preset, setPreset] = useState("weekdays");
  const [time, setTime] = useState("09:00");
  const [show, setShow] = useState(false);
  const { values, fields } = useValues(skill);
  const mine = schedules.filter((s) => s.skill === skill.name && s.enabled !== false);
  // A task runs on its own only after one test passed and you said it was right.
  const [tested, setTested] = useState<boolean | null>(null);
  useEffect(() => {
    api
      .testState(skill.name)
      .then((d) => setTested(d.passed))
      .catch(() => setTested(null));
  }, [skill.name]);
  // Run in your own Chrome (your sessions), when the extension is connected.
  const [extId, setExtId] = useState<string | null>(null);
  const [oldExt, setOldExt] = useState<string | null>(null); // connected, but too old for runs in Chrome
  const [inChrome, setInChrome] = useState(false);
  useEffect(() => {
    api
      .extension()
      .then((e) => {
        const ok = e.connected && !!e.id && atLeast(e.installed, DRIVE_VERSION);
        setExtId(ok ? e.id! : null);
        setOldExt(e.connected && !ok ? e.installed || "?" : null);
      })
      .catch(() => {});
  }, []);

  async function turnOn() {
    const days = PRESETS.find((p) => p[0] === preset)![2];
    try {
      if (inChrome && extId) {
        const hosts = skill.allowedHosts ?? [];
        const r = await toExtension<{ ok: boolean; needs?: string[] }>(extId, { kind: "walaa-drive", hosts, check: true });
        if (r?.needs?.length) {
          await toExtension(extId, { kind: "walaa-allow", hosts: r.needs, for: "skill" }).catch(() => {});
          return say(t("Allow these sites for Walaa in the Chrome tab that opened, then turn it on again."), true);
        }
      }
      const sch = await api.addSchedule(skill.name, cronOf(time, days), values, show && !inChrome, inChrome);
      say(t("It's on. Next run {nextText}.", { nextText: nextText(sch.nextRun) }));
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  async function turnOff(id: string) {
    try {
      await api.removeSchedule(id);
      say(t("Turned off."));
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Run it on its own")}
      </Typography>
      <Stack spacing={1.5}>
        {mine.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {t("Not scheduled: it runs only when you press Test run.")}
          </Typography>
        )}
        {mine.map((x) => (
          <Stack key={x.id} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
            <Typography variant="body2">
              <Box component="b" sx={{ color: "success.main" }}>
                On · {cronText(x.cron)}
              </Box>{" "}
              <Box component="span" sx={{ color: "text.secondary" }}>
                {t("· next {nextText}", { nextText: nextText(x.nextRun) })}
                {x.inChrome ? ` · ${t("in your Chrome")}` : ""}
              </Box>
            </Typography>
            <Button size="small" color="error" onClick={() => turnOff(x.id)}>
              {t("Turn off")}
            </Button>
          </Stack>
        ))}
        <ToggleButtonGroup
          size="small"
          exclusive
          value={preset}
          onChange={(_, v) => v && setPreset(v)}
          aria-label={t("How often")}
        >
          {PRESETS.map(([key, label]) => (
            <ToggleButton key={key} value={key}>
              {t(label)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <TextField
            size="small"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            slotProps={{ htmlInput: { "aria-label": "Time" } }}
          />
          <Typography variant="body2" color="text.secondary">
            {TZ_CITY} time
          </Typography>
        </Stack>
        {fields.length > 0 && (
          <Accordion variant="outlined" disableGutters>
            <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
              <Typography variant="body2">{t("Values to use each time")}</Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={1.5}>{fields}</Stack>
            </AccordionDetails>
          </Accordion>
        )}
        {oldExt && (
          <Typography variant="body2" color="text.secondary">
            {t("To run it in your Chrome, update the Walaa extension ({have} → {want}): chrome://extensions, then ⟳ on Walaa.", {
              have: oldExt,
              want: DRIVE_VERSION,
            })}
          </Typography>
        )}
        {extId && (
          <FormControlLabel
            control={<Checkbox checked={inChrome} onChange={(e) => setInChrome(e.target.checked)} />}
            label={t("Run it in my Chrome (my own sessions, with the Walaa extension)")}
          />
        )}
        {inChrome ? (
          <Typography variant="body2" color="text.secondary">
            {t(
              "Keep Chrome open at that time. Walaa waits up to 2½ minutes for it; if Chrome is closed, the run stops and History says why.",
            )}
          </Typography>
        ) : (
          <FormControlLabel
            control={<Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} />}
            label={t("Show the browser when it runs")}
          />
        )}
        {tested === false && (
          <Alert
            severity="info"
            action={
              <Button
                color="inherit"
                sx={{ minHeight: 44 }}
                component={RouterLink}
                to={`/teach/${encodeURIComponent(skill.name)}/try`}
              >
                {t("Try it now")}
              </Button>
            }
          >
            {t("Test it once first: a task runs on its own only after one test passed.")}
          </Alert>
        )}
        <Box>
          <Button variant="contained" onClick={turnOn} disabled={tested === false}>
            {t("Turn it on")}
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}

/** Change it in words: the AI renames things, rewords steps and adds checkpoints. */
export function EditInWords({
  skill,
  health,
  onChanged,
}: {
  skill: Skill;
  health: Health | null;
  onChanged: (s: Skill) => void;
}) {
  const say = useNotify();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = !!health?.aiReady;

  async function update() {
    if (!text.trim()) return say(t("Write what you want to change."), true);
    setBusy(true);
    try {
      const s = await api.editSkill(skill.name, text);
      say(s.ai?.summary || t("Updated."));
      setText("");
      onChanged(s);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Change it in words")}
      </Typography>
      <Stack spacing={1.5}>
        <TextField
          multiline
          minRows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("e.g. Call the search box “anime name”, and ask me before opening a video")}
          slotProps={{ htmlInput: { maxLength: 1000 } }}
        />
        <Box>
          <Button variant="contained" disabled={!ready || busy} onClick={update}>
            {busy ? t("Updating…") : t("Update skill")}
          </Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          {ready ? (
            t("{name} can rename things, reword steps and add checkpoints. To change what a step does, show me the task again.", {
              name: health?.providerLabel || t("The AI"),
            })
          ) : (
            <>
              <Link href="/app/settings">{t("Connect an AI in Settings")}</Link> {t("to edit skills in words.")}
            </>
          )}
        </Typography>
      </Stack>
    </Paper>
  );
}

/** A bloc that runs this skill as one step among others. */
export function blocWith(skill: Skill): string {
  const vars = Object.entries(skill.variables);
  const withValues = vars.length
    ? ` with ${vars.map(([k, v]) => `${k} = "${(v.default ?? "").replace(/"/g, "'")}"`).join(", ")}`
    : "";
  return `bloc "${skill.task.replace(/"/g, "'")} and more"
about "Runs ${skill.name}, then does more with the result"

run skill ${skill.name}${withValues} -> status
if {status} is "done":
  tell me "${skill.name} finished"
else:
  tell me "${skill.name} ended: {status}"
`;
}

export function ExtendCard({ skill }: { skill: Skill }) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Make it part of a bigger task")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          "Use this skill as one step in a bloc: repeat it, run it for a list of values, ask the AI about the result, or chain it with other skills.",
        )}
      </Typography>
      <Button variant="outlined" component={RouterLink} to="/editor" state={{ draft: blocWith(skill) }}>
        {t("Start a bloc with it")}
      </Button>
    </Paper>
  );
}

/** Where the skill runs: your Chrome (the extension), the background browser, or Walaa picks. */
export function EngineCard({ skill, onChanged }: { skill: Skill; onChanged: (s: Skill) => void }) {
  const say = useNotify();
  const engine: Engine = skill.engine ?? "background";
  const account = skill.needsAccount ?? skill.steps.some((s) => s.secret);
  async function change(patch: { engine?: Engine; needsAccount?: boolean }) {
    try {
      onChanged(await api.changeSkill(skill.name, patch));
      say(t("Saved."));
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  const about: Record<Engine, string> = {
    auto: t("In your Chrome when it is open. When Chrome is closed, in the background browser, and the run says so."),
    chrome: t("Always in your own Chrome, with your own sign-ins, in Walaa's tab group. If Chrome is closed, the run says so."),
    background: t("In Walaa's own browser: it works with nobody at the computer, but without your Chrome's sign-ins."),
  };
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Where it runs")}
      </Typography>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={engine}
        onChange={(_, v: Engine | null) => v && change({ engine: v })}
        sx={{ flexWrap: "wrap" }}
      >
        <ToggleButton value="auto">{t("Automatic")}</ToggleButton>
        <ToggleButton value="chrome">{t("My Chrome")}</ToggleButton>
        <ToggleButton value="background">{t("Background browser")}</ToggleButton>
      </ToggleButtonGroup>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {about[engine]}
      </Typography>
      <FormControlLabel
        sx={{ mt: 1 }}
        control={<Checkbox checked={account} onChange={(e) => change({ needsAccount: e.target.checked })} />}
        label={t("It uses my account on {sites}", { sites: (skill.allowedHosts ?? []).join(", ") || t("its site") })}
      />
      <Typography variant="body2" color="text.secondary">
        {t("Then Walaa never moves it off your Chrome by itself: if Chrome is closed, the run stops and says why.")}
      </Typography>
    </Paper>
  );
}

/** How long the task takes by hand, for "I saved you … this week". */
export function TimeCard({ skill }: { skill: Skill }) {
  const say = useNotify();
  const [minutes, setMinutes] = useState(skill.minutesSaved ? String(skill.minutesSaved) : "");
  async function save() {
    const v = parseFloat(minutes);
    try {
      await api.changeSkill(skill.name, { minutesSaved: v > 0 ? v : null });
      say(t("Saved. I'll count the time I save you."));
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Time it takes you")}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <TextField
          size="small"
          type="number"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          placeholder="min"
          sx={{ width: 100 }}
          slotProps={{ htmlInput: { min: 1, max: 600, "aria-label": t("Minutes by hand") } }}
        />
        <Typography variant="body2" color="text.secondary">
          {t("minutes by hand")}
        </Typography>
        <Button onClick={save}>{t("Save")}</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t("Counted in “I saved you … this week” on Home.")}
      </Typography>
    </Paper>
  );
}

/** What the AI changed when it wrote or edited the skill. */
export function AiChanges({ skill }: { skill: Skill }) {
  const changes = skill.ai?.changes;
  if (!changes) return null;
  const del = { color: "error.main" };
  const add = { color: "success.main" };
  return (
    <Accordion variant="outlined" disableGutters>
      <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {t("What the AI changed")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ alignSelf: "center", mr: 1 }}>
          {changes.length ? plural(changes.length, "change") : "nothing"}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        {skill.ai?.request && (
          <Typography variant="body2">{t("You asked: “{request}”", { request: skill.ai.request })}</Typography>
        )}
        {skill.ai?.summary && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {skill.ai.summary}
          </Typography>
        )}
        <Box sx={{ fontFamily: "monospace", fontSize: 13, whiteSpace: "pre-wrap" }}>
          {changes.map((x, i) =>
            x.kind === "variable" ? (
              <Box key={i} sx={{ mb: 0.5 }}>
                <Box sx={del}>
                  - {x.from} ({x.fromLabel})
                </Box>
                <Box sx={add}>
                  + {x.to} ({x.toLabel})
                </Box>
              </Box>
            ) : x.kind === "description" ? (
              <Box key={i} sx={{ mb: 0.5 }}>
                <Box>step {x.step}</Box>
                <Box sx={del}>- {x.from}</Box>
                <Box sx={add}>+ {x.to}</Box>
              </Box>
            ) : (
              <Box key={i} sx={{ mb: 0.5 }}>
                <Box>step {x.step}</Box>
                <Box sx={add}>{t("+ asks you first: {reason}", { reason: x.reason })}</Box>
              </Box>
            ),
          )}
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}
