import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { api, type Skill } from "../../api";
import { toExtension } from "../../extension";
import { messageOf, useNotify } from "../../notify";
import { plural } from "../../words";
import { t } from "../../i18n";

/** Values a skill takes, with the last ones used filled in. */
export function useValues(skill: Skill) {
  const first = () => Object.fromEntries(Object.entries(skill.variables).map(([k, v]) => [k, v.default ?? ""]));
  const [values, setValues] = useState<Record<string, string>>(first);
  useEffect(() => setValues(first()), [skill]); // eslint-disable-line react-hooks/exhaustive-deps
  const fields = Object.entries(skill.variables).map(([k, v]) => (
    <TextField
      key={k}
      size="small"
      label={v.label || k}
      value={values[k] ?? ""}
      onChange={(e) => setValues({ ...values, [k]: e.target.value })}
    />
  ));
  return { values, fields };
}

/** Test run: the values, whether to show the browser, and whether to ask before every step. */
export default function RunDialog({
  skill,
  open,
  onClose,
  onStarted,
}: {
  skill: Skill;
  open: boolean;
  onClose: () => void;
  onStarted: () => void;
}) {
  const say = useNotify();
  const { values, fields } = useValues(skill);
  const [show, setShow] = useState(true);
  const [each, setEach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Run in your own Chrome (your sessions), when the extension is connected.
  const [extId, setExtId] = useState<string | null>(null);
  const [inChrome, setInChrome] = useState(false);
  useEffect(() => {
    if (!open) return;
    api
      .extension()
      .then((e) => setExtId(e.connected && e.id ? e.id : null))
      .catch(() => {});
  }, [open]);
  const asks = skill.steps.filter((s) => s.needsApproval && !s.skip).length;
  const host = skill.allowedHosts?.[0];

  async function start() {
    setBusy(true);
    setError("");
    try {
      if (inChrome && extId) {
        const hosts = skill.allowedHosts ?? [];
        const r = await toExtension<{ ok: boolean; needs?: string[] }>(extId, { kind: "walaa-drive", hosts });
        if (r?.needs?.length) {
          await toExtension(extId, { kind: "walaa-allow", hosts: r.needs }).catch(() => {});
          setError(t("Allow these sites for Walaa in the Chrome tab that opened, then start again."));
          return;
        }
      }
      await api.runSkill(skill.name, values, show, each && !inChrome, inChrome);
      say(`Running “${skill.task}”.`);
      onStarted();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    try {
      await api.signIn(`https://${host}/`);
      say(t("Walaa's browser is opening: sign in, then close its window."));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("Test run: {task}", { task: skill.task })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {fields}
          {extId && (
            <FormControlLabel
              control={<Checkbox checked={inChrome} onChange={(e) => setInChrome(e.target.checked)} />}
              label={t("Run it in my Chrome (my own sessions, with the Walaa extension)")}
            />
          )}
          {inChrome ? (
            <Typography variant="body2" color="text.secondary">
              {t(
                "It opens a tab in your Chrome and does the steps there. Keep Chrome open; questions still come to Needs you, and only the skill's sites are touched.",
              )}
            </Typography>
          ) : (
            <>
              <FormControlLabel
                control={<Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} />}
                label={t("Show the browser while it works")}
              />
              <FormControlLabel
                control={<Checkbox checked={each} onChange={(e) => setEach(e.target.checked)} />}
                label={t("Ask me before each step (go through it with Walaa, step by step)")}
              />
            </>
          )}
          <Typography variant="body2" color="text.secondary">
            {asks
              ? t("It will stop and ask you (in Needs you) before {plural}.", { plural: plural(asks, "step") })
              : t("No step in this skill needs your OK.")}
          </Typography>
          {host && !inChrome && (
            <Typography variant="body2" color="text.secondary">
              {t("Does the site need you signed in?")}{" "}
              <Link component="button" type="button" onClick={signIn}>
                {t("Sign in to {host} first", { host })}
              </Link>{" "}
              {t("(in Walaa's browser; you type the password yourself, once).")}
            </Typography>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("Cancel")}
        </Button>
        <Button variant="contained" onClick={start} disabled={busy}>
          {t("Start the test run")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
