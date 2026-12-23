import AddRounded from "@mui/icons-material/AddRounded";
import CheckCircleOutlineRounded from "@mui/icons-material/CheckCircleOutlineRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import FileUploadOutlined from "@mui/icons-material/FileUploadOutlined";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { api, type AccountStatus, type Connector, type ConnectorAction, type Icon } from "../../api";
import { messageOf, useNotify } from "../../notify";
import IconPicker from "./IconPicker";
import { ToolIcon } from "./parts";

type Param = { name: string; about: string; required: boolean };
type FormAction = Omit<ConnectorAction, "params" | "required"> & { params: Param[] };
type Form = Omit<Connector, "actions"> & { actions: FormAction[] };

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const KINDS = ["read", "create", "update", "delete", "send"] as const;
const METHOD_KIND = { GET: "read", POST: "create", PUT: "update", PATCH: "update", DELETE: "delete" } as const;

const blankAction = (): FormAction => ({ name: "", about: "", method: "GET", path: "/", params: [], fixed: {} });
export const blankConnector = (): Connector => ({
  name: "",
  title: "",
  about: "",
  base: "https://",
  auth: { type: "none" },
  actions: [{ name: "", about: "", method: "GET", path: "/", params: {}, required: [] }],
});

function toForm(c: Connector): Form {
  return {
    ...c,
    actions: c.actions.map((a) => ({
      ...a,
      params: Object.entries(a.params).map(([name, about]) => ({ name, about, required: a.required.includes(name) })),
    })),
  };
}

function toSpec(f: Form): Connector {
  return {
    ...f,
    actions: f.actions.map(({ params, ...a }) => ({
      ...a,
      params: Object.fromEntries(params.filter((p) => p.name.trim()).map((p) => [p.name.trim(), p.about])),
      required: params.filter((p) => p.required && p.name.trim()).map((p) => p.name.trim()),
    })),
  };
}

const tidyName = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .slice(0, 30);

