import AddOutlined from "@mui/icons-material/AddOutlined";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import DnsOutlined from "@mui/icons-material/DnsOutlined";
import PlayArrowOutlined from "@mui/icons-material/PlayArrowOutlined";
import VerifiedUserOutlined from "@mui/icons-material/VerifiedUserOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Paper,
  Radio,
  RadioGroup,
  Skeleton,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type SshResult, type SshServer, type SshState } from "../api";
import { useRole } from "../auth";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { when } from "../words";

const mono = { fontFamily: "'JetBrains Mono', monospace", fontSize: 13 };

function Output({ r }: { r: SshResult }) {
  return (
    <Box
      component="pre"
      sx={{
        ...mono,
        m: 0,
        mt: 1,
        p: 1.25,
        borderRadius: 1,
        bgcolor: "action.hover",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        maxHeight: 320,
        overflow: "auto",
        borderLeft: 3,
        borderColor: r.exit === 0 ? "success.main" : "error.main",
      }}
    >
      {`exit ${r.exit} · ${r.took} ms\n${r.output || "(nothing printed)"}`}
    </Box>
  );
}

/** Add a server: its address, then confirm the fingerprint it shows. */
function AddServer({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [user, setUser] = useState("root");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState<SshServer | null>(null);
  const [picked, setPicked] = useState("");

  function reset() {
    setName("");
    setHost("");
    setPort("22");
    setUser("root");
    setError("");
    setAdded(null);
    setPicked("");
  }

  async function add() {
    setBusy(true);
    setError("");
    try {
      const s = await api.sshAdd({ name: name.trim(), host: host.trim(), port: Number(port) || 22, user: user.trim() });
      setAdded(s);
      setPicked(s.offered.find((f) => f.startsWith("ED25519")) ?? s.offered[0] ?? "");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function trust() {
    if (!added) return;
    setBusy(true);
    setError("");
    try {
      await api.sshTrust(added.name, picked);
      reset();
      onDone();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const kind = picked.split(" ")[0]?.toLowerCase() || "ed25519";
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{added ? `Is this really ${added.host}?` : "Add a server"}</DialogTitle>
      <DialogContent>
        {!added ? (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase())}
              helperText="How blocs and agents call it, like web-1"
            />
            <TextField label="Address" value={host} onChange={(e) => setHost(e.target.value)} placeholder="server.example.com" />
            <Stack direction="row" spacing={2}>
              <TextField
                label="Port"
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
                sx={{ width: 120 }}
              />
              <TextField label="User" value={user} onChange={(e) => setUser(e.target.value)} sx={{ flex: 1 }} />
            </Stack>
          </Stack>
        ) : (
          <Stack spacing={1.5} sx={{ pt: 1 }}>
            <Typography variant="body2">
              This is what the server at {added.host}:{added.port} showed. On the server itself, run the command below and check
              that it prints the same fingerprint. If it doesn't, someone may be in between: don't trust it.
            </Typography>
            <Box component="pre" sx={{ ...mono, m: 0, p: 1, bgcolor: "action.hover", borderRadius: 1, overflowX: "auto" }}>
              ssh-keygen -lf /etc/ssh/ssh_host_{kind}_key.pub
            </Box>
            <RadioGroup value={picked} onChange={(e) => setPicked(e.target.value)}>
              {added.offered.map((f) => (
                <FormControlLabel
                  key={f}
                  value={f}
                  control={<Radio size="small" />}
                  label={<Typography sx={{ ...mono, overflowWrap: "anywhere" }}>{f}</Typography>}
                />
              ))}
            </RadioGroup>
            <Typography variant="caption" color="text.secondary">
              Walaa keeps this fingerprint and refuses the server if it ever changes.
            </Typography>
          </Stack>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          onClick={() => {
            onClose();
            if (added) onDone(); // it was added; it waits to be trusted
            reset();
          }}
        >
          {added ? "Not now" : "Cancel"}
        </Button>
        {!added ? (
          <Button variant="contained" disabled={busy || !name || !host || !user} onClick={add}>
            {busy ? <CircularProgress size={20} color="inherit" /> : "Read its fingerprint"}
          </Button>
        ) : (
          <Button variant="contained" disabled={busy || !picked} startIcon={<VerifiedUserOutlined />} onClick={trust}>
            It matches: trust it
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function AllowList({ server, onSaved }: { server: SshServer; onSaved: () => void }) {
  const say = useNotify();
  const [adding, setAdding] = useState("");
  async function save(commands: string[]) {
    try {
      await api.sshAllow(server.name, commands);
      onSaved();
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  return (
    <Box>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        Runs without asking
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>
        Everything else asks you first in Needs you. “uptime” allows exactly that; “systemctl status *” allows it with plain words
        after it (never ; | & $ or quotes).
      </Typography>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mb: 1 }}>
        {server.allow.length === 0 && (
          <Typography variant="caption" color="text.secondary">
            Nothing yet: every command asks.
          </Typography>
        )}
        {server.allow.map((c) => (
          <Chip key={c} size="small" label={c} sx={mono} onDelete={() => void save(server.allow.filter((x) => x !== c))} />
        ))}
      </Stack>
      <Stack direction="row" spacing={1}>
        <TextField
          size="small"
          placeholder="df -h"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && adding.trim()) {
              void save([...server.allow, adding.trim()]).then(() => setAdding(""));
            }
          }}
          slotProps={{ htmlInput: { "aria-label": `Allow a command on ${server.name}`, style: mono } }}
          sx={{ flex: 1, maxWidth: 360 }}
        />
        <Button
          size="small"
          startIcon={<AddOutlined />}
          disabled={!adding.trim()}
          onClick={() => void save([...server.allow, adding.trim()]).then(() => setAdding(""))}
        >
          Allow
        </Button>
      </Stack>
    </Box>
  );
}

function ServerCard({ s, keyReady, reload }: { s: SshServer; keyReady: boolean; reload: () => void }) {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SshResult | null>(null);
  const [error, setError] = useState("");

  async function go(test: boolean) {
    setBusy(true);
    setError("");
    try {
      setResult(test ? await api.sshTest(s.name) : await api.sshRun(s.name, command));
      reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      {dialog}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <DnsOutlined color="primary" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700 }}>{s.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ ...mono, overflowWrap: "anywhere" }}>
            {s.user}@{s.host}
            {s.port !== 22 ? `:${s.port}` : ""}
          </Typography>
        </Box>
        {s.trusted ? (
          <Tooltip title={s.trusted}>
            <Chip size="small" color="success" variant="outlined" icon={<VerifiedUserOutlined />} label="fingerprint kept" />
          </Tooltip>
        ) : (
          <Chip size="small" color="warning" label="fingerprint not confirmed" />
        )}
        <Typography variant="caption" color="text.secondary">
          {s.lastUsed ? `used ${when(s.lastUsed)}` : "never used"}
        </Typography>
      </Stack>
      {!s.trusted && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          Walaa won't connect until you confirm this server's fingerprint. Remove it and add it again to read the fingerprint
          anew.
        </Alert>
      )}
      {s.trusted && (
        <Stack spacing={2} sx={{ mt: 2 }}>
          <AllowList server={s} onSaved={reload} />
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>
              Run a command yourself
            </Typography>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                fullWidth
                placeholder="uptime"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && command.trim() && !busy && void go(false)}
                slotProps={{ htmlInput: { "aria-label": `Command for ${s.name}`, style: mono } }}
              />
              <Button
                variant="contained"
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <PlayArrowOutlined />}
                disabled={busy || !command.trim() || !keyReady}
                onClick={() => void go(false)}
              >
                Run
              </Button>
            </Stack>
            {error && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {error}
              </Alert>
            )}
            {result && <Output r={result} />}
          </Box>
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
        {s.trusted && (
          <Button size="small" disabled={busy || !keyReady} onClick={() => void go(true)}>
            Test the connection
          </Button>
        )}
        <Button
          size="small"
          color="error"
          onClick={() =>
            ask({
              title: `Remove ${s.name}?`,
              text: "Walaa forgets the server and its fingerprint. Blocs and agents that use it stop at that step. Nothing changes on the server itself (remove Walaa's key from its authorized_keys there if you want).",
              label: "Remove",
              onYes: async () => {
                try {
                  await api.sshRemove(s.name);
                  reload();
                } catch (err) {
                  say(messageOf(err), true);
                }
              },
            })
          }
        >
          Remove
        </Button>
      </Stack>
    </Paper>
  );
}

/** Your servers over SSH: off until the owner turns it on; every command asks unless allowed. */
export default function Servers() {
  const role = useRole();
  const say = useNotify();
  const [state, setState] = useState<SshState | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    api
      .ssh()
      .then((s) => {
        setState(s);
        setError("");
      })
      .catch((err) => setError(messageOf(err)));
  }, []);
  useEffect(load, [load]);

  if (role !== "owner") return <Alert severity="info">Only the owner manages servers.</Alert>;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!state) return <Skeleton variant="rounded" height={240} />;

  const keyLine = state.publicKey ?? "";
  // Adds the key once (not again if it is there), with the rights sshd wants.
  const addKeyLine = `umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && (grep -qxF '${keyLine}' ~/.ssh/authorized_keys || echo '${keyLine}' >> ~/.ssh/authorized_keys)`;
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 900 }}>
      <Box>
        <Typography variant="h5">Servers (SSH)</Typography>
        <Typography color="text.secondary">
          Let blocs and agents run commands on your own servers. Every command asks you first in Needs you, unless you allow it on
          that server. Only an owner can answer, and every command goes into the activity log.
        </Typography>
      </Box>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <FormControlLabel
          control={
            <Switch
              checked={state.enabled}
              onChange={async (e) => {
                try {
                  setState(await api.sshEnable(e.target.checked));
                } catch (err) {
                  say(messageOf(err), true);
                }
              }}
            />
          }
          label="Walaa may use SSH"
        />
        {!state.available && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            The OpenSSH client isn't on this computer. On Windows: Settings → System → Optional features → add “OpenSSH Client”.
            The Docker image has it.
          </Alert>
        )}
      </Paper>

      {state.enabled && (
        <>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="h6">Walaa's key</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Walaa signs in with its own key, never a password. Its private half never leaves this computer (or the server Walaa
              runs on). Add the public half to each server once.
            </Typography>
            {!state.publicKey ? (
              <Button
                variant="contained"
                onClick={async () => {
                  try {
                    await api.sshKey();
                    load();
                  } catch (err) {
                    say(messageOf(err), true);
                  }
                }}
              >
                Make Walaa's key
              </Button>
            ) : (
              <>
                <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
                  <Box
                    component="pre"
                    sx={{
                      ...mono,
                      m: 0,
                      p: 1,
                      flex: 1,
                      bgcolor: "action.hover",
                      borderRadius: 1,
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {keyLine}
                  </Box>
                  <Tooltip title="Copy">
                    <IconButton
                      aria-label="Copy Walaa's public key"
                      onClick={() => navigator.clipboard?.writeText(keyLine).then(() => say("Copied."))}
                    >
                      <ContentCopyOutlined />
                    </IconButton>
                  </Tooltip>
                </Stack>
                <Typography variant="body2" sx={{ mt: 1.5 }}>
                  On each server, as the user Walaa signs in as:
                </Typography>
                <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", mt: 0.5 }}>
                  <Box
                    component="pre"
                    sx={{
                      ...mono,
                      m: 0,
                      p: 1,
                      flex: 1,
                      bgcolor: "action.hover",
                      borderRadius: 1,
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {addKeyLine}
                  </Box>
                  <Tooltip title="Copy the command">
                    <IconButton
                      aria-label="Copy the command that adds Walaa's key"
                      onClick={() =>
                        navigator.clipboard?.writeText(addKeyLine).then(() => say("Copied: paste it on the server."))
                      }
                    >
                      <ContentCopyOutlined />
                    </IconButton>
                  </Tooltip>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  A user with only the rights Walaa needs (not root) is safer: then even an approved command can't do more.
                </Typography>
              </>
            )}
          </Paper>

          <Stack direction="row" sx={{ alignItems: "center" }}>
            <Typography variant="h6" sx={{ flex: 1 }}>
              Servers
            </Typography>
            <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setAdding(true)} disabled={!state.available}>
              Add a server
            </Button>
          </Stack>
          {state.servers.length === 0 && <Typography color="text.secondary">No servers yet.</Typography>}
          {state.servers.map((s) => (
            <ServerCard key={s.name} s={s} keyReady={!!state.publicKey} reload={load} />
          ))}
          <Typography variant="body2" color="text.secondary">
            In a bloc: <code>use tool ssh.run with server = "web-1", command = "df -h" -&gt; disk</code>. An agent:{" "}
            <code>can use tool ssh.run</code>.
          </Typography>
          <AddServer
            open={adding}
            onClose={() => setAdding(false)}
            onDone={() => {
              setAdding(false);
              load();
            }}
          />
        </>
      )}
    </Stack>
  );
}
