// The smaller cards of a skill's page: its run record, schedules, changes in words, time, and the AI's changes.
import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Link,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type Health, type RunStats, type Schedule, type Skill } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { TZ_CITY, cronOf, cronText, nextText, plural, when } from "../../words";
import { useValues } from "./RunDialog";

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
  const say = useNotify();
  const [open, setOpen] = useState(false);
  if (!stats.total)
    return (
      <Typography variant="body2" color="text.secondary">
        It hasn't run yet. Press Test run to try it with the browser visible.
      </Typography>
    );

  async function clear(filter: { status?: "failed"; olderThanDays?: number }, what: string) {
    setOpen(false);
    try {
      const r = await api.clearRuns(skill.name, filter);
      say(`Removed ${plural(r.removed, "run")}${what}.`);
      onCleared();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2, display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
      <Stat value={stats.total} label={stats.total === 1 ? "run" : "runs"} />
      <Stat value={`${stats.successRate ?? 0}%`} label="finished" />
      <Stat value={stats.failed ?? 0} label="failed" />
      <Stat value={when(stats.lastAt) || "—"} label="last run" />
      {stats.lastScore?.total ? (
        <Stat
          value={`${stats.lastScore.done} of ${stats.lastScore.total}`}
          label="steps went like you showed"
          title="Steps of the last run that went the way you showed them"
        />
      ) : null}
      <Stack direction="row" spacing={1} sx={{ ml: "auto" }}>
        <Button variant="outlined" href={`/classic#history/${encodeURIComponent(skill.name)}`}>
          See runs
        </Button>
        <Button color="error" onClick={() => setOpen(true)}>
          Clear history
        </Button>
      </Stack>
      <Dialog open={open} onClose={() => setOpen(false)}>
        <DialogTitle>Clear history of “{skill.task}”</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Only run logs are removed. Skills, schedules and recordings stay. “I saved you…” on Home counts only the runs that are
            left.
          </DialogContentText>
          <Stack spacing={1}>
            <Button variant="outlined" onClick={() => clear({ status: "failed" }, " that failed")}>
              Failed runs
            </Button>
            <Button variant="outlined" onClick={() => clear({ olderThanDays: 30 }, " older than 30 days")}>
              Runs older than 30 days
            </Button>
            <Button variant="outlined" color="error" onClick={() => clear({}, "")}>
              Every run of this skill
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>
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

  async function turnOn() {
    const days = PRESETS.find((p) => p[0] === preset)![2];
    try {
      const sch = await api.addSchedule(skill.name, cronOf(time, days), values, show);
      say(`It's on. Next run ${nextText(sch.nextRun)}.`);
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  async function turnOff(id: string) {
    try {
      await api.removeSchedule(id);
      say("Turned off.");
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        Run it on its own
      </Typography>
      <Stack spacing={1.5}>
        {mine.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Not scheduled: it runs only when you press Test run.
          </Typography>
        )}
        {mine.map((x) => (
          <Stack key={x.id} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
            <Typography variant="body2">
              <Box component="b" sx={{ color: "success.main" }}>
                On · {cronText(x.cron)}
              </Box>{" "}
              <Box component="span" sx={{ color: "text.secondary" }}>
                · next {nextText(x.nextRun)}
              </Box>
            </Typography>
            <Button size="small" color="error" onClick={() => turnOff(x.id)}>
              Turn off
            </Button>
          </Stack>
        ))}
        <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v) => v && setPreset(v)} aria-label="How often">
          {PRESETS.map(([key, label]) => (
            <ToggleButton key={key} value={key}>
              {label}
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
              <Typography variant="body2">Values to use each time</Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={1.5}>{fields}</Stack>
            </AccordionDetails>
          </Accordion>
        )}
        <FormControlLabel
          control={<Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} />}
          label="Show the browser when it runs"
        />
        <Box>
          <Button variant="contained" onClick={turnOn}>
            Turn it on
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
    if (!text.trim()) return say("Write what you want to change.", true);
    setBusy(true);
    try {
      const s = await api.editSkill(skill.name, text);
      say(s.ai?.summary || "Updated.");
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
        Change it in words
      </Typography>
      <Stack spacing={1.5}>
        <TextField
          multiline
          minRows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Call the search box “anime name”, and ask me before opening a video"
          slotProps={{ htmlInput: { maxLength: 1000 } }}
        />
        <Box>
          <Button variant="contained" disabled={!ready || busy} onClick={update}>
            {busy ? "Updating…" : "Update skill"}
          </Button>
        </Box>
        <Typography variant="body2" color="text.secondary">
          {ready ? (
            `${health?.providerLabel || "The AI"} can rename things, reword steps and add checkpoints. To change what a step does, show me the task again.`
          ) : (
            <>
              <Link href="/classic#settings">Connect an AI in Settings</Link> to edit skills in words.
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
        Make it part of a bigger task
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Use this skill as one step in a bloc: repeat it, run it for a list of values, ask the AI about the result, or chain it
        with other skills.
      </Typography>
      <Button variant="outlined" component={RouterLink} to="/editor" state={{ draft: blocWith(skill) }}>
        Start a bloc with it
      </Button>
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
      say("Saved. I'll count the time I save you.");
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        Time it takes you
      </Typography>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <TextField
          size="small"
          type="number"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          placeholder="min"
          sx={{ width: 100 }}
          slotProps={{ htmlInput: { min: 1, max: 600, "aria-label": "Minutes by hand" } }}
        />
        <Typography variant="body2" color="text.secondary">
          minutes by hand
        </Typography>
        <Button onClick={save}>Save</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        Counted in “I saved you … this week” on Home.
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
          What the AI changed
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ alignSelf: "center", mr: 1 }}>
          {changes.length ? plural(changes.length, "change") : "nothing"}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        {skill.ai?.request && <Typography variant="body2">You asked: “{skill.ai.request}”</Typography>}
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
                <Box sx={add}>+ asks you first: {x.reason}</Box>
              </Box>
            ),
          )}
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}
