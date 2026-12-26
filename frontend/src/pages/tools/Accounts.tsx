import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import LockOpenRounded from "@mui/icons-material/LockOpenRounded";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router";
import { api, type AccountSpec, type AccountStatus, type ToolAccount } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { CopyLine, ToolIcon } from "./parts";
import { t } from "../../i18n";
import { useAsk } from "../../components/Confirm";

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
    if (back === "connected") say(t("Connected. Every tool that needs it can use it now."));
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
        {t("Uses your {title} account", { title: need.title })}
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
              {t("Set up your")} {need.title} {t("account once in")}{" "}
              <Link component={RouterLink} to="/tools/accounts">
                {t("Tools → Accounts")}
              </Link>
              {t(": every tool that needs it uses the same one.")}
            </Typography>
          ) : missing.length ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                {t("{title} asks you on its own page, for this only.", { title: need.title })}
              </Typography>
              <Button size="small" variant="contained" href={signInLink(need.account, [], tool)}>
                {t("Allow")}
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {t("Ready. Change it or disconnect in")}{" "}
              <Link component={RouterLink} to="/tools/accounts">
                {t("Tools → Accounts")}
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
  const [editing, setEditing] = useState<AccountSpec | null>(null);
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
        {t(
          "Connect an account once and every tool that needs it uses it: Google Sheets, Gmail, and your own connectors (Calendar, Drive, GitHub…). Each tool asks only for what it needs, when you press Allow for it. Walaa never sees your password; the sign-in is kept encrypted on this computer.",
        )}
      </Typography>
      {list.map((a) => (
        <AccountCard
          key={a.name}
          account={a}
          onChanged={(next) => {
            setList(list.map((x) => (x.name === next.name ? next : x)));
            onChanged?.();
          }}
          onEdit={() => setEditing(a.spec)}
          onDeleted={() => {
            setList(list.filter((x) => x.name !== a.name));
            onChanged?.();
          }}
        />
      ))}
      <AddAccount have={list.map((a) => a.name)} onPick={setEditing} />
      {editing && (
        <AccountForm
          start={editing}
          isNew={!list.some((a) => a.name === editing.name)}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setList(
              list.some((a) => a.name === saved.name) ? list.map((x) => (x.name === saved.name ? saved : x)) : [...list, saved],
            );
            onChanged?.();
          }}
        />
      )}
    </Stack>
  );
}

