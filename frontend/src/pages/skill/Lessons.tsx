import PanToolOutlined from "@mui/icons-material/PanToolOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type Lesson, type Skill } from "../../api";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { when } from "../../words";

/** What you showed while the skill ran: read it, then keep it in the skill or throw it away. */
export function LessonsCard({ skill, onKept }: { skill: Skill; onKept: (s: Skill) => void }) {
  const say = useNotify();
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      setLessons((await api.lessons(skill.name)).lessons);
    } catch {
      setLessons([]);
    }
  }, [skill.name]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function choose(l: Lesson, keep: boolean) {
    setBusy(l.id);
    try {
      await api.lessonChoice(skill.name, l.id, keep);
      say(keep ? t("Kept: the skill does it your way now.") : t("Thrown away. The skill didn't change."));
      if (keep) onKept(await api.skill(skill.name));
      await load();
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy("");
    }
  }

  if (!lessons.length) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2, borderColor: "secondary.main", borderStyle: "dashed" }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", color: "secondary.main", mb: 1 }}>
        <SchoolOutlined fontSize="small" />
        <Typography variant="h6">
          {lessons.every((l) => l.kind === "heal") ? t("Steps that moved") : t("What you showed me")}
        </Typography>
      </Stack>
      <Stack spacing={2}>
        {lessons.map((l) => (
          <Box key={l.id}>
            <Typography variant="body2" sx={{ fontWeight: 600 }} dir="auto">
              {l.kind === "heal"
                ? t("Step {n} moved on the site: “{what}”", { n: l.step, what: l.about })
                : l.kind === "fix"
                  ? t("Instead of step {n}: “{what}”", { n: l.step, what: l.about })
                  : t("After step {n}: “{what}”", { n: l.step, what: l.about })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {when(l.createdAt)}
            </Typography>
            {l.kind === "heal" && l.heal && (
              <Typography variant="body2" sx={{ my: 1 }} dir="auto">
                {t("It was {was}. Walaa found it as {now}, and the step worked.", { was: l.heal.was, now: l.heal.now })}{" "}
                <Typography component="span" variant="body2" color="text.secondary">
                  {t("Keep it, and the next run finds it at once; the old way stays as a fallback.")}
                </Typography>
              </Typography>
            )}
            <Box component="ol" sx={{ my: 1, pl: 3, "& li": { mb: 0.25 }, display: l.kind === "heal" ? "none" : undefined }}>
              {l.steps.map((s, i) => (
                <Typography component="li" variant="body2" key={i} dir="auto">
                  {s.description}
                  {s.value ? `: ${s.value}` : ""}
                  {s.needsApproval ? ` · ${t("asks you first")}` : ""}
                </Typography>
              ))}
            </Box>
            {l.elsewhere > 0 && (
              <Alert severity="info" sx={{ mb: 1 }}>
                {t("{n} step(s) on sites this skill doesn't use weren't kept.", { n: l.elsewhere })}
              </Alert>
            )}
            <Stack direction="row" spacing={1}>
              <Button variant="contained" size="small" disabled={!!busy} onClick={() => choose(l, true)}>
                {l.kind === "heal" ? t("Keep the new place") : t("Keep it in the skill")}
              </Button>
              <Button size="small" disabled={!!busy} onClick={() => choose(l, false)}>
                {t("Throw it away")}
              </Button>
            </Stack>
          </Box>
        ))}
      </Stack>
    </Paper>
  );
}

/** Teach the skill more: it runs up to a step, then you show what comes next. */
export function TeachMoreCard({ skill }: { skill: Skill }) {
  const say = useNotify();
  const steps = skill.steps;
  const [after, setAfter] = useState(steps.length);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      await api.teachAfter(skill.name, after);
      say(t("Walaa's browser is opening. When it asks in Needs you, show me what comes next."));
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }

  if (!steps.length) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        {t("Teach it more")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          "It runs up to the step you choose, then waits for you to show what comes next in its browser. If a step doesn't work while it runs, it asks you to show it too.",
        )}
      </Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" } }}>
        <TextField
          select
          size="small"
          label={t("After step")}
          value={after}
          onChange={(e) => setAfter(Number(e.target.value))}
          sx={{ minWidth: 0, flex: 1 }}
        >
          {steps.map((s, i) => (
            <MenuItem key={i} value={i + 1}>
              {i + 1}. {s.description}
            </MenuItem>
          ))}
        </TextField>
        <Button variant="outlined" startIcon={<PanToolOutlined />} disabled={busy} onClick={start}>
          {t("Show me")}
        </Button>
      </Stack>
    </Paper>
  );
}
