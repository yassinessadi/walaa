import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import { Alert, Box, Button, Link, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { api, type GoogleStatus } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { CopyLine } from "./parts";

/** Connect Google Sheets once: your own OAuth client, then Google's page says yes. */
export default function GoogleSheets({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState<GoogleStatus | null>(null);
  const [form, setForm] = useState({ id: "", secret: "" });
  const [busy, setBusy] = useState(false);
  const back = params.get("google");
  useEffect(() => {
    api
      .google()
      .then(setState)
      .catch(() => setState(null));
  }, []);
  useEffect(() => {
    if (!back) return;
    if (back === "connected") say("Google Sheets connected.");
    else say(back, true);
    params.delete("google");
    setParams(params, { replace: true });
    onChanged();
  }, [back]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (job: () => Promise<GoogleStatus>, ok: string) => {
    setBusy(true);
    try {
      setState(await job());
      say(ok);
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  };
  if (!state) return null;
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Connect Google
      </Typography>
      {state.connected ? (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <CheckCircleRounded color="success" />
            <Typography variant="body2" sx={{ flex: 1 }}>
              Connected: {state.sheets ? "add rows to and read your Google Sheets" : "not Sheets"}
              {state.gmail ? ", and send email from your Gmail (every email asks you)" : ""}. Nothing else in your Google account.
            </Typography>
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => act(api.disconnectGoogle, "Disconnected, and the access is revoked at Google.")}
            >
              Disconnect
            </Button>
          </Stack>
          {!state.gmail && (
            <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                To send email from Gmail too, connect again and allow it.
              </Typography>
              <Button size="small" variant="outlined" href="/oauth/google/start">
                Connect again
              </Button>
            </Stack>
          )}
        </Paper>
      ) : (
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            1. In{" "}
            <Link href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">
              Google Cloud → Credentials
            </Link>
            , turn on the Google Sheets API and make an OAuth client ID of type “Web application”. Add this as an Authorized
            redirect URI:
          </Typography>
          <CopyLine text={state.redirect} />
          {state.configured ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="body2" sx={{ flex: 1 }}>
                2. Client {state.clientHint} is saved{state.fromEnv ? " (from .env)" : ", encrypted"}.
              </Typography>
              {!state.fromEnv && (
                <Button size="small" color="error" disabled={busy} onClick={() => act(api.forgetGoogle, "Client removed.")}>
                  Remove
                </Button>
              )}
            </Stack>
          ) : (
            <Stack spacing={1}>
              <Typography variant="body2" color="text.secondary">
                2. Paste its client ID and secret:
              </Typography>
              <TextField
                size="small"
                label="Client ID"
                placeholder="…apps.googleusercontent.com"
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
              />
              <TextField
                size="small"
                type="password"
                label="Client secret"
                autoComplete="new-password"
                value={form.secret}
                onChange={(e) => setForm({ ...form, secret: e.target.value })}
              />
              <Box>
                <Button
                  variant="outlined"
                  size="small"
                  disabled={busy || form.id.trim().length < 20 || form.secret.trim().length < 10}
                  onClick={() =>
                    act(() => api.saveGoogleClient(form.id.trim(), form.secret.trim()), "Saved and encrypted.").then(() =>
                      setForm({ id: "", secret: "" }),
                    )
                  }
                >
                  Save client
                </Button>
              </Box>
            </Stack>
          )}
          <Box>
            <Typography variant="body2" color="text.secondary" gutterBottom>
              3. Say yes on Google's own page (Walaa never sees your Google password):
            </Typography>
            <Button variant="contained" size="small" disabled={!state.configured} href="/oauth/google/start">
              Connect Google
            </Button>
          </Box>
          <Alert severity="info">
            Behind a proxy (Dokploy)? Set <code>WALAA_PUBLIC_URL=https://your.domain</code> in .env so the redirect address above
            is right.
          </Alert>
        </Stack>
      )}
    </Box>
  );
}
