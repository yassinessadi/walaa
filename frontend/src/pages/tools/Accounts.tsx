import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import LockOpenRounded from "@mui/icons-material/LockOpenRounded";
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Link, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router";
import { api, type AccountStatus, type ToolAccount } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { CopyLine } from "./parts";

/** The sign-in page, asking for these permissions (or the ones a tool needs) on top of what it gave before. */
export function signInLink(account: string, scopes: string[], tool?: string): string {
  const q = new URLSearchParams();
  scopes.forEach((s) => q.append("scope", s));
  if (tool) q.set("for", tool);
  const query = q.toString();
  return `/oauth/${encodeURIComponent(account)}/start${query ? `?${query}` : ""}`;
}

/** Says how the sign-in went when the provider sends you back (?account=connected or what went wrong). */
function useSignInResult(onBack: () => void) {
  const say = useNotify();
  const [params, setParams] = useSearchParams();
  const back = params.get("account");
  useEffect(() => {
    if (!back) return;
    if (back === "connected") say("Connected. Every tool that needs it can use it now.");
    else say(back, true);
    params.delete("account");
    setParams(params, { replace: true });
    onBack();
  }, [back]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** In a tool's details: the account it uses, what it needs, and Allow when something is missing. */
export function AccountNeed({ tool, need, onChanged }: { tool: string; need: ToolAccount; onChanged: () => void }) {
  useSignInResult(onChanged);
  const missing = need.needs.filter((n) => !n.granted);
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Uses your {need.title} account
      </Typography>
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Stack spacing={1}>
          {need.needs.map((n) => (
            <Stack key={n.scope} direction="row" spacing={1} sx={{ alignItems: "center" }}>
              {n.granted ? <CheckCircleRounded color="success" fontSize="small" /> : <LockOpenRounded fontSize="small" />}
              <Typography variant="body2" sx={{ flex: 1 }}>
                {n.title}
              </Typography>
            </Stack>
          ))}
          {!need.configured || !need.connected ? (
            <Typography variant="body2" color="text.secondary">
              Set up your {need.title} account once in{" "}
              <Link component={RouterLink} to="/tools/accounts">
                Tools → Accounts
              </Link>
              : every tool that needs it uses the same one.
            </Typography>
          ) : missing.length ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                {need.title} asks you on its own page, for this only.
              </Typography>
              <Button size="small" variant="contained" href={signInLink(need.account, [], tool)}>
                Allow
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Ready. Change it or disconnect in{" "}
              <Link component={RouterLink} to="/tools/accounts">
                Tools → Accounts
              </Link>
              .
            </Typography>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}

/** Tools → Accounts: each account, set up once; what it allowed and which tools use it. */
export default function Accounts({ onChanged }: { onChanged?: () => void }) {
  const [list, setList] = useState<AccountStatus[] | null>(null);
  const [error, setError] = useState("");
  const load = () =>
    api
      .accounts()
      .then(setList)
      .catch((e) => setError(messageOf(e)));
  useEffect(() => {
    void load();
  }, []);
  useSignInResult(() => {
    void load();
    onChanged?.();
  });
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!list) return null;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        Connect an account once and every tool that needs it uses it: Google Sheets, Gmail, and your own connectors (Calendar,
        Drive…). Each tool asks only for what it needs, when you press Allow for it. Walaa never sees your password; the sign-in
        is kept encrypted on this computer.
      </Typography>
      {list.map((a) => (
        <AccountCard
          key={a.name}
          account={a}
          onChanged={(next) => {
            setList(list.map((x) => (x.name === next.name ? next : x)));
            onChanged?.();
          }}
        />
      ))}
    </Stack>
  );
}

function AccountCard({ account: a, onChanged }: { account: AccountStatus; onChanged: (a: AccountStatus) => void }) {
  const say = useNotify();
  const [form, setForm] = useState({ id: "", secret: "" });
  const [busy, setBusy] = useState(false);
  const used = a.permissions.filter((p) => p.tools.length > 0);
  const [ticked, setTicked] = useState<string[]>(used.map((p) => p.scope));
  const act = async (job: () => Promise<AccountStatus>, ok: string) => {
    setBusy(true);
    try {
      onChanged(await job());
      say(ok);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  };
  const tick = (scope: string, on: boolean) => setTicked(on ? [...ticked, scope] : ticked.filter((s) => s !== scope));

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {a.title}
        </Typography>
        {a.connected ? (
          <Chip
            color="success"
            size="small"
            icon={<CheckCircleRounded />}
            label={a.email ? `Connected as ${a.email}` : "Connected"}
          />
        ) : (
          <Chip size="small" variant="outlined" label={a.configured ? "Not connected" : "Not set up"} />
        )}
      </Stack>

      {a.connected ? (
        <Stack spacing={1}>
          <Typography variant="body2" color="text.secondary">
            What it allowed, and the tools that use it:
          </Typography>
          {a.permissions.map((p) => (
            <Stack
              key={p.scope}
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              sx={{ alignItems: { sm: "center" }, py: 0.5, borderTop: 1, borderColor: "divider" }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flex: 1 }}>
                {p.granted ? <CheckCircleRounded color="success" fontSize="small" /> : <LockOpenRounded fontSize="small" />}
                <Box>
                  <Typography variant="body2">{p.title}</Typography>
                  <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5, mt: 0.25 }}>
                    {p.tools.length ? (
                      p.tools.map((t) => (
                        <Chip
                          key={t.name}
                          size="small"
                          variant="outlined"
                          label={t.title}
                          component={RouterLink}
                          to={`/tools?open=${t.name}`}
                          clickable
                        />
                      ))
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        no tool uses it now
                      </Typography>
                    )}
                  </Stack>
                </Box>
              </Stack>
              {!p.granted && p.tools.length > 0 && (
                <Button size="small" variant="outlined" href={signInLink(a.name, [p.scope])}>
                  Allow
                </Button>
              )}
              {p.api && (
                <Link variant="caption" href={p.api} target="_blank" rel="noopener">
                  Turn its API on
                </Link>
              )}
            </Stack>
          ))}
          <Stack direction="row" spacing={1} sx={{ pt: 1 }}>
            <Box sx={{ flex: 1 }} />
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => act(() => api.disconnectAccount(a.name), `Disconnected: revoked at ${a.title} for every tool.`)}
            >
              Disconnect
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            1. In{" "}
            <Link href={a.console} target="_blank" rel="noopener">
              {a.title} Cloud → Credentials
            </Link>
            , make an OAuth client ID of type “Web application” (once, for every tool). Add this as an Authorized redirect URI:
          </Typography>
          <CopyLine text={a.redirect} />
          {a.configured ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="body2" sx={{ flex: 1 }}>
                2. Client {a.clientHint} is saved{a.fromEnv ? " (from .env)" : ", encrypted"}.
              </Typography>
              {!a.fromEnv && (
                <Button
                  size="small"
                  color="error"
                  disabled={busy}
                  onClick={() => act(() => api.forgetAccount(a.name), "Client removed.")}
                >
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
                placeholder={`…${a.clientSuffix}`}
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
                    act(() => api.saveAccountClient(a.name, form.id.trim(), form.secret.trim()), "Saved and encrypted.").then(
                      () => setForm({ id: "", secret: "" }),
                    )
                  }
                >
                  Save client
                </Button>
              </Box>
            </Stack>
          )}
          <Box>
            <Typography variant="body2" color="text.secondary">
              3. Tick what to allow now (you can allow more later, one tool at a time), and turn each one's API on:
            </Typography>
            {used.map((p) => (
              <Stack key={p.scope} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <FormControlLabel
                  sx={{ flex: 1 }}
                  control={
                    <Checkbox size="small" checked={ticked.includes(p.scope)} onChange={(e) => tick(p.scope, e.target.checked)} />
                  }
                  label={
                    <Typography variant="body2">
                      {p.title}{" "}
                      <Typography component="span" variant="caption" color="text.secondary">
                        ({p.tools.map((t) => t.title).join(", ")})
                      </Typography>
                    </Typography>
                  }
                />
                {p.api && (
                  <Link variant="caption" href={p.api} target="_blank" rel="noopener">
                    Turn its API on
                  </Link>
                )}
              </Stack>
            ))}
          </Box>
          <Box>
            <Button
              variant="contained"
              size="small"
              disabled={!a.configured || ticked.length === 0}
              href={signInLink(a.name, ticked)}
            >
              Connect {a.title}
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              You say yes on {a.title}'s own page; Walaa never sees your password.
            </Typography>
          </Box>
          <Alert severity="info">
            Behind a proxy (Dokploy)? Set <code>WALAA_PUBLIC_URL=https://your.domain</code> in .env so the redirect address above
            is right.
          </Alert>
        </Stack>
      )}
    </Paper>
  );
}
