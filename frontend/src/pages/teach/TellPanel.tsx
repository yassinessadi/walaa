import AddOutlined from "@mui/icons-material/AddOutlined";
import CloseOutlined from "@mui/icons-material/CloseOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type TeachPlan, type TellPlan } from "../../api";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { cronText } from "../../words";
import PlanFlow from "../home/PlanFlow";
import { big, card, label, main, soft, toneColor } from "./look";
import { WEEKDAYS, WHEN_CHOICES, blocRequest, emptyPlan, siteOf, whenCron } from "./plan";

const EXAMPLES = [
  "Every Monday I copy unpaid invoices from my sheet and email each client a reminder",
  "When a lead fills my contact form, I add them to a Google Sheet",
  "Every morning I check the new orders in my shop and copy them to my sheet",
];

/** A list you can change: the steps, or when it asks you first. */
function EditList({
  items,
  onChange,
  name,
  add,
}: {
  items: string[];
  onChange: (x: string[]) => void;
  name: (n: number) => string;
  add: string;
}) {
  return (
    <Stack spacing={1}>
      {items.map((s, i) => (
        <Stack key={i} direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
          <TextField
            size="small"
            fullWidth
            multiline
            value={s}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            slotProps={{ htmlInput: { dir: "auto", maxLength: 200, "aria-label": name(i + 1) } }}
          />
          <IconButton
            aria-label={t("Remove {what}", { what: name(i + 1) })}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            sx={{ width: 44, height: 44 }}
          >
            <CloseOutlined fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Box>
        <Button startIcon={<AddOutlined />} sx={big} onClick={() => onChange([...items, ""])}>
          {add}
        </Button>
      </Box>
    </Stack>
  );
}

/** Teach → Tell: say what you do, see what Walaa understood, change any part, and go on the
 *  way that fits: with Walaa's tools (no recording), or by showing it once. */
export default function TellPanel({
  aiReady,
  provider,
  initial,
  onShow,
  onSkip,
}: {
  aiReady: boolean;
  provider: string;
  initial: string;
  onShow: (plan: TeachPlan) => void;
  onSkip: () => void;
}) {
  const say = useNotify();
  const [text, setText] = useState(initial);
  const [plan, setPlan] = useState<TellPlan | null>(null);
  const [answer, setAnswer] = useState("");
  const [thinking, setThinking] = useState<number | null>(null); // since when
  const [now, setNow] = useState(Date.now());
  const [failed, setFailed] = useState<string | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [newSite, setNewSite] = useState("");
  const [building, setBuilding] = useState<string | null>(null); // the request PlanFlow writes from
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (thinking === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [thinking]);
  useEffect(() => () => ctrl.current?.abort(), []);

  async function understand(withAnswer = "") {
    const words = text.trim();
    if (words.length < 3) return say(t("Tell me the task in a few words first."), true);
    setFailed(null);
    setBuilding(null);
    if (!aiReady) {
      setPlan(emptyPlan(words));
      return;
    }
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setThinking(Date.now());
    setNow(Date.now());
    try {
      const p = await api.tellUnderstand(words, withAnswer, c.signal);
      setPlan(p);
      setValues(p.missing.map(() => ""));
      setAnswer("");
    } catch (err) {
      if (c.signal.aborted) return;
      setFailed(messageOf(err));
    } finally {
      if (ctrl.current === c) setThinking(null);
    }
  }

  function cancel() {
    ctrl.current?.abort();
    setThinking(null);
    say(t("Stopped. Nothing was changed."));
  }

  const change = (part: Partial<TellPlan>) => setPlan((p) => (p ? { ...p, ...part } : p));
  const changeWhen = (part: Partial<TellPlan["when"]>) =>
    setPlan((p) => {
      if (!p) return p;
      const w = { ...p.when, ...part };
      if (w.choice !== "when_i_ask" && !w.time) w.time = "09:00";
      if (w.choice === "every_week" && !WEEKDAYS.includes(w.day)) w.day = "monday";
      if (w.choice === "every_month" && !/^\d+$/.test(w.day)) w.day = "1";
      return { ...p, when: { ...w, cron: whenCron(w.choice, w.time, w.day) } };
    });

  function addSite() {
    const host = siteOf(newSite);
    if (!host) return say(t("Write a site name like shop.example.com"), true);
    if (plan && !plan.sites.includes(host)) change({ sites: [...plan.sites, host] });
    setNewSite("");
  }

  async function showOnce() {
    if (!plan) return;
    if (!plan.sites.length) return say(t("Add the website it happens on first."), true);
    const cron = whenCron(plan.when.choice, plan.when.time, plan.when.day);
    try {
      const saved = await api.setTeachPlan({
        task: plan.task.trim() || text.trim().slice(0, 60),
        sites: plan.sites,
        minutes: null,
        when: cron ? cronText(cron) : "",
        cron,
        steps: plan.steps.filter((s) => s.trim()),
        asksFirst: plan.asksFirst.filter((s) => s.trim()),
      });
      onShow(saved);
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  const secs = thinking === null ? 0 : Math.max(0, Math.round((now - thinking) / 1000));
  const keyless = plan?.tools.filter((x) => x.needsKey) ?? [];

  return (
    <Box
      sx={{
        display: "grid",
        gap: 2.5,
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" },
        alignItems: "start",
      }}
    >
      <Box component="section" aria-label={t("Describe the task")} sx={card}>
        <Stack spacing={1.5}>
          <TextField
            multiline
            minRows={4}
            maxRows={10}
            fullWidth
            label={t("Describe the task in your own words")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void understand();
            }}
            slotProps={{ htmlInput: { maxLength: 2000, dir: "auto" } }}
          />
          <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
            <Button variant="contained" sx={main} disabled={thinking !== null} onClick={() => void understand()}>
              {t("Understand it")}
            </Button>
            <Button variant="outlined" sx={big} onClick={onSkip}>
              {t("Skip, just watch me do it")}
            </Button>
          </Stack>
          <Typography variant="body2" sx={label}>
            {t("For example:")}
          </Typography>
          <Stack spacing={1}>
            {EXAMPLES.map((s) => (
              <Chip
                key={s}
                label={t(s)}
                onClick={() => setText(t(s))}
                sx={{
                  height: "auto",
                  minHeight: 44,
                  py: 0.75,
                  justifyContent: "flex-start",
                  "& .MuiChip-label": { whiteSpace: "normal" },
                }}
              />
            ))}
          </Stack>
        </Stack>
      </Box>

      <Box component="section" aria-label={t("What I understood")} aria-live="polite" sx={card}>
        <Typography variant="h6" component="h2" gutterBottom>
          {t("What I understood")}
        </Typography>
        {thinking !== null ? (
          <Stack spacing={1.5}>
            <Typography sx={soft}>
              {t("Thinking with {name}… {s} s", { name: "\u2068" + (provider || t("the AI")) + "\u2069", s: secs })}
            </Typography>
            <LinearProgress aria-label={t("Thinking")} />
            {secs > 8 && (
              <Typography variant="body2" sx={label}>
                {t("A model on this computer can take a minute.")}
              </Typography>
            )}
            <Box>
              <Button variant="outlined" sx={big} onClick={cancel}>
                {t("Cancel")}
              </Button>
            </Box>
          </Stack>
        ) : failed ? (
          <Stack spacing={1.5}>
            <Alert severity="warning">{t("I couldn't work it out: {error}", { error: t(failed) })}</Alert>
            <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
              <Button variant="contained" sx={main} onClick={() => void understand()}>
                {t("Try again")}
              </Button>
              <Button variant="outlined" sx={big} onClick={() => (setFailed(null), setPlan(emptyPlan(text)))}>
                {t("Fill it in myself")}
              </Button>
            </Stack>
          </Stack>
        ) : !plan ? (
          <Stack spacing={1.5}>
            {!aiReady && (
              <Alert severity="info">
                {t("No AI is connected, so you fill in what I understood yourself.")}{" "}
                <Link component={RouterLink} to="/settings">
                  {t("Connect one in Settings")}
                </Link>
              </Alert>
            )}
            <Typography sx={soft}>{t("Tell me the task, and I'll show you here what I understood.")}</Typography>
          </Stack>
        ) : !plan.ok ? (
          <Stack
            component="form"
            spacing={1.5}
            onSubmit={(e) => {
              e.preventDefault();
              void understand(answer);
            }}
          >
            <Typography sx={{ fontWeight: 600 }} dir="auto">
              {plan.question}
            </Typography>
            <TextField
              size="small"
              label={t("Your answer")}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 500, dir: "auto" } }}
            />
            <Box>
              <Button type="submit" variant="contained" sx={main} disabled={!answer.trim()}>
                {t("Answer")}
              </Button>
            </Box>
          </Stack>
        ) : building ? (
          <Stack spacing={1}>
            <PlanFlow request={building} known={{ goal: plan.task, questions: [] }} onDone={() => setBuilding(null)} />
          </Stack>
        ) : (
          <Stack spacing={2.25}>
            {!aiReady && <Alert severity="info">{t("No AI is connected, so you fill in what I understood yourself.")}</Alert>}
            <TextField
              size="small"
              label={t("Task name")}
              value={plan.task}
              onChange={(e) => change({ task: e.target.value })}
              slotProps={{ htmlInput: { maxLength: 80, dir: "auto" } }}
            />

            <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
              <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>
                {t("When")}
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={plan.when.choice}
                onChange={(_, v) => v && changeWhen({ choice: v })}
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
                {WHEN_CHOICES.map(([v, l]) => (
                  <ToggleButton key={v} value={v}>
                    {t(l)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              {plan.when.choice !== "when_i_ask" && (
                <Stack direction="row" spacing={1} sx={{ mt: 1.25, flexWrap: "wrap", gap: 1 }}>
                  <TextField
                    size="small"
                    type="time"
                    label={t("Time")}
                    value={plan.when.time}
                    onChange={(e) => changeWhen({ time: e.target.value })}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                  {plan.when.choice === "every_week" && (
                    <TextField
                      select
                      size="small"
                      label={t("Day")}
                      value={plan.when.day}
                      onChange={(e) => changeWhen({ day: e.target.value })}
                      sx={{ minWidth: 150 }}
                    >
                      {WEEKDAYS.map((d) => (
                        <MenuItem key={d} value={d}>
                          {t(d[0].toUpperCase() + d.slice(1))}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                  {plan.when.choice === "every_month" && (
                    <TextField
                      select
                      size="small"
                      label={t("Day of the month")}
                      value={plan.when.day}
                      onChange={(e) => changeWhen({ day: e.target.value })}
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
              )}
            </Box>

            <Box>
              <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
                {t("What I will do")}
              </Typography>
              <EditList
                items={plan.steps}
                onChange={(steps) => change({ steps })}
                name={(n) => t("Step {n}", { n })}
                add={t("Add a step")}
              />
            </Box>

            <Box>
              <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
                {t("Only on")}
              </Typography>
              {plan.sites.length > 0 ? (
                <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", mb: 1 }}>
                  {plan.sites.map((h) => (
                    <Chip
                      key={h}
                      label={h}
                      onDelete={() => change({ sites: plan.sites.filter((x) => x !== h) })}
                      sx={{ minHeight: 36 }}
                    />
                  ))}
                </Stack>
              ) : (
                <Typography variant="body2" sx={[label, { mb: 1 }]}>
                  {plan.route === "tools" ? t("No website of yours: Walaa's tools do it.") : t("No website yet.")}
                </Typography>
              )}
              <Stack
                direction="row"
                spacing={1}
                component="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  addSite();
                }}
              >
                <TextField
                  size="small"
                  fullWidth
                  placeholder="shop.example.com"
                  value={newSite}
                  onChange={(e) => setNewSite(e.target.value)}
                  slotProps={{ htmlInput: { "aria-label": t("Add a site"), dir: "ltr" } }}
                />
                <Button type="submit" variant="outlined" sx={big}>
                  {t("Add")}
                </Button>
              </Stack>
            </Box>

            <Box>
              <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
                {t("I ask you first")}
              </Typography>
              <EditList
                items={plan.asksFirst}
                onChange={(asksFirst) => change({ asksFirst })}
                name={(n) => t("Ask first {n}", { n })}
                add={t("Add a moment to ask")}
              />
              <Typography variant="body2" sx={[label, { mt: 0.5 }]}>
                {t("Sending, paying and deleting always ask you, even if it isn't listed here.")}
              </Typography>
            </Box>

            {plan.skill && (
              <Alert severity="info">
                {t("You already have a skill that does this:")}{" "}
                <Link component={RouterLink} to={`/skills/${encodeURIComponent(plan.skill)}`}>
                  {plan.skill}
                </Link>
              </Alert>
            )}

            {plan.route === "tools" ? (
              <Stack spacing={1.25} sx={{ p: 1.5, borderRadius: "12px", bgcolor: "action.hover" }}>
                <Typography variant="h6" component="h3" sx={toneColor("ok")}>
                  {t("No recording needed.")}
                </Typography>
                {plan.why && (
                  <Typography sx={soft} dir="auto">
                    {plan.why}
                  </Typography>
                )}
                <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
                  {plan.tools.map((x) => (
                    <Chip key={x.name} size="small" label={x.title} />
                  ))}
                </Stack>
                {keyless.map((x) => (
                  <Alert key={x.name} severity="warning">
                    {t("{tool} needs its key ({key}) before it can run.", { tool: x.title, key: x.needsKey ?? "" })}{" "}
                    <Link component={RouterLink} to="/tools">
                      {t("Add it in Tools")}
                    </Link>
                  </Alert>
                ))}
                {plan.missing.map((m, i) => (
                  <TextField
                    key={m.ask}
                    size="small"
                    label={m.ask}
                    placeholder={m.example}
                    value={values[i] ?? ""}
                    onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
                    slotProps={{ htmlInput: { maxLength: 500, dir: "auto" } }}
                  />
                ))}
                <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
                  <Button variant="contained" sx={main} onClick={() => setBuilding(blocRequest(plan, text, values))}>
                    {t("Build it")}
                  </Button>
                  <Button sx={big} onClick={() => change({ route: "show", why: "" })}>
                    {t("Show it to me instead")}
                  </Button>
                </Stack>
              </Stack>
            ) : (
              <Stack spacing={1.25} sx={{ p: 1.5, borderRadius: "12px", bgcolor: "action.hover" }}>
                <Typography variant="h6" component="h3">
                  {t("I need to see it once.")}
                </Typography>
                <Typography sx={soft} dir="auto">
                  {plan.why || t("It happens on your own website, so I learn it by watching you do it once.")}
                </Typography>
                <Box>
                  <Button variant="contained" sx={main} onClick={() => void showOnce()}>
                    {t("Show Walaa once")}
                  </Button>
                </Box>
              </Stack>
            )}
          </Stack>
        )}
      </Box>
    </Box>
  );
}
