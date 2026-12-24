import CloseOutlined from "@mui/icons-material/CloseOutlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  Link,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from "react-router";
import { api, type Health, type Recording, type TeachPlan } from "../api";
import { messageOf, useNotify } from "../notify";
import { when } from "../words";
import { t as tr } from "../i18n";
import { TRY_VERSION, atLeast, toExtension } from "../extension";

const SUGGESTIONS = [
  "Every morning I search YouTube for new anime episodes and open the first result",
  "Every Monday I copy unpaid invoices from my sheet and email each client a reminder",
  "When a lead fills my contact form, I add them to a Google Sheet",
];

interface Message {
  who: "you" | "walaa";
  text: string;
  sites?: string[];
  extra?: string;
}

const firstWords = (text: string) => text.split(/\s+/).slice(0, 6).join(" ");

/** What I understood: the task, the sites to watch and the time it takes, before anything is recorded. */
function Understood({
  plan,
  showing,
  onShow,
  onReset,
  onShown,
  aiReady,
  description,
}: {
  plan: TeachPlan | null;
  showing: boolean;
  onShow: (p: TeachPlan) => void;
  onReset: () => void;
  onShown: (recording: string) => void;
  aiReady: boolean;
  description: string;
}) {
  const say = useNotify();
  const [watching, setWatching] = useState(false);
  const [mode, setMode] = useState<"show" | "try">("show");
  const [lines, setLines] = useState<string[]>([]);
  // Let the AI look at the page too (a local model that sees pictures: the picture stays here).
  const [look, setLook] = useState<{ can: boolean; why: string } | null>(null);
  const [useLook, setUseLook] = useState(true);
  // Try it in your own Chrome (your sign-ins), when the extension is new enough.
  const [extId, setExtId] = useState<string | null>(null);
  const [oldExt, setOldExt] = useState<string | null>(null); // connected, but too old to try in Chrome
  useEffect(() => {
    if (aiReady)
      api
        .extension()
        .then((e) => {
          const ok = e.connected && !!e.id && atLeast(e.installed, TRY_VERSION);
          setExtId(ok ? e.id! : null);
          setOldExt(e.connected && !ok ? e.installed || "?" : null);
        })
        .catch(() => setExtId(null));
  }, [aiReady]);
  useEffect(() => {
    if (aiReady)
      api
        .canLook()
        .then(setLook)
        .catch(() => setLook(null));
  }, [aiReady]);
  // While Walaa's browser is open: ask the server whether you've finished.
  useEffect(() => {
    let was = false;
    const check = () =>
      api
        .showing()
        .then((s) => {
          setWatching(s.showing);
          setMode(s.mode ?? "show");
          setLines(s.lines ?? []);
          if (was && !s.showing) {
            if (s.last) {
              say(
                s.mode === "try"
                  ? tr("Done. What I did is picked below: press Make skill, then check the steps.")
                  : tr("Got it. Your recording is picked below: press Make skill."),
              );
              onShown(s.last);
            } else say(tr("I didn't see anything on the task's sites, so nothing was saved."), true);
          }
          was = s.showing;
        })
        .catch(() => {});
    void check();
    const timer = window.setInterval(check, 2000);
    return () => window.clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [task, setTask] = useState(plan?.task ?? "");
  const [sites, setSites] = useState((plan?.sites ?? []).join(", "));
  const [minutes, setMinutes] = useState(plan?.minutes ? String(plan.minutes) : "");
  useEffect(() => {
    setTask(plan?.task ?? "");
    setSites((plan?.sites ?? []).join(", "));
    setMinutes(plan?.minutes ? String(plan.minutes) : "");
  }, [plan]);

  if (!plan)
    return (
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography variant="h6" gutterBottom>
          {tr("What I understood")}
        </Typography>
        <Typography color="text.secondary">
          {tr("Tell me the task, and I'll show you here what I'll watch before anything starts.")}
        </Typography>
      </Paper>
    );

  async function show() {
    try {
      const m = parseFloat(minutes);
      const saved = await api.setTeachPlan({
        task: task.trim(),
        sites: sites
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        minutes: m > 0 ? m : null,
        when: plan?.when ?? "",
        cron: plan?.cron ?? null,
      });
      onShow({ ...plan, ...saved });
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  const row = (label: string, value?: string) =>
    value ? (
      <Box sx={{ display: "contents" }}>
        <Typography color="text.secondary">{label}</Typography>
        <Typography>{value}</Typography>
      </Box>
    ) : null;
  const first = plan.sites[0];

  async function openWalaa(how: "show" | "try" | "chrome") {
    const site = sites
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (!site.length) return say(tr("Tell me which site the task starts on first."), true);
    try {
      const url = /^https?:\/\//.test(site[0]) ? site[0] : `https://${site[0]}`;
      const hosts = site.map((h) => h.replace(/^https?:\/\//, "").split("/")[0]);
      if (how === "chrome" && extId) {
        const r = await toExtension<{ ok: boolean; needs?: string[] }>(extId, { kind: "walaa-drive", hosts });
        if (r?.needs?.length) {
          await toExtension(extId, { kind: "walaa-allow", hosts: r.needs, for: "skill" }).catch(() => {});
          return say(
            tr("Allow these sites for Walaa in the Chrome tab that opened, then press Try it in my Chrome again."),
            true,
          );
        }
        await api.tryTask(url, task.trim(), hosts, description || task.trim(), false, true);
        say(tr("I'm trying the task in your Chrome. Answer me in Needs you when I ask."));
      } else if (how === "try") {
        await api.tryTask(url, task.trim(), hosts, description || task.trim(), !!look?.can && useLook);
        say(tr("Walaa's browser is opening. I'll try the task; answer me in Needs you when I ask."));
      } else {
        await api.showTask(url, task.trim(), hosts);
        say(tr("Walaa's browser is opening. Do the task there, then press Done, I finished."));
      }
      setMode(how === "chrome" ? "try" : how);
      setLines([]);
      setWatching(true);
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" gutterBottom>
        {tr("What I understood")}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", gap: 1.5, alignItems: "center", mb: 2 }}>
        <Typography color="text.secondary">{tr("Task")}</Typography>
        <TextField
          size="small"
          value={task}
          onChange={(e) => setTask(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 80, "aria-label": tr("Task name") } }}
        />
        {row("When", plan.when)}
        <Typography color="text.secondary">{tr("Watches")}</Typography>
        <TextField
          size="small"
          value={sites}
          onChange={(e) => setSites(e.target.value)}
          placeholder={tr("www.youtube.com, mail.google.com")}
          slotProps={{ htmlInput: { "aria-label": "Sites" } }}
        />
        {row("Reads", plan.reads)}
        {row("Writes", plan.writes)}
        {row("Sends", plan.sends)}
        <Typography color="text.secondary">{tr("Time")}</Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <TextField
            size="small"
            type="number"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="min"
            sx={{ width: 100 }}
            slotProps={{ htmlInput: { min: 1, max: 600, "aria-label": "Minutes" } }}
          />
          <Typography variant="body2" color="text.secondary">
            {tr("min each time, your estimate")}
          </Typography>
        </Stack>
      </Box>
      {plan.risky && (
        <Alert severity="warning" icon={<LockOutlined />} sx={{ mb: 1.5 }}>
          {tr("I'll always ask you before: {what}.", { what: plan.risky })}
        </Alert>
      )}
      <Typography variant="body2" sx={{ mb: 1.5 }}>
        {plan.showTip || tr("Do the task once, then once more changing only what changes, so I learn which parts vary.")}
      </Typography>
      <Button variant="contained" onClick={show}>
        {showing ? tr("Update") : tr("Show me once")}
      </Button>
      {showing && (
        <Paper sx={{ p: 2, mt: 2, bgcolor: "action.hover" }} elevation={0}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {tr("Now show me")}
          </Typography>
          {watching && mode === "try" ? (
            <Alert
              severity="info"
              sx={{ my: 1 }}
              action={
                <Button color="inherit" size="small" variant="outlined" onClick={() => void api.showDone().catch(() => {})}>
                  {tr("Stop")}
                </Button>
              }
            >
              {tr(
                "I'm trying the task in Walaa's browser. Before anything that sends, pays or deletes, and when I'm stuck, I ask you in",
              )}{" "}
              <Link component={RouterLink} to="/waiting">
                {tr("Needs you")}
              </Link>
              .
              {lines.length > 0 && (
                <Box component="ul" sx={{ pl: 2.5, my: 0.5, "& li": { fontSize: 14 } }}>
                  {lines.slice(-5).map((l, k) => (
                    <li key={k} dir="auto">
                      {l}
                    </li>
                  ))}
                </Box>
              )}
            </Alert>
          ) : watching ? (
            <Alert
              severity="info"
              sx={{ my: 1 }}
              action={
                <Button color="inherit" size="small" variant="outlined" onClick={() => void api.showDone().catch(() => {})}>
                  {tr("Done, I finished")}
                </Button>
              }
            >
              {tr("I'm watching in Walaa's browser window. Do the task there the way you always do it, then press Done.")}
            </Alert>
          ) : (
            <Stack spacing={0.5} sx={{ my: 1 }}>
              <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
                <Button variant="contained" onClick={() => void openWalaa("show")}>
                  {tr("Show me in Walaa's browser")}
                </Button>
                {aiReady && (
                  <Button variant="outlined" onClick={() => void openWalaa("try")}>
                    {tr("Let Walaa try it first")}
                  </Button>
                )}
                {aiReady && extId && (
                  <Button variant="outlined" onClick={() => void openWalaa("chrome")}>
                    {tr("Let Walaa try it in my Chrome")}
                  </Button>
                )}
              </Stack>
              {aiReady && oldExt && (
                <Typography variant="body2" color="text.secondary">
                  {tr(
                    "To try it in your Chrome, update the Walaa extension ({have} → {want}): chrome://extensions, then ⟳ on Walaa.",
                    { have: oldExt, want: TRY_VERSION },
                  )}
                </Typography>
              )}
              {aiReady && look && (
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={look.can && useLook}
                      disabled={!look.can}
                      onChange={(e) => setUseLook(e.target.checked)}
                    />
                  }
                  label={
                    <Typography variant="body2">
                      {look.can
                        ? tr("When it tries, the AI also looks at the page (its picture stays on this computer)")
                        : tr("The AI could also look at the page: {why}", { why: tr(look.why) })}
                    </Typography>
                  }
                />
              )}
              <Typography variant="body2" color="text.secondary">
                {tr("It opens {site}. Nothing to install; your sign-ins in Walaa's browser stay.", {
                  site: first || tr("the site"),
                })}
              </Typography>
            </Stack>
          )}
          <Typography variant="body2" sx={{ fontWeight: 600, mt: 1.5 }}>
            {tr("Or with the Chrome extension:")}
          </Typography>
          <Box component="ol" sx={{ pl: 2.5, my: 1, "& li": { mb: 0.5 } }}>
            <li>{tr("In Chrome, open {site} where the task starts.", { site: first || tr("the site") })}</li>
            <li>
              {tr("Click the Walaa icon. I've filled in the task and sites; press")} <b>{tr("Start watching")}</b>.
            </li>
            <li>
              {tr("Do the task, then press")} <b>{tr("Done, I finished")}</b>.
            </li>
            <li>{tr("Do it once more with different values (another search, another order).")}</li>
          </Box>
          <Typography variant="body2" color="text.secondary">
            {tr("This page turns dark while I watch, so you always know I'm recording.")}
          </Typography>
          <Button size="small" onClick={onReset} sx={{ mt: 1, px: 0 }}>
            {tr("Start over")}
          </Button>
        </Paper>
      )}
    </Paper>
  );
}

/** Pick one or two recordings of the same task, and make a skill from them. */
function Recordings({
  health,
  plan,
  picked: initial,
  justShown,
}: {
  health: Health | null;
  plan: TeachPlan | null;
  picked: string[];
  justShown: string | null;
}) {
  const say = useNotify();
  const navigate = useNavigate();
  const [recs, setRecs] = useState<Recording[]>([]);
  const [picked, setPicked] = useState<string[]>(initial);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [useAi, setUseAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const aiReady = !!health?.aiReady;

  const load = useCallback(
    () =>
      api
        .recordings()
        .then(setRecs)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), 4000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => setPicked((p) => p.filter((id) => recs.some((r) => r.id === id))), [recs]);
  useEffect(() => {
    if (!justShown) return;
    void load().then(() => setPicked((p) => (p.includes(justShown) ? p : [...p.slice(-1), justShown])));
  }, [justShown, load]);

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...(p.length >= 2 ? p.slice(1) : p), id]));

  async function make() {
    setBusy(true);
    try {
      const s = await api.makeSkill(picked, name.trim() || null, aiReady && useAi, plan?.minutes || null);
      await api.clearTeachPlan().catch(() => {});
      say(tr("Learned “{task}”. Review it before it runs on its own.", { task: s.task }));
      navigate(`/skills/${encodeURIComponent(s.name)}`);
    } catch (err) {
      say(messageOf(err), true);
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteRecording(id);
      setConfirm(null);
      void load();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "baseline", mb: 1.5 }}>
        <Typography variant="h6">{tr("Your recordings")}</Typography>
        <Typography variant="caption" color="text.secondary">
          {tr("pick one or two of the same task")}
        </Typography>
      </Stack>
      {recs.length === 0 && <Typography color="text.secondary">{tr("No recordings yet.")}</Typography>}
      <Stack spacing={1}>
        {recs.map((r) => {
          const sel = picked.includes(r.id);
          const empty = r.typed + r.clicks === 0;
          return (
            <Paper
              key={r.id}
              variant="outlined"
              onClick={() => toggle(r.id)}
              sx={{
                p: 1.25,
                display: "flex",
                gap: 1,
                alignItems: "flex-start",
                cursor: "pointer",
                borderColor: sel ? "primary.main" : undefined,
                bgcolor: sel ? "action.selected" : undefined,
              }}
            >
              <Checkbox
                size="small"
                checked={sel}
                tabIndex={-1}
                sx={{ p: 0.25 }}
                slotProps={{ input: { "aria-label": tr("Pick {name}", { name: r.task }) } }}
              />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 500 }}>{r.task}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {tr("{when} · {typed} typed · {clicks} clicks · {join}", {
                    when: when(r.recordedAt),
                    typed: r.typed,
                    clicks: r.clicks,
                    join: r.hosts.join(", "),
                  })}
                </Typography>
                {empty && (
                  <Typography variant="body2" color="warning.main">
                    {tr("Nothing was recorded. Reload the extension and the tab, then try again.")}
                  </Typography>
                )}
              </Box>
              {confirm === r.id ? (
                <Stack direction="row" onClick={(e) => e.stopPropagation()}>
                  <Button size="small" color="error" onClick={() => remove(r.id)}>
                    {tr("Delete")}
                  </Button>
                  <Button size="small" onClick={() => setConfirm(null)}>
                    {tr("Keep")}
                  </Button>
                </Stack>
              ) : (
                <IconButton
                  size="small"
                  aria-label={tr("Delete")}
                  title={tr("Delete this recording")}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirm(r.id);
                  }}
                >
                  <CloseOutlined fontSize="small" />
                </IconButton>
              )}
            </Paper>
          );
        })}
      </Stack>
      {picked.length > 0 && (
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          <TextField
            size="small"
            label={tr("Skill name (optional)")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 40 } }}
          />
          <FormControlLabel
            control={<Checkbox checked={aiReady && useAi} disabled={!aiReady} onChange={(e) => setUseAi(e.target.checked)} />}
            label={
              aiReady
                ? tr("Let {name} name things and check risky steps", { name: health?.providerLabel ?? "" })
                : tr("AI is off (connect one in Settings)")
            }
          />
          <Box>
            <Button variant="contained" disabled={busy} onClick={make}>
              {busy
                ? aiReady && useAi
                  ? tr("Learning… (asking {name})", { name: health?.providerLabel ?? "" })
                  : tr("Learning…")
                : picked.length === 2
                  ? tr("Make skill from both")
                  : tr("Make skill from 1 recording")}
            </Button>
          </Box>
        </Stack>
      )}
    </Paper>
  );
}

