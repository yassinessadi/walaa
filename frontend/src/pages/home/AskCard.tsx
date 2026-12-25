import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Link, Paper, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api, type Health, type Proposal, type SkillSummary } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { useStored } from "../../useStored";
import { friendlyError } from "../../words";
import { t } from "../../i18n";
import PlanFlow from "./PlanFlow";

const VERB: Record<string, string> = {
  open: "Open it",
  run_skill: "Run it",
  run_bloc: "Run it",
  schedule_skill: "Turn it on",
  write_bloc: "Write it",
  find: "Search",
  teach: "Teach it",
};

const safeUrl = (u?: string) => (/^https?:\/\//i.test(u ?? "") ? u : undefined);

/** One box: say what you want, Walaa proposes ONE action, and nothing happens until you press its button. */
export default function AskCard({
  health,
  skills,
  blocTitle,
}: {
  health: Health | null;
  skills: SkillSummary[];
  blocTitle?: string;
}) {
  const say = useNotify();
  const navigate = useNavigate();
  // kept across a reload: what you typed, Walaa's proposal and its values
  const [text, setText] = useStored("ask.text", "");
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useStored<Proposal | null>("ask.proposal", null);
  const [asked, setAsked] = useStored("ask.asked", "");
  const [values, setValues] = useStored<Record<string, string>>("ask.values", {});
  const [show, setShow] = useState(true);
  const [planning, setPlanning] = useState(""); // the understanding loop for this wish (PlanFlow)
  const local = health?.provider === "local";

  if (!health?.aiReady)
    return (
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography variant="h6" gutterBottom>
          {t("Ask Walaa")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          <Link href="/app/settings">{t("Connect an AI in Settings")}</Link>{" "}
          {t("and tell Walaa what you want in your own words: it picks the skill, the bloc or the search for you.")}
        </Typography>
      </Paper>
    );

  async function ask(wish: string) {
    wish = wish.trim();
    if (!wish || busy) return;
    // A reply to Walaa's question is read together with what was asked before.
    const full = proposal?.action === "unclear" && asked ? `${asked}\nThey answered: ${wish}` : wish;
    setBusy(true);
    setText(wish);
    setProposal(null);
    setPlanning("");
    try {
      const p = await api.ask(full.slice(0, 1500));
      setProposal(p);
      setValues(p.values ?? {});
      setAsked(full.slice(0, 1200));
      setText("");
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setBusy(false);
    }
  }

  async function act(p: Proposal) {
    if (p.action === "write_bloc") {
      // ask what's missing, write it, try it reading only, then you decide (PlanFlow)
      setPlanning((p.text ?? p.wish ?? asked ?? "").slice(0, 3000));
      setProposal(null);
      return;
    }
    setBusy(true);
    try {
      if (p.action === "run_skill") {
        await api.runSkill(p.name!, values, show, false);
        say(`Running “${p.title}”.`);
      } else if (p.action === "run_bloc") {
        await api.runBloc(p.name!, values);
        say(t("Running “{title}”. Its output is under History → Blocs.", { title: p.title }));
      } else if (p.action === "schedule_skill") {
        await api.addScheduleCron(p.name!, p.cron!, values);
        say(t("“{title}” will run {when}.", { title: p.title, when: p.when }));
      } else if (p.action === "find") {
        navigate("/find", { state: { query: p.text, location: p.place ?? "" } });
      } else if (p.action === "open") {
        const url = safeUrl(p.url);
        if (url) window.open(url, "_blank", "noopener");
      } else if (p.action === "teach") {
        navigate("/teach", { state: { task: p.text } });
      }
      setProposal(null);
      setAsked("");
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setBusy(false);
    }
  }

  const examples = [
    ...(skills[0]
      ? [t("Run “{task}”", { task: skills[0].task.length > 40 ? `${skills[0].task.slice(0, 38)}…` : skills[0].task })]
      : []),
    t("Find a used PS5 in Rabat under 3000 DH"),
    t("Every weekday at 9, check prices and tell me the cheapest"),
    ...(blocTitle ? [t("What does “{name}” do?", { name: blocTitle })] : []),
  ];

  const p = proposal;
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6">{t("Ask Walaa")}</Typography>
        {p && (
          <Button
            size="small"
            onClick={() => {
              setProposal(null);
              setAsked("");
            }}
          >
            {t("Clear")}
          </Button>
        )}
      </Stack>
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
        sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
      >
        <TextField
          fullWidth
          multiline
          maxRows={6}
          size="small"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(text);
            }
          }}
          placeholder={t("What do you want done? Say it in your own words…")}
          slotProps={{ htmlInput: { maxLength: 1500, dir: "auto", "aria-label": t("What do you want done?") } }}
        />
        <Button type="submit" variant="contained" disabled={busy} sx={{ flexShrink: 0 }}>
          {busy ? t("Thinking…") : t("Ask")}
        </Button>
      </Box>
      {busy && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {local ? t("Your local model is thinking. Small models take a few seconds, bigger ones a minute.") : t("Thinking…")}
        </Typography>
      )}
      {!p && !busy && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mt: 1.5 }}>
          {examples.map((ex) => (
            <Chip key={ex} variant="outlined" label={ex} onClick={() => ask(ex)} />
          ))}
        </Stack>
      )}
      {p && (
        <Alert
          icon={<AutoAwesomeOutlined />}
          severity={p.action === "unclear" ? "warning" : "info"}
          sx={{ mt: 2, "& .MuiAlert-message": { width: "100%" } }}
        >
          <Typography dir="auto" sx={{ mb: 1 }}>
            {p.say}
          </Typography>
          {(p.action === "run_skill" || p.action === "run_bloc" || p.action === "schedule_skill") && (
            <Typography variant="body2" sx={{ mb: 1 }}>
              {p.action === "run_bloc" ? t("Bloc") : t("Skill")}: <b>{p.title}</b>
              {p.when ? ` · ${p.when}` : ""}
            </Typography>
          )}
          {Object.keys(values).length > 0 && (
            <Stack spacing={1} sx={{ mb: 1 }}>
              {Object.entries(values).map(([k, v]) => (
                <TextField
                  key={k}
                  size="small"
                  label={k}
                  value={v}
                  onChange={(e) => setValues({ ...values, [k]: e.target.value })}
                  slotProps={{ htmlInput: { maxLength: 300 } }}
                />
              ))}
            </Stack>
          )}
          {p.action === "run_skill" && (
            <>
              <FormControlLabel
                control={<Checkbox size="small" checked={show} onChange={(e) => setShow(e.target.checked)} />}
                label={t("Show the browser while it works")}
              />
              <Typography variant="body2" color="text.secondary">
                {t("Steps that send, pay, delete or publish still stop and ask you.")}
              </Typography>
            </>
          )}
          {p.action === "write_bloc" && (
            <Typography variant="body2" color="text.secondary">
              {t(
                "Walaa asks what it needs, writes the steps and tries them reading only. Nothing is saved, sent or run until you say so.",
              )}
            </Typography>
          )}
          {p.action === "find" && (
            <Typography variant="body2">
              Search: <b>{p.text}</b>
              {p.place ? ` · ${p.place}` : ""}
            </Typography>
          )}
          {p.action === "open" && (
            <Typography variant="body2" sx={{ fontFamily: "monospace", overflowWrap: "anywhere" }}>
              {p.url}
            </Typography>
          )}
          {p.action === "teach" && (
            <Typography variant="body2">
              {t("New task:")} <b>{p.text}</b> — {t("you show it once in Chrome; Walaa learns it as a skill.")}
            </Typography>
          )}
          {p.action === "unclear" && p.suggest && (
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              {p.suggest.map((s) => (
                <Button
                  key={s}
                  variant="outlined"
                  size="small"
                  disabled={busy}
                  onClick={() => act({ action: s, say: "", text: p.wish })}
                >
                  {s === "teach" ? t("Show it once (new skill)") : t("Write a bloc for it")}
                </Button>
              ))}
            </Stack>
          )}
          {VERB[p.action] && (
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <Button variant="contained" size="small" disabled={busy} onClick={() => act(p)}>
                {t(VERB[p.action])}
              </Button>
              <Button size="small" onClick={() => setProposal(null)}>
                {t("Not this")}
              </Button>
            </Stack>
          )}
        </Alert>
      )}
      {planning && (
        <PlanFlow
          key={planning}
          request={planning}
          onDone={() => {
            setPlanning("");
            setAsked("");
          }}
        />
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
        {local
          ? t("Your local model reads this on your computer. Nothing runs until you press the button.")
          : t("Your words and the names of your skills and blocs go to {name}. Nothing runs until you press the button.", {
              name: health.providerLabel,
            })}
      </Typography>
    </Paper>
  );
}
