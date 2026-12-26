import CheckCircleOutline from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutline from "@mui/icons-material/ErrorOutlineOutlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import RadioButtonUnchecked from "@mui/icons-material/RadioButtonUnchecked";
import { Alert, Box, Button, LinearProgress, Link, Skeleton, Stack, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router";
import { api, type Approval, type TestState } from "../../api";
import { DRIVE_VERSION, atLeast, toExtension } from "../../extension";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { big, card, label, main, page, soft, toneColor, type Tone } from "./look";
import { sentence, stuckReason, tryWords } from "./sentences";
import TeachSteps from "./TeachSteps";

type StepState = "checked" | "stuck" | "idle" | "asks" | "off";

const STATE: Record<StepState, { tone: Tone; text: string; icon: React.ReactNode }> = {
  checked: { tone: "ok", text: "Checked", icon: <CheckCircleOutline fontSize="inherit" /> },
  stuck: { tone: "problem", text: "Stuck here", icon: <ErrorOutline fontSize="inherit" /> },
  idle: { tone: "idle", text: "Not tried", icon: <RadioButtonUnchecked fontSize="inherit" /> },
  asks: { tone: "asks", text: "Asks you first", icon: <LockOutlined fontSize="inherit" /> },
  off: { tone: "idle", text: "Turned off", icon: <RadioButtonUnchecked fontSize="inherit" /> },
};

function StateTag({ state }: { state: StepState }) {
  const s = STATE[state];
  return (
    <Box
      component="span"
      sx={[
        toneColor(s.tone),
        {
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          px: 1,
          py: 0.25,
          border: "1px solid",
          borderRadius: 999,
          fontSize: 13,
          fontWeight: 600,
          whiteSpace: "nowrap",
        },
      ]}
    >
      {s.icon}
      {t(s.text)}
    </Box>
  );
}

const shot = (file: string) => `/runs/shots/${encodeURIComponent(file)}`;

/** Try: what Walaa learned, as plain sentences, and a test on one item beside them. The test
 *  checks each step and stops before anything that sends, pays, deletes or submits. */
export default function TryPage() {
  const { skill: name = "" } = useParams();
  const say = useNotify();
  const navigate = useNavigate();
  const [data, setData] = useState<TestState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState<Approval | null>(null);
  const [chromeOff, setChromeOff] = useState(false);
  const [extId, setExtId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Started, and the server hasn't said yet that it runs: { the last test before, when, the step shown }
  const [waiting, setWaiting] = useState<{ before?: string; since: number; showStep?: number; saw?: boolean } | null>(null);
  const kept = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const d = await api.testState(name);
      setData(d);
      setFailed(null);
      setWaiting((w) => {
        if (!w) return w;
        if (d.running) return { ...w, saw: true };
        const over = w.saw || (d.latest?.id ?? undefined) !== w.before || Date.now() - w.since > 20000;
        return over ? null : w;
      });
      return d;
    } catch (err) {
      setFailed(messageOf(err));
      return null;
    }
  }, [name]);

  useEffect(() => {
    void load().then((d) => {
      if (!d) return;
      const v: Record<string, string> = {};
      for (const [k, x] of Object.entries(d.variables))
        v[k] = d.latest?.current ? (d.latest.values[k] ?? x.default ?? "") : (x.default ?? "");
      setValues(v);
    });
    api
      .extension()
      .then((e) => {
        const on = e.connected && !!e.id && atLeast(e.installed, DRIVE_VERSION);
        setChromeOff(!on);
        setExtId(on ? e.id! : null);
      })
      .catch(() => setChromeOff(true));
  }, [load]);

  // Coming back to this tab (Chrome slows timers in tabs behind others): look again at once.
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [load]);

  const running = !!waiting || !!data?.running;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      void load();
      api
        .approvals()
        .then((list) => setAsk(list.find((a) => a.skill === name && a.showMe && a.status === "pending") ?? null))
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [running, load, name]);
  useEffect(() => {
    if (!running) setAsk(null);
  }, [running]);

  // You showed a step again: keep it in the skill (it replaces only that step), once.
  const latest = data?.latest ?? null;
  useEffect(() => {
    if (!latest || latest.status !== "shown" || !latest.current) return;
    const lesson = latest.steps.find((e) => e.result === "shown" && e.lesson)?.lesson;
    if (!lesson || kept.current.has(lesson)) return;
    kept.current.add(lesson);
    api
      .lessonChoice(name, lesson, true)
      .then(() => load())
      .catch((err) => say(messageOf(err), true));
  }, [latest, name, load, say]);

  async function start(showStep?: number) {
    try {
      // In your Chrome: its sites must be allowed there, and the extension starts at once.
      if (extId && data && data.engine !== "background") {
        // Best effort: this page may be open in another browser; the extension then starts within a minute.
        const r = await toExtension<{ ok: boolean; needs?: string[] }>(extId, { kind: "walaa-drive", hosts: data.hosts }).catch(
          () => null,
        );
        if (r?.needs?.length) {
          await toExtension(extId, { kind: "walaa-allow", hosts: r.needs, for: "skill" }).catch(() => {});
          return say(t("Allow these sites for Walaa in the Chrome tab that opened, then press Try it now again."), true);
        }
      }
      setWaiting({ before: latest?.id, since: Date.now(), showStep });
      await api.startTest(name, values, showStep);
    } catch (err) {
      setWaiting(null);
      say(messageOf(err), true);
    }
  }

  async function yes() {
    if (!latest) return;
    setSaving(true);
    try {
      await api.testOk(name, latest.id);
      say(t("Saved. Now choose when it runs."));
      await load();
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setSaving(false);
    }
  }

  if (failed && !data)
    return (
      <Stack spacing={3} sx={[page, { maxWidth: 1200 }]}>
        <TeachSteps active={2} />
        <Alert
          severity="error"
          action={
            <Button color="inherit" sx={big} onClick={() => void load()}>
              {t("Try again")}
            </Button>
          }
        >
          {failed}{" "}
          <Link component={RouterLink} to="/teach">
            {t("Teach a task")}
          </Link>
        </Alert>
      </Stack>
    );

  const fresh = latest && latest.current ? latest : null;
  const replaced =
    latest && latest.status === "shown" && !latest.current ? latest.steps.find((e) => e.result === "shown")?.n : undefined;
  const stateOf = (n: number, asksFirst: string | null, skip: boolean): StepState => {
    if (skip) return "off";
    const r = fresh?.steps.find((e) => e.n === n)?.result;
    if (r === "done" || r === "skipped" || r === "shown") return "checked";
    if (r === "not-found" || r === "no-effect" || r === "failed") return "stuck";
    if (r === "asks-first" || asksFirst) return "asks";
    return "idle";
  };
  const stuck = fresh && !fresh.test.passed ? (fresh.test.stuckAt ?? null) : null;

  return (
    <Stack spacing={3} sx={[page, { maxWidth: 1200, minWidth: 0 }]}>
      <TeachSteps active={2} skill={name} reached={data?.passed ? 3 : 2} />
      <Box>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 700, fontSize: { xs: 26, sm: 34 } }}>
          {t("Here is what I learned")}
        </Typography>
        {data ? (
          <Typography sx={[soft, { mt: 0.5 }]} dir="auto">
            {data.task}
          </Typography>
        ) : (
          <Skeleton width={240} />
        )}
      </Box>
      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(320px, 400px)" },
          alignItems: "start",
        }}
      >
        <Box component="section" aria-label={t("The steps")} sx={[card, { order: { xs: 2, md: 1 } }]}>
          {!data ? (
            <Stack spacing={1.5}>
              {[0, 1, 2, 3].map((k) => (
                <Skeleton key={k} height={36} />
              ))}
            </Stack>
          ) : data.steps.length === 0 ? (
            <Typography sx={soft}>{t("This task has no steps yet. Show it to me once.")}</Typography>
          ) : (
            <Box component="ol" sx={{ m: 0, p: 0, listStyle: "none", display: "grid", gap: 1 }}>
              {data.steps.map((s) => {
                const st = stateOf(s.n, s.asksFirst, s.skip);
                return (
                  <Box
                    component="li"
                    key={s.n}
                    sx={[
                      st === "stuck" ? toneColor("problem") : {},
                      {
                        display: "flex",
                        gap: 1.5,
                        alignItems: "center",
                        flexWrap: "wrap",
                        p: 1.25,
                        borderRadius: "10px",
                        border: "1px solid",
                        borderColor: st === "stuck" ? undefined : "transparent",
                        opacity: s.skip ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Box
                      aria-hidden
                      sx={[
                        label,
                        {
                          width: 26,
                          height: 26,
                          borderRadius: "50%",
                          border: "1px solid",
                          display: "grid",
                          placeItems: "center",
                          fontSize: 13,
                          flexShrink: 0,
                        },
                      ]}
                    >
                      {s.n}
                    </Box>
                    <Typography sx={{ flex: 1, minWidth: 160, color: "text.primary" }} dir="auto">
                      <Box
                        component="span"
                        sx={{
                          position: "absolute",
                          width: "1px",
                          height: "1px",
                          overflow: "hidden",
                          clip: "rect(0 0 0 0)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {t("Step {n}:", { n: s.n })}{" "}
                      </Box>
                      {sentence(s.description)}
                    </Typography>
                    <StateTag state={st} />
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>

        <Box
          component="section"
          aria-label={t("Test")}
          aria-live="polite"
          sx={[card, { order: { xs: 1, md: 2 }, position: { md: "sticky" }, top: { md: 16 } }]}
        >
          {!data ? (
            <Skeleton height={120} />
          ) : running ? (
            waiting?.showStep && ask ? (
              <Stack spacing={1.5}>
                <Typography variant="h6">{t("Show me step {n}", { n: ask.step })}</Typography>
                <Typography sx={soft}>
                  {t("Do this step yourself in the window that opened, the way you always do it. Then press I did it.")}
                </Typography>
                <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
                  <Button
                    variant="contained"
                    sx={main}
                    onClick={() => void api.answer(ask.id, "approve").catch((e) => say(messageOf(e), true))}
                  >
                    {t("I did it")}
                  </Button>
                  <Button variant="outlined" sx={big} onClick={() => void api.answer(ask.id, "stop").catch(() => {})}>
                    {t("Cancel")}
                  </Button>
                </Stack>
              </Stack>
            ) : (
              <Stack spacing={1.5}>
                <Typography variant="h6">
                  {waiting?.showStep ? t("Getting to step {n}…", { n: waiting.showStep }) : t("Testing… nothing is sent")}
                </Typography>
                <LinearProgress aria-label={t("Testing")} />
                {(data.lines ?? []).length > 0 && (
                  <Box component="ul" sx={[label, { m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.25 } }]}>
                    {data.lines.slice(-4).map((l, k) => (
                      <li key={k} dir="auto">
                        {l}
                      </li>
                    ))}
                  </Box>
                )}
                <Box>
                  <Button variant="outlined" sx={big} onClick={() => void api.stopRun().catch(() => {})}>
                    {t("Stop")}
                  </Button>
                </Box>
              </Stack>
            )
          ) : fresh && fresh.test.passed ? (
            <Stack spacing={1.5}>
              <Typography variant="h6" sx={toneColor("ok")}>
                {t("It worked. Nothing was sent.")}
              </Typography>
              {fresh.test.typed.length > 0 && (
                <Box>
                  <Typography variant="body2" sx={[label, { mb: 0.75 }]}>
                    {fresh.test.stoppedBefore ? t("This is what it would send:") : t("This is what it typed:")}
                  </Typography>
                  <Box sx={{ display: "grid", gap: 1 }}>
                    {fresh.test.typed.map((x) => (
                      <Box key={x.label} sx={{ p: 1.25, borderRadius: "10px", bgcolor: "action.hover", minWidth: 0 }}>
                        <Typography variant="caption" sx={label} dir="auto">
                          {x.label}
                        </Typography>
                        <Typography dir="auto" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                          {x.value}
                        </Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
              )}
              {fresh.steps
                .filter((e) => e.read)
                .map((e) => (
                  <Typography key={e.n} variant="body2" dir="auto">
                    {t("I read: {text}", { text: e.read! })}
                  </Typography>
                ))}
              {fresh.test.stoppedBefore && (
                <Typography variant="body2" sx={toneColor("asks")}>
                  {t("Next I would: {what}. In a test I stop here.", {
                    what: sentence(data.steps[fresh.test.stoppedBefore - 1]?.description ?? ""),
                  })}
                </Typography>
              )}
              {fresh.endShot && (
                <Box
                  component="img"
                  src={shot(fresh.endShot)}
                  alt={t("The page where the test ended")}
                  sx={{ width: "100%", borderRadius: "10px", border: 1, borderColor: "divider" }}
                />
              )}
              {data.passed ? (
                <>
                  <Alert severity="success">{t("Tested and saved. It can now run on its own.")}</Alert>
                  <Button variant="contained" sx={main} component={RouterLink} to={`/teach/${encodeURIComponent(name)}/relax`}>
                    {t("Choose when it runs")}
                  </Button>
                  <Button variant="outlined" sx={big} onClick={() => void start()}>
                    {t("Try it again")}
                  </Button>
                </>
              ) : (
                <>
                  <Typography sx={{ fontWeight: 700 }}>{t("Is this right?")}</Typography>
                  <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
                    <Button variant="contained" sx={main} disabled={saving} onClick={() => void yes()}>
                      {t("Yes, save this task")}
                    </Button>
                    <Button variant="outlined" sx={big} onClick={() => void start()}>
                      {t("No, start the test again")}
                    </Button>
                  </Stack>
                </>
              )}
            </Stack>
          ) : fresh ? (
            <Stack spacing={1.5}>
              <Typography variant="h6" sx={toneColor("problem")}>
                {fresh.status === "stopped"
                  ? t("The test stopped.")
                  : stuck
                    ? t("I got stuck on step {n}", { n: stuck })
                    : t("I couldn't start the test.")}
              </Typography>
              <Typography sx={soft} dir="auto">
                {fresh.status === "stopped"
                  ? t("You stopped it. Nothing was sent.")
                  : stuck
                    ? stuckReason(data.steps[stuck - 1], fresh.steps.find((e) => e.n === stuck)?.result, fresh.test.why)
                    : t(fresh.test.why || fresh.error || "Something went wrong on this step.")}
              </Typography>
              {stuck && fresh.steps.find((e) => e.n === stuck)?.screenshot && (
                <Box
                  component="img"
                  src={shot(fresh.steps.find((e) => e.n === stuck)!.screenshot!)}
                  alt={t("The page when it got stuck")}
                  sx={{ width: "100%", borderRadius: "10px", border: 1, borderColor: "divider" }}
                />
              )}
              <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
                {stuck && (
                  <Button variant="contained" sx={main} onClick={() => void start(stuck)}>
                    {t("Show this step again")}
                  </Button>
                )}
                <Button variant={stuck ? "outlined" : "contained"} sx={stuck ? big : main} onClick={() => void start()}>
                  {t("Try again")}
                </Button>
              </Stack>
              {stuck && (
                <Typography variant="body2" sx={label}>
                  {t("Showing it again replaces only that step. The rest stays as it is.")}
                </Typography>
              )}
            </Stack>
          ) : (
            <Stack spacing={1.5}>
              {replaced && (
                <Alert severity="success">
                  {t("I replaced step {n} with what you showed me. The rest stays the same.", { n: replaced })}
                </Alert>
              )}
              {latest && !replaced && (
                <Alert severity="info">{t("The steps changed since the last test, so try it again.")}</Alert>
              )}
              <Typography variant="h6">{tryWords(data.variables)}</Typography>
              <Typography sx={soft}>
                {t(
                  "I'll do every step once, check each result, and stop before anything that sends, pays, deletes or submits. Nothing leaves this computer.",
                )}
              </Typography>
              {Object.keys(data.variables).length > 0 && (
                <Stack spacing={1.25}>
                  <Typography variant="body2" sx={label}>
                    {t("I'll use:")}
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
              {chromeOff && (data.engine === "chrome" || data.needsAccount) && (
                <Alert severity="warning">
                  {t("Chrome with the Walaa extension isn't connected. Open Chrome, or change Where it runs on the task's page.")}
                </Alert>
              )}
              <Button variant="contained" sx={main} onClick={() => void start()} disabled={data.steps.length === 0}>
                {t("Try it now")}
              </Button>
            </Stack>
          )}
        </Box>
      </Box>
      <Box>
        <Button sx={big} onClick={() => navigate(`/skills/${encodeURIComponent(name)}`)}>
          {t("Open the task's page")}
        </Button>
      </Box>
    </Stack>
  );
}
