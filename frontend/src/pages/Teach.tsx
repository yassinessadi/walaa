import CloseOutlined from "@mui/icons-material/CloseOutlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  IconButton,
  Link,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from "react-router";
import { api, type Health, type Recording, type TeachPlan } from "../api";
import { messageOf, useNotify } from "../notify";
import { when } from "../words";
import { t as tr } from "../i18n";
import { PANEL_VERSION, TRY_VERSION, atLeast, toExtension } from "../extension";
import TeachSteps from "./teach/TeachSteps";
import TellPanel from "./teach/TellPanel";
import { page } from "./teach/look";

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
  // Is the extension there, and new enough for the side panel? null: not asked yet
  const [panel, setPanel] = useState<"ok" | "old" | "none" | null>(null);
  useEffect(() => {
    api
      .extension()
      .then((e) => setPanel(!e.connected ? "none" : atLeast(e.installed, PANEL_VERSION) ? "ok" : "old"))
      .catch(() => setPanel("none"));
  }, []);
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
          {panel === "none" && (
            <Alert severity="info" sx={{ my: 1 }}>
              {tr("The Walaa extension isn't connected in Chrome.")}{" "}
              <Link component={RouterLink} to="/tools">
                {tr("Get it in Tools & store")}
              </Link>
            </Alert>
          )}
          {panel === "old" && (
            <Alert severity="info" sx={{ my: 1 }}>
              {tr("To see each step beside your tab, update the Walaa extension: chrome://extensions, then ⟳ on Walaa.")}
            </Alert>
          )}
          <Box component="ol" sx={{ pl: 2.5, my: 1, "& li": { mb: 0.5 } }}>
            <li>{tr("In Chrome, open {site} where the task starts.", { site: first || tr("the site") })}</li>
            <li>
              {tr("Click the Walaa icon. I've filled in the task and sites; press")} <b>{tr("Start watching")}</b>.
            </li>
            <li>
              {tr(
                "Then press Show the steps beside my tab: a panel shows each step as you do it. Pause it any time: while paused, nothing is recorded.",
              )}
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
      say(tr("Learned “{task}”. Now try it once."));
      navigate(`/teach/${encodeURIComponent(s.name)}/try`);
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

/** Teach a new task: tell it (Tell), show it once (Show), try it (Try), then let it run (Relax). */
export default function Teach() {
  const state = (useLocation().state ?? {}) as { task?: string; hosts?: string[]; recordings?: string[] };
  const [health, setHealth] = useState<Health | null>(null);
  const [params] = useSearchParams();
  // ?task=… comes from a bloc that needs a skill nobody has taught yet
  const initial = state.task ?? params.get("task")?.slice(0, 500) ?? "";
  const [plan, setPlan] = useState<TeachPlan | null>(state.task && state.hosts ? { task: state.task, sites: state.hosts } : null);
  const [showing, setShowing] = useState(!!(state.task && state.hosts));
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

  async function reset() {
    await api.clearTeachPlan().catch(() => {});
    setPlan(null);
    setShowing(false);
  }

  return (
    <Stack spacing={3} sx={[page, { maxWidth: 1200, minWidth: 0 }]}>
      <TeachSteps
        active={showing ? 1 : 0}
        skill={params.get("skill") ?? undefined}
        reached={params.get("skill") ? 2 : showing ? 1 : undefined}
      />
      <Typography variant="h4" component="h1" sx={{ fontWeight: 700, fontSize: { xs: 26, sm: 34 } }}>
        {showing ? tr("Show me once") : tr("What do you do every week that you wish you didn't?")}
      </Typography>
      {!showing ? (
        <TellPanel
          aiReady={!!health?.aiReady}
          provider={health?.providerLabel ?? ""}
          initial={initial}
          onShow={(p) => {
            setPlan(p);
            setShowing(true);
          }}
          onSkip={() => {
            setPlan({ task: "", sites: [] });
            setShowing(true);
          }}
        />
      ) : (
        <Box
          sx={{
            display: "grid",
            gap: 2.5,
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" },
            alignItems: "start",
          }}
        >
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
            description={[plan?.task, ...(plan?.steps ?? [])].filter(Boolean).join("\n")}
          />
          <Recordings health={health} plan={plan} picked={state.recordings ?? []} justShown={justShown} />
        </Box>
      )}
    </Stack>
  );
}
