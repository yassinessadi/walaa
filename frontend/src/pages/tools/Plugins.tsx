import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import FileUploadOutlined from "@mui/icons-material/FileUploadOutlined";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { api, type InstalledPlugin, type PluginInfo, type PluginReach } from "../../api";
import Confirm from "../../components/Confirm";
import { messageOf, useNotify } from "../../notify";
import { ToolIcon } from "./parts";

const MAX_ZIP = 5 * 1024 * 1024;

function asBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_ZIP) return reject(new Error("That plugin file is too big (at most 5 MB)."));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(new Error("Couldn't read that file."));
    r.readAsDataURL(file);
  });
}

/** What a plugin adds, as chips. */
function Adds({ p }: { p: { connectors: unknown[]; blocs: unknown[]; skills: unknown[]; tools: unknown[] } }) {
  const parts = [
    [p.tools.length, "tool"],
    [p.connectors.length, "connector"],
    [p.blocs.length, "bloc"],
    [p.skills.length, "skill"],
  ] as const;
  return (
    <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5 }}>
      {parts
        .filter(([n]) => n > 0)
        .map(([n, word]) => (
          <Chip key={word} size="small" variant="outlined" label={`${n} ${word}${n > 1 ? "s" : ""}`} />
        ))}
    </Stack>
  );
}

/** What it can reach: worked out from its files, shown before you install it. */
function Reach({ r }: { r: PluginReach }) {
  const rows = [
    ["Calls", r.hosts.join(", ") || "no web address"],
    ["Needs keys for", r.keys.join(", ")],
    ["Uses your accounts", r.accounts.join(", ")],
    ["Its skills work on", r.sites.join(", ")],
    ["Asks you first before", r.risky.join(", ")],
  ].filter(([, v]) => v);
  return (
    <Stack spacing={0.25}>
      {rows.map(([k, v]) => (
        <Typography key={k} variant="caption" color="text.secondary">
          <b>{k}:</b> {v}
        </Typography>
      ))}
    </Stack>
  );
}