function AccountCard({
  account: a,
  onChanged,
  onEdit,
  onDeleted,
}: {
  account: AccountStatus;
  onChanged: (a: AccountStatus) => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const say = useNotify();
  const [ask, asking] = useAsk();
  const [form, setForm] = useState({ id: "", secret: "" });
  const [busy, setBusy] = useState(false);
  // Google: the permissions a tool here needs. An account you added: every permission in its file.
  const used = a.builtin ? a.permissions.filter((p) => p.tools.length > 0) : a.permissions;
  const [ticked, setTicked] = useState<string[]>(a.permissions.filter((p) => p.tools.length > 0).map((p) => p.scope));
  const remove = async () => {
    const text = t("Delete your {title} account? Walaa disconnects it and forgets its client.", { title: a.title });
    if (!(await ask({ title: "Delete", text, label: "Delete", danger: true }))) return;
    setBusy(true);
    try {
      await api.deleteAccount(a.name);
      say(`${a.title} deleted.`);
      onDeleted();
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  };
  const extra = !a.builtin && (
    <>
      <Button size="small" disabled={busy} onClick={onEdit}>
        {t("Change")}
      </Button>
      <Button size="small" color="error" disabled={busy} onClick={remove}>
        {t("Delete")}
      </Button>
    </>
  );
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
      {asking}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 1.5 }}>
        <ToolIcon name={a.name} icon={a.icon} size={36} />
        <Typography variant="h6" sx={{ flex: 1 }}>
          {a.title}
        </Typography>
        {a.connected ? (
          <Chip
            color="success"
            size="small"
            icon={<CheckCircleRounded />}
            label={a.email ? t("Connected as {email}", { email: a.email }) : t("Connected")}
          />
        ) : (
          <Chip size="small" variant="outlined" label={a.configured ? t("Not connected") : t("Not set up")} />
        )}
      </Stack>

      {a.connected ? (
        <Stack spacing={1}>
          <Typography variant="body2" color="text.secondary">
            {t("What it allowed, and the tools that use it:")}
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
                        {t("no tool uses it now")}
                      </Typography>
                    )}
                  </Stack>
                </Box>
              </Stack>
              {!p.granted && (p.tools.length > 0 || !a.builtin) && (
                <Button size="small" variant="outlined" href={signInLink(a.name, [p.scope])}>
                  {t("Allow")}
                </Button>
              )}
              {p.api && (
                <Link variant="caption" href={p.api} target="_blank" rel="noopener">
                  {t("Turn its API on")}
                </Link>
              )}
            </Stack>
          ))}
          <Stack direction="row" spacing={1} sx={{ pt: 1 }}>
            <Box sx={{ flex: 1 }} />
            {extra}
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() =>
                act(
                  () => api.disconnectAccount(a.name),
                  t("Disconnected: revoked at {title} for every tool.", { title: a.title }),
                )
              }
            >
              {t("Disconnect")}
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Stack spacing={1.5}>
          {a.builtin ? (
            <Typography variant="body2" color="text.secondary">
              1. In{" "}
              <Link href={a.console} target="_blank" rel="noopener">
                {t("{title} Cloud → Credentials", { title: a.title })}
              </Link>
              {t(
                ", make an OAuth client ID of type “Web application” (once, for every tool). Add this as an Authorized redirect URI:",
              )}
            </Typography>
          ) : (
            <Typography variant="body2" color="text.secondary">
              1. In{" "}
              {a.console ? (
                <Link href={a.console} target="_blank" rel="noopener">
                  {t("{title}'s developer settings", { title: a.title })}
                </Link>
              ) : (
                t("{title}'s developer settings", { title: a.title })
              )}
              {t(", make an OAuth app (once, for every tool).")} {a.help} {t("Give it this redirect (callback) address:")}
            </Typography>
          )}
          <CopyLine text={a.redirect} />
          {a.configured ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography variant="body2" sx={{ flex: 1 }}>
                {t("2. Client")} {a.clientHint} {t("is saved")}
                {a.fromEnv ? " (from .env)" : ", encrypted"}.
              </Typography>
              {!a.fromEnv && (
                <Button
                  size="small"
                  color="error"
                  disabled={busy}
                  onClick={() => act(() => api.forgetAccount(a.name), t("Client removed."))}
                >
                  {t("Remove")}
                </Button>
              )}
            </Stack>
          ) : (
            <Stack spacing={1}>
              <Typography variant="body2" color="text.secondary">
                {t("2. Paste its client ID and secret:")}
              </Typography>
              <TextField
                size="small"
                label={t("Client ID")}
                placeholder={a.clientSuffix ? `…${a.clientSuffix}` : ""}
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
              />
              <TextField
                size="small"
                type="password"
                label={t("Client secret")}
                autoComplete="new-password"
                value={form.secret}
                onChange={(e) => setForm({ ...form, secret: e.target.value })}
              />
              <Box>
                <Button
                  variant="outlined"
                  size="small"
                  disabled={busy || form.id.trim().length < 4 || form.secret.trim().length < 10}
                  onClick={() =>
                    act(() => api.saveAccountClient(a.name, form.id.trim(), form.secret.trim()), t("Saved and encrypted.")).then(
                      () => setForm({ id: "", secret: "" }),
                    )
                  }
                >
                  {t("Save client")}
                </Button>
              </Box>
            </Stack>
          )}
          <Box>
            <Typography variant="body2" color="text.secondary">
              {a.builtin
                ? t("3. Tick what to allow now (you can allow more later, one tool at a time), and turn each one's API on:")
                : used.length
                  ? t("3. Tick what to allow now (you can allow more later):")
                  : t("3. It has no permissions to choose: connecting gives what the service gives every app.")}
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
                      {p.tools.length > 0 && (
                        <Typography component="span" variant="caption" color="text.secondary">
                          ({p.tools.map((t) => t.title).join(", ")})
                        </Typography>
                      )}
                    </Typography>
                  }
                />
                {p.api && (
                  <Link variant="caption" href={p.api} target="_blank" rel="noopener">
                    {t("Turn its API on")}
                  </Link>
                )}
              </Stack>
            ))}
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
            <Button
              variant="contained"
              size="small"
              disabled={!a.configured || (ticked.length === 0 && used.length > 0)}
              href={signInLink(a.name, ticked)}
            >
              {t("Connect {title}", { title: a.title })}
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
              {t("You say yes on {title}'s own page; Walaa never sees your password.", { title: a.title })}
            </Typography>
            {extra}
          </Stack>
          <Alert severity="info">
            {t("Behind a proxy (Dokploy)? Set")} <code>{t("WALAA_PUBLIC_URL=https://your.domain")}</code>{" "}
            {t("in .env so the redirect address above is right.")}
          </Alert>
        </Stack>
      )}
    </Paper>
  );
}

/** The ready accounts not added yet, and "another service" for any that signs in with OAuth 2. */
function AddAccount({ have, onPick }: { have: string[]; onPick: (spec: AccountSpec) => void }) {
  const [presets, setPresets] = useState<AccountSpec[]>([]);
  useEffect(() => {
    api
      .accountPresets()
      .then(setPresets)
      .catch(() => setPresets([]));
  }, []);
  const left = presets.filter((p) => !have.includes(p.name));
  return (
    <Paper variant="outlined" sx={{ p: 2, borderStyle: "dashed" }}>
      <Typography variant="subtitle1" gutterBottom>
        {t("Add an account")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          "Any service that signs in with OAuth 2. You make your own app in its developer settings; Walaa keeps the secret encrypted. Services without a public API (Netflix…) can't be added: there is nothing to sign in to.",
        )}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
        {left.map((p) => (
          <Button key={p.name} variant="outlined" size="small" onClick={() => onPick(p)}>
            {p.title}
          </Button>
        ))}
        <Button size="small" onClick={() => onPick({ ...EMPTY })}>
          {t("Another service…")}
        </Button>
      </Stack>
    </Paper>
  );
}