/** Make or change a connector: a form a person can fill, and the file it becomes beside it. */
export default function Builder(props: {
  start: Connector;
  editing: boolean;
  onSaved: (c: Connector) => void;
  onCancel: () => void;
}) {
  const say = useNotify();
  const [form, setForm] = useState<Form>(() => toForm(props.start));
  const [check, setCheck] = useState<{ ok: boolean; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AccountStatus[]>([]);
  const [logo, setLogo] = useState<Icon | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const slug = form.icon || form.name;
    if (!slug) return setLogo(null);
    api
      .brandIcons(slug, 200)
      .then((found) => {
        const b = found.find((x) => x.slug === slug);
        setLogo(b ? { kind: "brand", ...b } : null);
      })
      .catch(() => setLogo(null));
  }, [form.icon, form.name]);
  useEffect(() => {
    api
      .accounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, []);
  const account = accounts.find((a) => a.name === (form.auth.account || "google"));
  const accountTitle = account?.title ?? "Google";
  const spec = toSpec(form);
  const json = JSON.stringify(spec, null, 2);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .checkConnector(JSON.parse(json))
        .then((r) => setCheck(r.ok ? { ok: true } : { ok: false, error: r.error }))
        .catch(() => setCheck(null));
    }, 400);
    return () => clearTimeout(t);
  }, [json]);

  const [named, setNamed] = useState(props.editing); // the name was typed: the title no longer makes it
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setAction = (i: number, patch: Partial<FormAction>) =>
    setForm((f) => ({ ...f, actions: f.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const setParam = (i: number, k: number, patch: Partial<Param>) =>
    setForm((f) => ({
      ...f,
      actions: f.actions.map((a, j) =>
        j === i ? { ...a, params: a.params.map((p, m) => (m === k ? { ...p, ...patch } : p)) } : a,
      ),
    }));

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.saveConnector(spec);
      say(`“${saved.title}” is ready: use it in blocs as ${saved.name}.<action>.`);
      props.onSaved(saved);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    const text = (importing ?? "").trim();
    try {
      // An OpenAPI / Swagger file, or its address: Walaa makes the connector from it.
      if (/^https?:\/\/\S+$/.test(text) || /"(openapi|swagger)"\s*:/.test(text) || /^(openapi|swagger)\s*:/m.test(text)) {
        const made = await api.connectorFromOpenAPI(/^https?:\/\//.test(text) ? { url: text } : { text });
        setForm(toForm(made.spec));
        setNamed(true);
        setImporting(null);
        say(`Made ${made.spec.actions.length} actions from the API file. ${made.notes.join(" ")}`);
        return;
      }
      const parsed = JSON.parse(text);
      const r = await api.checkConnector(parsed);
      if (!r.ok) throw new Error(r.error);
      setForm(toForm(r.spec));
      setNamed(true);
      setImporting(null);
      say("Imported: look at it, then Save.");
    } catch (err) {
      say(err instanceof SyntaxError ? "That isn't JSON: paste the whole connector file." : messageOf(err), true);
    }
  };

  return (
    <Box
      sx={{
        display: "grid",
        gap: 2.5,
        gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1.5fr) minmax(320px, 1fr)" },
        alignItems: "start",
      }}
    >
      <Stack spacing={2.5}>
        <Paper variant="outlined" sx={{ p: 2.5 }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: "center", mb: 2 }}>
            <Tooltip title="Choose its logo">
              <ButtonBase onClick={() => setPicking(true)} sx={{ borderRadius: 2.5 }} aria-label="Choose its logo">
                <ToolIcon name={form.name || "new"} icon={logo} />
              </ButtonBase>
            </Tooltip>
            {picking && (
              <IconPicker
                current={logo}
                onClose={() => setPicking(false)}
                onPicked={(_icon, slug) => {
                  setPicking(false);
                  set({ icon: slug || undefined });
                }}
              />
            )}
            <Box sx={{ flex: 1 }}>
              <Typography variant="h6">{props.editing ? `Change “${form.title || form.name}”` : "A new connector"}</Typography>
              <Typography variant="body2" color="text.secondary">
                Connect any web API: say where it is and what it can do. Walaa calls it only when a bloc, an agent or Try it uses
                it.
              </Typography>
            </Box>
            {!props.editing && (
              <Button startIcon={<FileUploadOutlined />} onClick={() => setImporting("")}>
                Import
              </Button>
            )}
          </Stack>
          <Box
            sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1fr)" } }}
          >
            <TextField
              label="Title"
              placeholder="My shop"
              value={form.title}
              onChange={(e) =>
                set({ title: e.target.value, ...(named ? {} : { name: tidyName(e.target.value).replace(/^_+|_+$/g, "") }) })
              }
            />
            <TextField
              label="Name in blocs"
              placeholder="my_shop"
              value={form.name}
              disabled={props.editing}
              onChange={(e) => (setNamed(true), set({ name: tidyName(e.target.value) }))}
              helperText={form.name ? `use tool ${form.name}.<action>` : "small letters, digits and _"}
            />
            <TextField
              label="What it does"
              value={form.about}
              onChange={(e) => set({ about: e.target.value })}
              sx={{ gridColumn: { sm: "1 / -1" } }}
              slotProps={{ htmlInput: { dir: "auto" } }}
            />
            <TextField
              label="API address"
              placeholder="https://api.example.com/v1"
              value={form.base}
              onChange={(e) => set({ base: e.target.value.trim() })}
              sx={{ gridColumn: { sm: "1 / -1" } }}
              helperText="https:// only, or http://localhost for a service on this computer"
              slotProps={{ htmlInput: { className: "mono" } }}
            />
          </Box>
          <Divider sx={{ my: 2.5 }} />
          <Typography variant="subtitle2" gutterBottom>
            Key
          </Typography>
          <Box
            sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1fr)" } }}
          >
            <TextField
              select
              label="Does the API need a key?"
              value={form.auth.type}
              onChange={(e) => set({ auth: { ...form.auth, type: e.target.value as Connector["auth"]["type"] } })}
            >
              <MenuItem value="none">No key</MenuItem>
              <MenuItem value="header">Yes, in a header (X-Api-Key…)</MenuItem>
              <MenuItem value="bearer">Yes, as a Bearer token</MenuItem>
              <MenuItem value="basic">Yes, a user and password (Basic: paste “user:password”)</MenuItem>
              <MenuItem value="query">Yes, in the address (?api_key=…)</MenuItem>
              <MenuItem value="account">One of your accounts: Google, GitHub… (Tools → Accounts)</MenuItem>
            </TextField>
            {form.auth.type === "account" && (
              <>
                <TextField
                  select
                  label="Which account"
                  value={form.auth.account || "google"}
                  onChange={(e) => set({ auth: { ...form.auth, account: e.target.value, scopes: [] } })}
                >
                  {(accounts.length ? accounts : [{ name: "google", title: "Google" }]).map((a) => (
                    <MenuItem key={a.name} value={a.name}>
                      {a.title}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  label={`${accountTitle} permissions it needs (one per line)`}
                  placeholder={
                    account && !account.builtin
                      ? account.permissions.map((p) => p.scope).join("\n") || "none needed"
                      : "https://www.googleapis.com/auth/calendar.readonly"
                  }
                  multiline
                  minRows={2}
                  value={(form.auth.scopes ?? []).join("\n")}
                  onChange={(e) =>
                    set({
                      auth: {
                        ...form.auth,
                        account: form.auth.account || "google",
                        scopes: e.target.value
                          .split("\n")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      },
                    })
                  }
                />
                <Alert severity="info" sx={{ gridColumn: { sm: "1 / -1" } }}>
                  No key to paste: it uses your {accountTitle} account. After saving, press Allow in its details and say yes on{" "}
                  {accountTitle}'s own page, for these permissions only. Ask only for what it needs (“read” when it only reads).
                  Another service? Add it in Tools → Accounts first.
                </Alert>
              </>
            )}
            {(form.auth.type === "header" || form.auth.type === "query") && (
              <TextField
                label={form.auth.type === "header" ? "Header name" : "Name in the address"}
                placeholder={form.auth.type === "header" ? "X-Api-Key" : "api_key"}
                value={form.auth.name ?? ""}
                onChange={(e) => set({ auth: { ...form.auth, name: e.target.value.trim() } })}
              />
            )}
            {form.auth.type !== "none" && form.auth.type !== "account" && (
              <>
                <TextField
                  label="What to call it"
                  placeholder="Shop key"
                  value={form.auth.label ?? ""}
                  onChange={(e) => set({ auth: { ...form.auth, label: e.target.value } })}
                />
                <TextField
                  label="Where to get one (optional)"
                  value={form.auth.help ?? ""}
                  onChange={(e) => set({ auth: { ...form.auth, help: e.target.value } })}
                />
                <Alert severity="info" sx={{ gridColumn: { sm: "1 / -1" } }}>
                  You paste the key itself after saving, in the connector's details. It is kept encrypted and never shown again;
                  it is never in the connector file.
                </Alert>
              </>
            )}
          </Box>
        </Paper>

        {form.actions.map((a, i) => {
          const risky = a.method !== "GET" || !!a.risky;
          return (
            <Paper key={i} variant="outlined" sx={{ p: 2.5 }}>
              <Stack direction="row" sx={{ alignItems: "center", mb: 2 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>
                  Action {i + 1}
                  {a.name ? `: ${form.name || "…"}.${a.name}` : ""}
                </Typography>
                {form.actions.length > 1 && (
                  <Tooltip title="Remove this action">
                    <IconButton size="small" onClick={() => set({ actions: form.actions.filter((_, j) => j !== i) })}>
                      <DeleteOutlineOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
              </Stack>
              <Box
                sx={{
                  display: "grid",
                  gap: 2,
                  gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 2fr)" },
                }}
              >
                <TextField
                  label="Name"
                  placeholder="search"
                  value={a.name}
                  onChange={(e) => setAction(i, { name: tidyName(e.target.value).slice(0, 40) })}
                />
                <TextField
                  label="What it does"
                  placeholder="search the products"
                  value={a.about}
                  onChange={(e) => setAction(i, { about: e.target.value })}
                  slotProps={{ htmlInput: { dir: "auto" } }}
                />
                <TextField
                  select
                  label="Method"
                  value={a.method}
                  onChange={(e) => setAction(i, { method: e.target.value as FormAction["method"] })}
                >
                  {METHODS.map((m) => (
                    <MenuItem key={m} value={m}>
                      {m}
                      {m === "GET" ? " (read)" : m === "DELETE" ? " (delete)" : " (send)"}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  select
                  label="Kind"
                  value={a.kind ?? METHOD_KIND[a.method]}
                  helperText="You can switch each kind on or off in Tools"
                  onChange={(e) => setAction(i, { kind: e.target.value as FormAction["kind"] })}
                >
                  {KINDS.map((k) => (
                    <MenuItem key={k} value={k}>
                      {k}
                      {k === "send" || k === "delete" ? " (asks you first)" : ""}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  label="Path"
                  placeholder="/items/{id}"
                  value={a.path}
                  onChange={(e) => setAction(i, { path: e.target.value.trim() })}
                  helperText={`${form.base.replace(/\/$/, "")}${a.path}  ·  {name} puts a value in`}
                  slotProps={{ htmlInput: { className: "mono" } }}
                />
              </Box>
              <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
                Values it takes
              </Typography>
              <Stack spacing={1}>
                {a.params.map((p, k) => (
                  <Stack key={k} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    <TextField
                      size="small"
                      label="Name"
                      value={p.name}
                      onChange={(e) => setParam(i, k, { name: e.target.value.replace(/[^A-Za-z0-9_]/g, "") })}
                      sx={{ width: 170 }}
                    />
                    <TextField
                      size="small"
                      label="What it is"
                      value={p.about}
                      onChange={(e) => setParam(i, k, { about: e.target.value })}
                      sx={{ flex: 1 }}
                    />
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={p.required}
                          onChange={(e) => setParam(i, k, { required: e.target.checked })}
                        />
                      }
                      label="needed"
                    />
                    <IconButton size="small" onClick={() => setAction(i, { params: a.params.filter((_, j) => j !== k) })}>
                      <CloseRounded fontSize="small" />
                    </IconButton>
                  </Stack>
                ))}
                <Box>
                  <Button
                    size="small"
                    startIcon={<AddRounded />}
                    onClick={() => setAction(i, { params: [...a.params, { name: "", about: "", required: false }] })}
                  >
                    Add a value
                  </Button>
                </Box>
              </Stack>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                {a.method === "GET" || a.method === "DELETE"
                  ? "Values go in the address (?name=value)."
                  : "Values are sent as JSON."}{" "}
                Values used in the path go there.
              </Typography>
              <FormControlLabel
                sx={{ mt: 1 }}
                control={
                  <Switch
                    checked={risky}
                    disabled={a.method !== "GET"}
                    onChange={(e) => setAction(i, { risky: e.target.checked })}
                  />
                }
                label={
                  a.method !== "GET"
                    ? "Asks you first (always: it sends, changes or deletes something)"
                    : "Ask me first before it runs"
                }
              />
            </Paper>
          );
        })}
        <Box>
          <Button
            variant="outlined"
            startIcon={<AddRounded />}
            onClick={() => set({ actions: [...form.actions, blankAction()] })}
          >
            Add an action
          </Button>
        </Box>
      </Stack>

      <Stack spacing={2} sx={{ position: { lg: "sticky" }, top: { lg: 72 } }}>
        <Paper variant="outlined" sx={{ p: 2 }}>
          {check?.ok ? (
            <Alert icon={<CheckCircleOutlineRounded />} severity="success">
              Looks right.
            </Alert>
          ) : (
            <Alert icon={<ErrorOutlineRounded />} severity="warning">
              {check?.error ?? "Checking…"}
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button variant="contained" onClick={save} disabled={busy || !check?.ok}>
              {props.editing ? "Save changes" : "Save connector"}
            </Button>
            <Button onClick={props.onCancel}>Cancel</Button>
          </Stack>
        </Paper>
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2">The file it makes</Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
            data/connectors/{form.name || "…"}.json: you can read, share or change it by hand.
          </Typography>
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 1.5,
              maxHeight: 420,
              overflow: "auto",
              bgcolor: "action.hover",
              borderRadius: 1.5,
              fontSize: 12,
              fontFamily: "'JetBrains Mono', monospace",
            }}
          >
            {json}
          </Box>
        </Paper>
      </Stack>

      <Dialog open={importing !== null} onClose={() => setImporting(null)} fullWidth maxWidth="md">
        <DialogTitle>Import a connector or an API</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Paste a connector file (from a colleague, or one you exported), or your company's OpenAPI / Swagger file (JSON), or
            its address (https://…/openapi.json). Walaa makes the actions from it (read, create, update, delete) and opens them
            here to check before you save. Nothing is called.
          </Typography>
          <TextField
            multiline
            fullWidth
            minRows={12}
            autoFocus
            value={importing ?? ""}
            onChange={(e) => setImporting(e.target.value)}
            slotProps={{ htmlInput: { className: "mono", spellCheck: false } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImporting(null)}>Cancel</Button>
          <Button variant="contained" onClick={doImport} disabled={!importing?.trim()}>
            Import
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
