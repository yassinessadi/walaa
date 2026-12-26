import CheckCircleOutline from "@mui/icons-material/CheckCircleOutlineOutlined";
import ChatBubbleOutline from "@mui/icons-material/ChatBubbleOutlineOutlined";
import HelpOutline from "@mui/icons-material/HelpOutlineOutlined";
import PauseCircleOutline from "@mui/icons-material/PauseCircleOutlineOutlined";
import { Alert, Box, Button, Collapse, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, type PlanQuestions, type PlanWritten, type TryResult, type TryStep } from "../../api";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { friendlyError } from "../../words";

const ICON = {
  read: <CheckCircleOutline fontSize="small" color="success" />,
  tells: <ChatBubbleOutline fontSize="small" color="info" />,
  asks: <HelpOutline fontSize="small" color="warning" />,
  would: <PauseCircleOutline fontSize="small" color="warning" />,
};

const DID: Record<TryStep["did"], string> = {
  read: "Read for real",
  tells: "It would tell you",
  asks: "It would ask you",
  would: "Not done in a try. When it runs, it asks you first:",
};

/** The understanding loop: Walaa asks what it needs, writes the bloc, tries it reading only,
 *  and you decide. Nothing is saved, sent or changed until you press Save. */
export default function PlanFlow({
  request,
  onDone,
  known,
}: {
  request: string;
  onDone: () => void;
  /** Already understood (Teach → Tell asked what was missing): write it at once. */
  known?: PlanQuestions;
}) {
  const say = useNotify();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<"" | "understanding" | "writing" | "trying" | "saving">("understanding");
  const [understood, setUnderstood] = useState<PlanQuestions | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [plan, setPlan] = useState<PlanWritten | null>(null);
  const [tried, setTried] = useState<TryResult | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [showText, setShowText] = useState(false);

  useEffect(() => {
    let live = true;
    if (known) {
      setUnderstood(known);
      void write(known, []);
      return () => {
        live = false;
      };
    }
    api
      .planUnderstand(request)
      .then((u) => {
        if (!live) return;
        setUnderstood(u);
        setAnswers(u.questions.map(() => ""));
        if (u.questions.length === 0) void write(u, []);
        else setBusy("");
      })
      .catch((err) => {
        if (live) {
          say(friendlyError(messageOf(err)), true);
          setBusy("");
        }
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function write(u: PlanQuestions | null, given: string[]) {
    setBusy("writing");
    try {
      const told = (u?.questions ?? []).map((q, i) => ({ ask: q.ask, answer: given[i] ?? "" }));
      const p = await api.planWrite(request, told);
      setPlan(p);
      setTried(p.try);
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setBusy("");
    }
  }

  async function tryAgain() {
    if (!plan) return;
    setBusy("trying");
    try {
      setTried(await api.tryBloc(plan.text, inputs));
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setBusy("");
    }
  }

  async function save(run: boolean) {
    if (!plan) return;
    setBusy("saving");
    try {
      const { name } = await api.newBloc(plan.text);
      if (run) {
        await api.runBloc(name, inputs);
        say(t("Saved and running “{title}”. Its output is under History → Blocs.", { title: plan.check.name ?? name }));
      } else say(t("Saved “{title}” in Blocs.", { title: plan.check.name ?? name }));
      onDone();
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setBusy("");
    }
  }

  const working =
    busy === "understanding"
      ? t("Reading what you want…")
      : busy === "writing"
        ? t("Writing the steps, then trying them (reading only)…")
        : busy === "trying"
          ? t("Trying it again, reading only…")
          : busy === "saving"
            ? t("Saving…")
            : "";
  const placeholders = tried?.status === "needs inputs" ? (tried.placeholders ?? []) : [];

  return (
    <Box sx={{ mt: 2 }}>
      {understood?.goal && (
        <Typography dir="auto" sx={{ mb: 1 }}>
          {t("I understood:")} <b>{understood.goal}</b>
        </Typography>
      )}

      {understood && understood.questions.length > 0 && !plan && (
        <Stack spacing={1.5} sx={{ mb: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t("To do it right, tell me:")}
          </Typography>
          {understood.questions.map((q, i) => (
            <TextField
              key={q.ask}
              size="small"
              label={q.ask}
              placeholder={q.example}
              value={answers[i] ?? ""}
              disabled={!!busy}
              onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
              slotProps={{ htmlInput: { maxLength: 1000, dir: "auto" } }}
            />
          ))}
          <Stack direction="row" spacing={1}>
            <Button variant="contained" size="small" disabled={!!busy} onClick={() => write(understood, answers)}>
              {t("Write it")}
            </Button>
            <Button size="small" disabled={!!busy} onClick={() => write(understood, [])}>
              {t("Write it anyway (I'll fill these in later)")}
            </Button>
          </Stack>
        </Stack>
      )}

      {working && (
        <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
          {working}
        </Typography>
      )}

      {plan && (
        <Stack spacing={1.5}>
          {plan.note && (
            <Typography variant="body2" dir="auto">
              {plan.note}
            </Typography>
          )}
          {!plan.check.ok && (
            <Alert severity="error">
              {t("The steps have a mistake (line {line}: {message}). Open them in the editor to fix it, or say it differently.", {
                line: plan.check.errors[0]?.line ?? 0,
                message: plan.check.errors[0]?.message ?? "",
              })}
            </Alert>
          )}
          {plan.check.when && (
            <Typography variant="body2">
              ⏰ {t("It runs on its own:")} {plan.check.when}
            </Typography>
          )}

          {placeholders.length > 0 && (
            <Stack spacing={1}>
              <Typography variant="body2">{t("Before I try it, give me the real values:")}</Typography>
              {placeholders.map((k) => (
                <TextField
                  key={k}
                  size="small"
                  label={k}
                  value={inputs[k] ?? ""}
                  onChange={(e) => setInputs({ ...inputs, [k]: e.target.value })}
                  slotProps={{ htmlInput: { maxLength: 1000, dir: "auto" } }}
                />
              ))}
              <Box>
                <Button size="small" variant="outlined" disabled={!!busy} onClick={tryAgain}>
                  {t("Try it (reading only)")}
                </Button>
              </Box>
            </Stack>
          )}

          {tried && tried.steps.length > 0 && (
            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t("What it did in the try (nothing was sent or changed):")}
              </Typography>
              <Stack spacing={0.75}>
                {tried.steps.map((s, i) => (
                  <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
                    {ICON[s.did]}
                    <Typography variant="body2" dir="auto" sx={{ overflowWrap: "anywhere" }}>
                      <b>{t(DID[s.did])}</b> {s.did === "read" ? `${s.what}: ` : ""}
                      {s.about}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
          {tried?.stopped && (
            <Typography variant="body2" dir="auto">
              ■ {tried.stopped}
            </Typography>
          )}
          {tried?.status === "failed" && (
            <Alert severity="warning">{t("The try stopped: {why}", { why: tried.error ?? "" })}</Alert>
          )}
          {tried?.status === "done" && !tried.stopped && (
            <Alert severity="success">{t("The try went to the end. Save it to use it, or change it first.")}</Alert>
          )}

          <Box>
            <Button size="small" onClick={() => setShowText(!showText)}>
              {showText ? t("Hide the steps") : t("Show the steps")}
            </Button>
            <Collapse in={showText}>
              <Box
                component="pre"
                dir="auto"
                sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 1, fontSize: 13, overflowX: "auto", whiteSpace: "pre-wrap" }}
              >
                {plan.text}
              </Box>
            </Collapse>
          </Box>

          <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
            {plan.check.ok && (
              <>
                <Button variant="contained" size="small" disabled={!!busy} onClick={() => save(false)}>
                  {t("Save")}
                </Button>
                <Button variant="outlined" size="small" disabled={!!busy} onClick={() => save(true)}>
                  {t("Save and run")}
                </Button>
              </>
            )}
            <Button size="small" disabled={!!busy} onClick={() => navigate("/editor", { state: { draft: plan.text } })}>
              {t("Change it in the editor")}
            </Button>
            <Button size="small" disabled={!!busy} onClick={onDone}>
              {t("Not this")}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {t("When it runs for real, every step that sends, posts, pays or deletes still stops and asks you.")}
          </Typography>
        </Stack>
      )}
    </Box>
  );
}
