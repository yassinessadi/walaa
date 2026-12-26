import {
  Alert,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormLabel,
  LinearProgress,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router";
import { api, type Schedule, type TestState, type WhenChoice } from "../../api";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { cronText, nextText } from "../../words";
import { big, card, label, main, page, soft } from "./look";
import { WEEKDAYS, WHEN_CHOICES, relaxSentence, whenCron, whenFromCron, type AskIn, type IfMissed } from "./plan";
import TeachSteps from "./TeachSteps";

const CHOICES = WHEN_CHOICES.filter(([v]) => v !== "when_i_ask");
type When = { choice: WhenChoice; time: string; day: string };

const MISSED: [IfMissed, string][] = [
  ["run", "Do it when the computer is back"],
  ["tell", "Skip that time and tell me"],
  ["skip", "Skip that time"],
];

/** Teach → Relax: when it runs on its own, what happens if the computer was off, and where it
 *  asks for your yes. One sentence sums it up; Turn it on puts it in Automations. */
export default function RelaxPage() {
  const name = useParams().skill ?? "";
  const navigate = useNavigate();
  const say = useNotify();
  const [data, setData] = useState<TestState | null>(null);
  const [error, setError] = useState("");
  const [telegram, setTelegram] = useState(false);
  const [mine, setMine] = useState<Schedule[]>([]);
  const [when, setWhen] = useState<When>({ choice: "every_week", time: "09:00", day: "monday" });
  const [ifMissed, setIfMissed] = useState<IfMissed>("run");
  const [askIn, setAskIn] = useState<AskIn>("walaa");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const d = await api.testState(name);
      setData(d);
      setValues(Object.fromEntries(Object.entries(d.variables).map(([k, v]) => [k, v.default ?? ""])));
    } catch (err) {
      setError(messageOf(err));
    }
  }, [name]);
  useEffect(() => {
    void load();
    // what you said in Tell, if it ran on its own
    api
      .teachPlan()
      .then((p) => {
        const w = whenFromCron(p?.cron);
        if (w) setWhen(w);
      })
      .catch(() => {});
    api
      .settings()
      .then((s) => {
        const on = !!(s.telegram?.connected && s.telegram?.paired);
        setTelegram(on);
        if (on) setAskIn("telegram");
      })
      .catch(() => {});
    api
      .schedules()
      .then((s) => setMine(s.schedules.filter((x) => x.skill === name && x.enabled !== false)))
      .catch(() => {});
  }, [load, name]);

  const change = (w: Partial<When>) =>
    setWhen((x) => {
      const next = { ...x, ...w };
      if (next.choice === "every_week" && !WEEKDAYS.includes(next.day)) next.day = "monday";
      if (next.choice === "every_month" && !/^\d+$/.test(next.day)) next.day = "1";
      return next;
    });

  async function turnOn() {
    const cron = whenCron(when.choice, when.time, when.day);
    if (!cron) return;
    setBusy(true);
    try {
      const sch = await api.relax(name, cron, values, ifMissed, askIn);
      say(t("It's on. Next run {nextText}.", { nextText: nextText(sch.nextRun) }));
      navigate("/automations");
    } catch (err) {
      say(messageOf(err), true);
      setBusy(false);
    }
  }

  const task = data?.task || name;
  return (
    <Stack spacing={3} sx={[page, { maxWidth: 1100 }]}>
      <TeachSteps active={3} skill={name} reached={3} />
      <Typography variant="h4" component="h1" sx={{ fontFamily: "'Space Grotesk', Inter, sans-serif", fontWeight: 700 }}>
        {t("Let it run on its own")}
      </Typography>

      {error ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" sx={big} onClick={() => void load()}>
              {t("Try again")}
            </Button>
          }
        >
          {error}
        </Alert>
      ) : !data ? (
        <LinearProgress aria-label={t("Loading")} />
      ) : !data.passed ? (
        <Box sx={card}>
          <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
            <Typography sx={soft}>
              {t("“{task}” runs on its own only after one test passed and you said it was right.", { task })}
            </Typography>
            <Button variant="contained" sx={main} component={RouterLink} to={`/teach/${encodeURIComponent(name)}/try`}>
              {t("Test it once first")}
            </Button>
          </Stack>
        </Box>
      ) : (
        <Box
          sx={{
            display: "grid",
            gap: 2.5,
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 3fr) minmax(0, 2fr)" },
            alignItems: "start",
          }}
        >
          <Stack spacing={3} sx={card}>
            {mine.length > 0 && (
              <Alert severity="info">
                {t("It already runs: {how}. Turning it on again adds another time.", {
                  how: mine.map((s) => cronText(s.cron)).join(", "),
                })}{" "}
                <Link component={RouterLink} to="/automations">
                  {t("See Automations")}
                </Link>
              </Alert>
            )}

            <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
              <Typography component="legend" variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {t("When it runs")}
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={when.choice}
                onChange={(_, v) => v && change({ choice: v })}
                aria-label={t("When it runs")}
                sx={{
                  flexWrap: "wrap",
                  gap: 0.75,
                  "& .MuiToggleButtonGroup-grouped, & .MuiToggleButtonGroup-grouped:not(:first-of-type)": {
                    minHeight: 44,
                    m: 0,
                    border: 1,
                    borderColor: "divider",
                    borderRadius: 1,
                  },
                  "& .MuiToggleButtonGroup-grouped.Mui-selected": { borderColor: "primary.main" },
                }}
              >
                {CHOICES.map(([v, l]) => (
                  <ToggleButton key={v} value={v}>
                    {t(l)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Stack direction="row" sx={{ mt: 1.5, flexWrap: "wrap", gap: 1 }}>
                <TextField
                  size="small"
                  type="time"
                  label={t("Time")}
                  value={when.time}
                  onChange={(e) => change({ time: e.target.value })}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
                {when.choice === "every_week" && (
                  <TextField
                    select
                    size="small"
                    label={t("Day")}
                    value={when.day}
                    onChange={(e) => change({ day: e.target.value })}
                    sx={{ minWidth: 150 }}
                  >
                    {WEEKDAYS.map((d) => (
                      <MenuItem key={d} value={d}>
                        {t(d[0].toUpperCase() + d.slice(1))}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                {when.choice === "every_month" && (
                  <TextField
                    select
                    size="small"
                    label={t("Day of the month")}
                    value={when.day}
                    onChange={(e) => change({ day: e.target.value })}
                    sx={{ minWidth: 150 }}
                  >
                    {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((d) => (
                      <MenuItem key={d} value={d}>
                        {d}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </Stack>
            </Box>

            <FormControl>
              <FormLabel id="missed" sx={{ fontWeight: 700, color: "text.primary", mb: 0.5 }}>
                {t("If the computer was off at that time")}
              </FormLabel>
              <RadioGroup aria-labelledby="missed" value={ifMissed} onChange={(e) => setIfMissed(e.target.value as IfMissed)}>
                {MISSED.map(([v, l]) => (
                  <FormControlLabel key={v} value={v} control={<Radio />} label={t(l)} sx={{ minHeight: 44 }} />
                ))}
              </RadioGroup>
            </FormControl>

            <FormControl>
              <FormLabel id="ask" sx={{ fontWeight: 700, color: "text.primary", mb: 0.5 }}>
                {t("Where I ask for your yes")}
              </FormLabel>
              <RadioGroup aria-labelledby="ask" value={askIn} onChange={(e) => setAskIn(e.target.value as AskIn)}>
                <FormControlLabel
                  value="telegram"
                  disabled={!telegram}
                  control={<Radio />}
                  label={t("On Telegram")}
                  sx={{ minHeight: 44 }}
                />
                <FormControlLabel value="walaa" control={<Radio />} label={t("In Walaa (Needs you)")} sx={{ minHeight: 44 }} />
              </RadioGroup>
              {!telegram && (
                <Typography variant="body2" sx={label}>
                  {t("Telegram isn't connected.")}{" "}
                  <Link component={RouterLink} to="/settings">
                    {t("Connect it in Settings")}
                  </Link>
                </Typography>
              )}
            </FormControl>

            {Object.keys(data.variables).length > 0 && (
              <Stack spacing={1.25}>
                <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>
                  {t("It will use")}
                </Typography>
                {Object.entries(data.variables).map(([k, v]) => (
                  <TextField
                    key={k}
                    size="small"
                    label={v.label || k}
                    value={values[k] ?? ""}
                    onChange={(e) => setValues((x) => ({ ...x, [k]: e.target.value }))}
                    slotProps={{ htmlInput: { dir: "auto", maxLength: 2000 } }}
                  />
                ))}
              </Stack>
            )}
          </Stack>

          <Stack spacing={2} sx={[card, { position: { md: "sticky" }, top: { md: 16 } }]}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>
              {t("In one sentence")}
            </Typography>
            <Typography aria-live="polite" sx={{ fontSize: 17, lineHeight: 1.6 }}>
              {relaxSentence(t, task, when, ifMissed, askIn)}
            </Typography>
            <Button variant="contained" sx={main} disabled={busy} onClick={() => void turnOn()}>
              {t("Turn it on")}
            </Button>
            <Typography variant="body2" sx={label}>
              {t("You can turn it off any time in Automations.")}
            </Typography>
          </Stack>
        </Box>
      )}
    </Stack>
  );
}