/** Teach a new task: tell it, show it once or twice in Chrome, then make it a skill. */
export default function Teach() {
  const state = (useLocation().state ?? {}) as { task?: string; hosts?: string[]; recordings?: string[] };
  const [health, setHealth] = useState<Health | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [params] = useSearchParams();
  // ?task=… comes from a bloc that needs a skill nobody has taught yet
  const [text, setText] = useState(state.task ?? params.get("task")?.slice(0, 500) ?? "");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<TeachPlan | null>(state.task && state.hosts ? { task: state.task, sites: state.hosts } : null);
  const [showing, setShowing] = useState(false);
  const [justShown, setJustShown] = useState<string | null>(null);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => {});
    // A task you were in the middle of showing (the extension reads the same plan).
    api
      .teachPlan()
      .then((p) => {
        if (p && !state.task) {
          setPlan(p);
          setShowing(true);
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    const t = text.trim();
    if (!t) return;
    const mine: Message = { who: "you", text: t };
    setText("");
    if (!health?.aiReady) {
      setPlan({ task: firstWords(t), sites: [] });
      setMessages((m) => [
        ...m,
        mine,
        {
          who: "walaa",
          text: tr(
            "Check the card on the right: give the task a short name and tell me which sites it uses. (Connect an AI in Settings and I'll work this out myself.)",
          ),
        },
      ]);
      return;
    }
    setMessages((m) => [...m, mine]);
    setBusy(true);
    try {
      const u = await api.understand(t);
      setPlan(u);
      setMessages((m) => [
        ...m,
        {
          who: "walaa",
          text: u.sites.length
            ? tr("I'll watch only {join}. Everything else stays hidden.", { join: u.sites.join(" and ") })
            : tr("Which sites does this task use? Add them on the right."),
          sites: u.sites,
          extra: u.question,
        },
      ]);
    } catch (err) {
      setMessages((m) => [
        ...m,
        { who: "walaa", text: tr("I couldn't work it out ({error}). Fill in the card on the right.", { error: messageOf(err) }) },
      ]);
      setPlan((p) => p ?? { task: firstWords(t), sites: [] });
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    await api.clearTeachPlan().catch(() => {});
    setMessages([]);
    setPlan(null);
    setShowing(false);
  }

  const bubble = (m: Message, i: number) => (
    <Box
      key={i}
      sx={{
        alignSelf: m.who === "you" ? "flex-end" : "flex-start",
        maxWidth: "85%",
        px: 1.75,
        py: 1.25,
        borderRadius: 2,
        bgcolor: m.who === "you" ? "primary.main" : "action.hover",
        color: m.who === "you" ? "primary.contrastText" : "text.primary",
      }}
    >
      <Typography dir="auto">{m.text}</Typography>
      {m.sites && m.sites.length > 0 && (
        <Stack direction="row" sx={{ gap: 0.5, flexWrap: "wrap", mt: 1 }}>
          {m.sites.map((h) => (
            <Chip key={h} size="small" color="secondary" label={`${h} · connected`} />
          ))}
        </Stack>
      )}
      {m.extra && (
        <Typography variant="body2" sx={{ opacity: 0.8, mt: 0.5 }}>
          {m.extra}
        </Typography>
      )}
    </Box>
  );

  return (
    <Stack spacing={3} sx={{ maxWidth: 1200 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 2 }}>
        <Stepper activeStep={showing ? 1 : 0} sx={{ flex: 1, minWidth: 320, maxWidth: 560 }}>
          {["Tell", "Show", "Review", "Relax"].map((l) => (
            <Step key={l}>
              <StepLabel>{l}</StepLabel>
            </Step>
          ))}
        </Stepper>
        <Chip icon={<LockOutlined />} color="success" variant="outlined" label={tr("Private · runs on this computer")} />
      </Stack>
      <Typography variant="h4" sx={{ fontWeight: 700 }}>
        {tr("What do you do every week that you wish you didn't?")}
      </Typography>
      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" },
          alignItems: "start",
        }}
      >
        <Paper variant="outlined" sx={{ p: 2.5 }}>
          <Stack spacing={1.5} sx={{ mb: 2, minHeight: 120 }}>
            {messages.length === 0 && (
              <>
                <Typography variant="body2" color="text.secondary">
                  {tr("For example:")}
                </Typography>
                {SUGGESTIONS.map((s) => (
                  <Chip
                    key={s}
                    label={tr(s)}
                    onClick={() => setText(tr(s))}
                    sx={{ height: "auto", py: 0.75, justifyContent: "flex-start", "& .MuiChip-label": { whiteSpace: "normal" } }}
                  />
                ))}
              </>
            )}
            {messages.map(bubble)}
            {busy && bubble({ who: "walaa", text: tr("Thinking…") }, -1)}
          </Stack>
          <Box
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
          >
            <TextField
              fullWidth
              multiline
              maxRows={6}
              size="small"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={tr("Describe the task in your own words…")}
              slotProps={{ htmlInput: { maxLength: 2000, dir: "auto", "aria-label": tr("Describe the task") } }}
            />
            <Button type="submit" variant="contained" disabled={busy}>
              {tr("Send")}
            </Button>
          </Box>
        </Paper>
        <Stack spacing={2.5}>
          <Understood
            plan={plan}
            showing={showing}
            onShow={(p) => {
              setPlan(p);
              setShowing(true);
            }}
            onReset={reset}
            onShown={setJustShown}
            aiReady={!!health?.aiReady}
            description={messages
              .filter((m) => m.who === "you")
              .map((m) => m.text)
              .join("\n")}
          />
          <Recordings health={health} plan={plan} picked={state.recordings ?? []} justShown={justShown} />
        </Stack>
      </Box>
    </Stack>
  );
}