const EMPTY: AccountSpec = {
  name: "",
  title: "",
  signin: "",
  token: "",
  revoke: "",
  console: "",
  base: [],
  params: {},
  pkce: true,
  clientAuth: "post",
  permissions: [],
  help: "",
};

/** "repo — Your repositories" per line, and back. */
const permsText = (perms: AccountSpec["permissions"]) =>
  perms.map((p) => (p.title && p.title !== p.scope ? `${p.scope} — ${p.title}` : p.scope)).join("\n");
const permsOf = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [scope, ...title] = line.split(/\s+[—-]\s+/);
      return { scope: scope.trim(), title: title.join(" - ").trim() || scope.trim() };
    });
const paramsText = (params: Record<string, string>) =>
  Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
const paramsOf = (text: string) =>
  Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]),
  );
const nameOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 30);

/** Add or change an account: its addresses and permissions (never the secret: that goes in the card). */
function AccountForm({
  start,
  isNew,
  onClose,
  onSaved,
}: {
  start: AccountSpec;
  isNew: boolean;
  onClose: () => void;
  onSaved: (a: AccountStatus) => void;
}) {
  const say = useNotify();
  const [spec, setSpec] = useState<AccountSpec>(start);
  const [perms, setPerms] = useState(permsText(start.permissions));
  const [params, setParams] = useState(paramsText(start.params));
  const [base, setBase] = useState(start.base.join(" "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<AccountSpec>) => setSpec({ ...spec, ...patch });
  const ready = !!(spec.name && spec.title && spec.signin && spec.token);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { added: _added, ...clean } = spec;
      const saved = await api.saveAccount({
        ...clean,
        base: base.split(/\s+/).filter(Boolean),
        params: paramsOf(params),
        permissions: permsOf(perms),
      });
      say(t("{title} added: paste its client next.", { title: saved.title }));
      onSaved(saved);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{isNew ? `Add ${start.title || "an account"}` : `Change ${start.title}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {start.help && <Alert severity="info">{start.help}</Alert>}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <TextField
              size="small"
              label={t("Name people see")}
              value={spec.title}
              sx={{ flex: 1 }}
              onChange={(e) => set({ title: e.target.value, ...(isNew && !start.name ? { name: nameOf(e.target.value) } : {}) })}
            />
            <TextField
              size="small"
              label={t("Short name")}
              helperText={t("small letters, digits, _")}
              value={spec.name}
              disabled={!isNew}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Stack>
          <TextField
            size="small"
            label={t("Sign-in address (authorize)")}
            placeholder="https://…/oauth/authorize"
            value={spec.signin}
            onChange={(e) => set({ signin: e.target.value })}
          />
          <TextField
            size="small"
            label={t("Token address")}
            placeholder="https://…/oauth/token"
            value={spec.token}
            onChange={(e) => set({ token: e.target.value })}
          />
          <TextField
            size="small"
            label={t("Where to make the app (optional)")}
            value={spec.console}
            onChange={(e) => set({ console: e.target.value })}
          />
          <TextField
            size="small"
            multiline
            minRows={3}
            label={t("Permissions (scopes), one per line")}
            placeholder={t("repo — Your repositories\nread:user — Your profile")}
            helperText={t("The scope, then — and what it lets Walaa do. Tools and connectors can only ask for these.")}
            value={perms}
            onChange={(e) => setPerms(e.target.value)}
          />
          <TextField
            size="small"
            label={t("Always asked (optional)")}
            placeholder={t("openid email offline_access")}
            value={base}
            onChange={(e) => setBase(e.target.value)}
          />
          <TextField
            size="small"
            multiline
            minRows={1}
            label={t("More values for the sign-in page (optional)")}
            placeholder={t("access_type=offline")}
            helperText={t("One name=value per line.")}
            value={params}
            onChange={(e) => setParams(e.target.value)}
          />
          <TextField
            size="small"
            label={t("Revoke address (optional)")}
            value={spec.revoke}
            onChange={(e) => set({ revoke: e.target.value })}
          />
          <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
            <FormControlLabel
              control={<Switch checked={spec.pkce} onChange={(e) => set({ pkce: e.target.checked })} />}
              label={t("PKCE")}
            />
            <TextField
              select
              size="small"
              label={t("Client id and secret go")}
              value={spec.clientAuth}
              sx={{ minWidth: 220 }}
              onChange={(e) => set({ clientAuth: e.target.value as AccountSpec["clientAuth"] })}
            >
              <MenuItem value="post">{t("in the form (most services)")}</MenuItem>
              <MenuItem value="basic">{t("as HTTP Basic (Spotify…)")}</MenuItem>
            </TextField>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button variant="contained" disabled={busy || !ready} onClick={save}>
          {isNew ? t("Add") : t("Save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