/** Tools → Plugins: installed plugins, the store's, adding one from a file, and making one from yours. */
export default function Plugins({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [data, setData] = useState<{ installed: InstalledPlugin[]; store: PluginInfo[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState<{ info: PluginInfo; file: string } | null>(null);
  const [removing, setRemoving] = useState<InstalledPlugin | null>(null);
  const [making, setMaking] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = () =>
    api
      .plugins()
      .then(setData)
      .catch((e) => setError(messageOf(e)));
  useEffect(() => {
    void load();
  }, []);

  const act = async (key: string, job: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await job();
      say(ok);
      await load();
      onChanged();
    } catch (e) {
      say(messageOf(e), true);
    } finally {
      setBusy("");
    }
  };
  const chose = async (f: File | undefined) => {
    if (!f) return;
    try {
      const b64 = await asBase64(f);
      setPreview({ info: await api.previewPlugin(b64), file: b64 });
    } catch (e) {
      say(messageOf(e), true);
    }
  };

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return null;
  const notYet = data.store.filter((p) => !p.error);
  return (
    <Stack spacing={2.5}>
      <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} sx={{ alignItems: { md: "center" } }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          A plugin adds tools, connectors, blocs and skills as plain files: no code runs inside Walaa. Before you install one, you
          see what it can reach; anything that sends, pays, deletes or publishes still asks you, and its skills ask before every
          click until you change them. Make your own with <code>walaa plugin new</code> (see docs/PLUGINS.md).
        </Typography>
        <input
          ref={file}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            void chose(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<FileUploadOutlined />} onClick={() => file.current?.click()}>
            Add a plugin file
          </Button>
          <Button startIcon={<Inventory2Outlined />} onClick={() => setMaking(true)}>
            Make one from yours
          </Button>
        </Stack>
      </Stack>

      <Box>
        <Typography variant="subtitle1" gutterBottom>
          Installed
        </Typography>
        {data.installed.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No plugins yet: install one from the store below, or add a plugin file.
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {data.installed.map((p) => (
              <Paper key={p.name} variant="outlined" sx={{ p: 2 }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                  <ToolIcon name={p.name} icon={p.logo} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                      <Typography sx={{ fontWeight: 700 }}>{p.title}</Typography>
                      <Chip size="small" label={p.release} />
                      {p.author && (
                        <Typography variant="caption" color="text.secondary">
                          by {p.author}
                        </Typography>
                      )}
                    </Stack>
                    <Typography variant="body2" color="text.secondary" sx={{ my: 0.5 }}>
                      {p.about}
                    </Typography>
                    <Adds p={{ ...p.added, tools: p.added.tools }} />
                    <Box sx={{ mt: 1 }}>
                      <Reach r={p.reach} />
                    </Box>
                    {p.tools.length > 0 && (
                      <Typography variant="caption" sx={{ display: "block", mt: 1, fontFamily: "'JetBrains Mono', monospace" }}>
                        {p.tools.flatMap((t) => t.actions.map((a) => `use tool ${t.name}.${a.name}`)).join("  ·  ")}
                      </Typography>
                    )}
                    {p.homepage && (
                      <Link variant="caption" href={p.homepage} target="_blank" rel="noopener noreferrer">
                        {p.homepage}
                      </Link>
                    )}
                  </Box>
                  <Stack direction="row" sx={{ alignItems: "center" }}>
                    <Tooltip title={p.on ? "On: turn it off" : "Off: turn it on"}>
                      <Switch
                        checked={p.on}
                        disabled={busy === p.name}
                        onChange={(e) =>
                          act(
                            p.name,
                            () => api.turnPlugin(p.name, e.target.checked),
                            e.target.checked ? "On." : "Off: nothing can use it.",
                          )
                        }
                      />
                    </Tooltip>
                    <Tooltip title="Download it (to share)">
                      <IconButton href={`/plugins/${p.name}/download`}>
                        <DownloadOutlined />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Remove">
                      <IconButton color="error" onClick={() => setRemoving(p)}>
                        <DeleteOutlineOutlined />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Box>

      {notYet.length > 0 && (
        <Box>
          <Typography variant="subtitle1" gutterBottom>
            In the store
          </Typography>
          <Box
            sx={{
              display: "grid",
              gap: 2,
              gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" },
            }}
          >
            {notYet.map((p) => {
              const update = p.installed && p.installedRelease !== p.release;
              return (
                <Card key={p.name} variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column", gap: 1 }}>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                    <ToolIcon name={p.name} icon={p.logo} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }}>{p.title}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {p.release}
                        {p.author ? ` · ${p.author}` : ""}
                      </Typography>
                    </Box>
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                    {p.about}
                  </Typography>
                  <Adds p={p} />
                  <Reach r={p.reach} />
                  <Button
                    variant={p.installed && !update ? "outlined" : "contained"}
                    disableElevation
                    disabled={!!busy || (p.installed && !update)}
                    onClick={() =>
                      act(
                        p.name,
                        () => api.installStorePlugin(p.name, !!update),
                        `${p.title} ${update ? "updated" : "installed"}.`,
                      )
                    }
                  >
                    {p.installed && !update ? "Installed" : update ? `Update to ${p.release}` : "Install"}
                  </Button>
                </Card>
              );
            })}
          </Box>
        </Box>
      )}

      {preview && (
        <Dialog open onClose={() => setPreview(null)} fullWidth maxWidth="sm">
          <DialogTitle>
            Install {preview.info.title} {preview.info.release}?
          </DialogTitle>
          <DialogContent>
            <Stack spacing={1.5}>
              <Typography variant="body2">{preview.info.about}</Typography>
              <Adds p={preview.info} />
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="subtitle2" gutterBottom>
                  What it can reach
                </Typography>
                <Reach r={preview.info.reach} />
              </Paper>
              {preview.info.conflicts && preview.info.conflicts.length > 0 && (
                <Alert severity="error">
                  It would replace what is yours: {preview.info.conflicts.join(", ")}. Rename or remove those first.
                </Alert>
              )}
              {preview.info.installedRelease && (
                <Alert severity="info">
                  {preview.info.installedRelease} is installed: installing replaces it with {preview.info.release}.
                </Alert>
              )}
              <Typography variant="caption" color="text.secondary">
                Install only plugins from people you trust. A plugin can't run code inside Walaa, but its connectors call the
                addresses above with the keys you give them.
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPreview(null)}>Cancel</Button>
            <Button
              variant="contained"
              disabled={!!busy || !!preview.info.conflicts?.length}
              onClick={() =>
                act(
                  "file",
                  () => api.installPlugin(preview.file, !!preview.info.installedRelease),
                  `${preview.info.title} installed.`,
                ).then(() => setPreview(null))
              }
            >
              Install
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {removing && (
        <Confirm
          open
          title={`Remove ${removing.title}?`}
          text="Its tools go away, and the connectors, blocs and skills it added go to the trash (you can bring them back from History → Trash)."
          label="Remove"
          onClose={() => setRemoving(null)}
          onYes={() => act(removing.name, () => api.removePlugin(removing.name), `${removing.title} removed.`)}
        />
      )}

      {making && <MakePlugin onClose={() => setMaking(false)} />}
    </Stack>
  );
}

/** Pick your connectors, blocs and skills, and download them as a plugin to share. Keys never go in it. */
function MakePlugin({ onClose }: { onClose: () => void }) {
  const say = useNotify();
  const [form, setForm] = useState({ name: "", title: "", about: "" });
  const [have, setHave] = useState<{ connectors: string[]; blocs: string[]; skills: string[] }>({
    connectors: [],
    blocs: [],
    skills: [],
  });
  const [picked, setPicked] = useState<Record<string, string[]>>({ connectors: [], blocs: [], skills: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void Promise.all([api.connectors(), api.blocs(), api.skills()])
      .then(([c, b, s]) => {
        const blocs = Array.isArray(b) ? b : b.blocs;
        const skills = Array.isArray(s) ? s : s.skills;
        setHave({
          connectors: c.map((x) => x.name),
          blocs: blocs.map((x) => x.name),
          skills: skills.map((x) => x.name),
        });
      })
      .catch((e) => setError(messageOf(e)));
  }, []);

  const toggle = (kind: string, name: string, on: boolean) =>
    setPicked({ ...picked, [kind]: on ? [...picked[kind], name] : picked[kind].filter((x) => x !== name) });
  const count = picked.connectors.length + picked.blocs.length + picked.skills.length;
  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const blob = await api.makePlugin({
        ...form,
        connectors: picked.connectors,
        blocs: picked.blocs,
        skills: picked.skills,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${form.name}-1.0.0.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      say("Downloaded: share the .zip, or change it with walaa plugin check / pack.");
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Make a plugin from yours</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <TextField
              size="small"
              label="Title"
              value={form.title}
              sx={{ flex: 1 }}
              onChange={(e) =>
                setForm({
                  ...form,
                  title: e.target.value,
                  name: e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "_")
                    .replace(/^[^a-z]+|_+$/g, "")
                    .slice(0, 30),
                })
              }
            />
            <TextField
              size="small"
              label="Short name"
              helperText="small letters, digits, _"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Stack>
          <TextField
            size="small"
            label="What it does"
            value={form.about}
            onChange={(e) => setForm({ ...form, about: e.target.value })}
          />
          {(["connectors", "blocs", "skills"] as const).map((kind) => (
            <Box key={kind}>
              <Typography variant="subtitle2">Your {kind}</Typography>
              {have[kind].length === 0 ? (
                <Typography variant="caption" color="text.secondary">
                  none yet
                </Typography>
              ) : (
                <Stack direction="row" sx={{ flexWrap: "wrap" }}>
                  {have[kind].map((n) => (
                    <FormControlLabel
                      key={n}
                      control={
                        <Checkbox
                          size="small"
                          checked={picked[kind].includes(n)}
                          onChange={(e) => toggle(kind, n, e.target.checked)}
                        />
                      }
                      label={<Typography variant="body2">{n}</Typography>}
                    />
                  ))}
                </Stack>
              )}
            </Box>
          ))}
          <Typography variant="caption" color="text.secondary">
            Keys and sign-ins never go in a plugin: whoever installs it pastes their own.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || count === 0 || form.name.length < 2} onClick={make}>
          Download the plugin
        </Button>
      </DialogActions>
    </Dialog>
  );
}
