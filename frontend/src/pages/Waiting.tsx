import DoneOutlined from "@mui/icons-material/DoneOutlined";
import PanToolOutlined from "@mui/icons-material/PanToolOutlined";
import SkipNextOutlined from "@mui/icons-material/SkipNextOutlined";
import StopCircleOutlined from "@mui/icons-material/StopCircleOutlined";
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { atLeast, toExtension } from "../extension";
import { api, type Approval } from "../api";
import { useMe, useRole } from "../auth";
import { usePendingContext } from "../Shell";
import ReviewEditor, { draftOf, editedOf, type Draft } from "./waiting/ReviewEditor";
import { locale, t } from "../i18n";

type Decision = "approve" | "skip" | "stop";

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale());
}

export function Question({ a, onDone }: { a: Approval; onDone: () => void }) {
  const role = useRole();
  const { me } = useMe();
  const locked = !!a.ownerOnly && role !== "owner"; // e.g. a command on a server
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const local = me.user?.id === "local"; // this computer came in without signing in: say whose password
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const values = Object.entries(a.values ?? {});
  const [draft, setDraft] = useState<Draft | null>(() => (a.review ? draftOf(a.review) : null));
  // "Show me in Chrome": the extension records the step in your own Chrome instead.
  const [extId, setExtId] = useState<string | null>(null);
  const [inChrome, setInChrome] = useState(false);
  useEffect(() => {
    if (!a.showMe?.url) return;
    api
      .extension()
      .then((e) => setExtId(e.connected && e.id && atLeast(e.installed, "0.10.0") ? e.id : null))
      .catch(() => {});
  }, [a.showMe?.url]);

  async function showInChrome() {
    if (!extId || !a.showMe?.url) return;
    setBusy(true);
    setError("");
    try {
      const r = await toExtension<{ ok: boolean; error?: string; needs?: string[] }>(extId, {
        kind: "walaa-show",
        approval: a.id,
        task: a.skill,
        hosts: a.showMe.hosts ?? [],
        url: a.showMe.url,
      });
      if (r?.needs?.length) {
        await toExtension(extId, { kind: "walaa-allow", hosts: r.needs, for: "skill" }).catch(() => {});
        setError(t("Allow these sites for Walaa in the Chrome tab that opened, then press Show me in Chrome again."));
      } else if (!r?.ok) setError(t(r?.error || "The extension didn't answer"));
      else setInChrome(true);
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function doneInChrome() {
    if (!extId) return;
    setBusy(true);
    setError("");
    try {
      const r = await toExtension<{ ok: boolean; error?: string }>(extId, { kind: "walaa-show-done" });
      if (!r?.ok) setError(t(r?.error || "The extension didn't answer"));
      else onDone();
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: Decision) {
    setBusy(true);
    setError("");
    try {
      const check = decision === "approve" && a.stepUp ? { password, ...(local ? { username } : {}) } : undefined;
      await api.answer(a.id, decision, decision === "approve" && draft ? editedOf(draft) : undefined, check);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center", flexWrap: "wrap" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {a.skill}
          </Typography>
          <Chip
            size="small"
            label={a.total ? t("step {n} of {total}", { n: a.step, total: a.total }) : t("line {n}", { n: a.step })}
          />
          {a.source && <Chip size="small" variant="outlined" label={a.source} />}
          {a.ownerOnly && <Chip size="small" color="warning" label={t("owner only")} />}
        </Stack>
        {a.showMe && (
          <Alert severity="info" icon={<PanToolOutlined />} sx={{ mb: 1.5 }}>
            <b>{a.showMe.kind === "add" ? t("Show me what comes next") : t("Show me this step")}</b>
            <br />
            {inChrome
              ? t(
                  "Do it in the Chrome tab that opened (only this skill's sites are recorded), then press “I did it”. Walaa's window then does the same and goes on.",
                )
              : t(
                  "Do it yourself in Walaa's browser window (it says “Walaa is watching”), then press “I did it”. I learn what you did; you keep it in the skill after the run.",
                )}
            {extId && !inChrome && (
              <Box sx={{ mt: 1 }}>
                <Button size="small" variant="outlined" disabled={busy} onClick={() => void showInChrome()}>
                  {t("Show me in Chrome instead")}
                </Button>
              </Box>
            )}
          </Alert>
        )}
        <Typography sx={{ mb: 1, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} dir="auto">
          {a.description}
        </Typography>
        {locked && (
          <Alert severity="info" sx={{ mb: 1 }}>
            {t("Only an owner can answer this one: it runs a command on a server.")}
          </Alert>
        )}
        {a.reason && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {a.showMe ? t("Why: {why}", { why: t(a.reason) }) : t("Why it asks: {reason}", { reason: t(a.reason) })}
          </Typography>
        )}
        {a.review && draft && <ReviewEditor review={a.review} draft={draft} onChange={setDraft} disabled={busy} />}
        {!a.review && values.length > 0 && (
          <Box
            component="dl"
            sx={{ m: 0, display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", columnGap: 2, rowGap: 0.5 }}
          >
            {values.map(([k, v]) => (
              <Box key={k} sx={{ display: "contents" }}>
                <Typography component="dt" variant="body2" color="text.secondary">
                  {k}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: "anywhere" }}>
                  {typeof v === "string" ? v : JSON.stringify(v)}
                </Typography>
              </Box>
            ))}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          {t("Asked {asked} · gives up {ends}", { asked: when(a.createdAt), ends: when(a.expiresAt) })}
        </Typography>
        {a.stepUp && !locked && (
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1.5, maxWidth: 520 }}>
            {local && (
              <TextField
                size="small"
                label={t("Owner's user name")}
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            )}
            <TextField
              size="small"
              type="password"
              label={t("Your password, to approve")}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && password && void decide("approve")}
              helperText={t("A command on a server: type your password again to say yes")}
              sx={{ flex: 1 }}
            />
          </Stack>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </CardContent>
      <CardActions sx={{ px: 2, pb: 2, flexWrap: "wrap", gap: 1 }}>
        <Button
          variant="contained"
          startIcon={<DoneOutlined />}
          disabled={busy || locked || (!!a.stepUp && (!password || (local && !username)))}
          onClick={() => (inChrome ? void doneInChrome() : void decide("approve"))}
        >
          {a.showMe ? t("I did it") : a.review ? t("Looks good, go on") : t("Yes, do it")}
        </Button>
        <Button startIcon={<SkipNextOutlined />} disabled={busy || locked} onClick={() => decide("skip")}>
          {a.review ? t("Use none of it") : t("Skip this step")}
        </Button>
        <Button color="error" startIcon={<StopCircleOutlined />} disabled={busy || locked} onClick={() => decide("stop")}>
          {t("Stop the run")}
        </Button>
      </CardActions>
    </Card>
  );
}

/** The questions runs ask before a risky step (send, pay, delete, publish...). */
export default function Waiting() {
  const { items, error, refresh } = usePendingContext();
  return (
    <Stack spacing={2} sx={{ maxWidth: 980 }}>
      <Typography variant="h5">{t("Needs you")}</Typography>
      {error && <Alert severity="error">{t("Can't reach Walaa: {error}", { error: error })}</Alert>}
      {!error && items.length === 0 && (
        <Alert severity="success">{t("Nothing is waiting. When a run reaches a step that asks you first, it shows here.")}</Alert>
      )}
      {items.map((a) => (
        <Question key={a.id} a={a} onDone={refresh} />
      ))}
    </Stack>
  );
}
