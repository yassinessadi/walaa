import PersonAddOutlined from "@mui/icons-material/PersonAddOutlined";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type ActivityItem, type Role, type User } from "../api";
import { SetupForm, useMe } from "../auth";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { when } from "../words";
import { ROLE_TEXT, Tokens } from "./Account";

function NewPerson({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [error, setError] = useState("");
  async function add() {
    setError("");
    try {
      await api.addUser({ username: username.trim(), password, name: name.trim(), role });
      setName("");
      setUsername("");
      setPassword("");
      onAdded();
    } catch (err) {
      setError(messageOf(err));
    }
  }
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add a person</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField
            label="User name (to sign in)"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            autoComplete="off"
          />
          <TextField
            label="First password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText="At least 10 characters. Give it to them; they can change it in Your account."
          />
          <TextField select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(["viewer", "member", "owner"] as Role[]).map((r) => (
              <MenuItem key={r} value={r}>
                {ROLE_TEXT[r]}
              </MenuItem>
            ))}
          </TextField>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!username.trim() || password.length < 10} onClick={add}>
          Add
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function NewPassword({ user, onClose }: { user: User | null; onClose: () => void }) {
  const say = useNotify();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <Dialog open={!!user} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>A new password for {user?.name}</DialogTitle>
      <DialogContent>
        <TextField
          fullWidth
          sx={{ mt: 1 }}
          label="New password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          helperText="They are signed out everywhere and sign in with this one."
        />
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={password.length < 10}
          onClick={async () => {
            try {
              await api.changeUser(user!.id, { password });
              say("New password set.");
              setPassword("");
              onClose();
            } catch (err) {
              setError(messageOf(err));
            }
          }}
        >
          Set it
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PeopleList() {
  const { me } = useMe();
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [users, setUsers] = useState<User[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const load = useCallback(() => {
    api
      .users()
      .then(setUsers)
      .catch((err) => say(messageOf(err), true));
  }, [say]);
  useEffect(load, [load]);

  async function change(u: User, c: Parameters<typeof api.changeUser>[1], done: string) {
    try {
      await api.changeUser(u.id, c);
      say(done);
      load();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Box>
      {dialog}
      <NewPerson
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => {
          setAdding(false);
          say("Added. Give them their name and password.");
          load();
        }}
      />
      <NewPassword user={resetting} onClose={() => setResetting(null)} />
      <Stack spacing={1}>
        {users?.map((u) => (
          <Stack
            key={u.id}
            direction={{ xs: "column", sm: "row" }}
            spacing={1.5}
            sx={{
              p: 1.5,
              border: 1,
              borderColor: "divider",
              borderRadius: 2,
              alignItems: { sm: "center" },
              opacity: u.disabled ? 0.55 : 1,
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }}>
                {u.name}{" "}
                <Typography component="span" variant="body2" color="text.secondary">
                  {u.username}
                  {u.id === me.user?.id ? " · you" : ""}
                  {u.disabled ? " · turned off" : ""}
                </Typography>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {u.lastSignIn ? `signed in ${when(u.lastSignIn)}` : "never signed in"} · added {when(u.createdAt)}
              </Typography>
            </Box>
            <TextField
              select
              size="small"
              value={u.role}
              sx={{ minWidth: 130 }}
              onChange={(e) => change(u, { role: e.target.value as Role }, `${u.name} is ${e.target.value} now.`)}
              slotProps={{ htmlInput: { "aria-label": `Role of ${u.username}` } }}
            >
              {(["viewer", "member", "owner"] as Role[]).map((r) => (
                <MenuItem key={r} value={r}>
                  {r}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={0.5}>
              <Button size="small" onClick={() => setResetting(u)}>
                New password
              </Button>
              {u.id !== me.user?.id && (
                <>
                  <Button
                    size="small"
                    onClick={() =>
                      change(
                        u,
                        { disabled: !u.disabled },
                        u.disabled ? `${u.name} can sign in again.` : `${u.name} is turned off.`,
                      )
                    }
                  >
                    {u.disabled ? "Turn on" : "Turn off"}
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    onClick={() =>
                      ask({
                        title: `Remove ${u.name}?`,
                        text: "They can't sign in any more and their tokens stop working. What they made stays.",
                        label: "Remove",
                        onYes: async () => {
                          try {
                            await api.removeUser(u.id);
                            say(`${u.name} is removed.`);
                            load();
                          } catch (err) {
                            say(messageOf(err), true);
                          }
                        },
                      })
                    }
                  >
                    Remove
                  </Button>
                </>
              )}
            </Stack>
          </Stack>
        ))}
      </Stack>
      <Button sx={{ mt: 1.5 }} variant="contained" startIcon={<PersonAddOutlined />} onClick={() => setAdding(true)}>
        Add a person
      </Button>
    </Box>
  );
}

const EVENT_TEXT: Record<string, string> = {
  "signed in": "signed in",
  "sign-in failed": "a wrong password",
  "sign-in refused": "sign-in refused (too many tries)",
  "user added": "added a person",
  "user changed": "changed a person",
  "user removed": "removed a person",
  "token made": "made a token",
  "token revoked": "stopped a token",
  "password changed": "changed their password",
  "settings changed": "changed the sign-in settings",
};

function Activity() {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [who, setWho] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () =>
        api
          .activity(who.trim())
          .then(setItems)
          .catch((err) => setError(messageOf(err))),
      250,
    );
    return () => clearTimeout(timer);
  }, [who]);
  return (
    <Box>
      <TextField
        size="small"
        label="Only this person"
        value={who}
        onChange={(e) => setWho(e.target.value.toLowerCase())}
        sx={{ mb: 1.5 }}
      />
      {error && <Alert severity="error">{error}</Alert>}
      {items?.length === 0 && <Typography color="text.secondary">Nothing yet.</Typography>}
      <Box sx={{ maxHeight: 520, overflow: "auto" }}>
        {items?.map((e, i) => (
          <Stack
            key={i}
            direction="row"
            spacing={1.5}
            sx={{ py: 0.75, borderBottom: 1, borderColor: "divider", alignItems: "baseline" }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 96, flexShrink: 0 }}>
              {when(e.at)}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 90, flexShrink: 0 }}>
              {e.by ?? (e.event.startsWith("sign-in") ? e.target : "—")}
            </Typography>
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              {e.event === "did" ? (
                <>
                  <code>{e.what}</code>
                  {e.status && e.status >= 400 ? (
                    <Typography component="span" color="error.main" variant="body2">{` → ${e.status}`}</Typography>
                  ) : (
                    ""
                  )}
                  {e.via ? ` (token “${e.via}”)` : ""}
                </>
              ) : (
                `${EVENT_TEXT[e.event] ?? e.event}${e.target && e.by ? `: ${e.target}` : ""}${e.role ? ` (${e.role})` : ""}${e.address ? ` from ${e.address}` : ""}`
              )}
            </Typography>
          </Stack>
        ))}
      </Box>
    </Box>
  );
}

/** People who may use this Walaa, their roles and tokens, and who did what. */
export default function People() {
  const { me, refresh } = useMe();
  const say = useNotify();
  const [tab, setTab] = useState(0);

  if (!me.accounts)
    return (
      <Stack spacing={2.5} sx={{ maxWidth: 760 }}>
        <Box>
          <Typography variant="h5">People & access</Typography>
          <Typography color="text.secondary">
            Right now Walaa answers only on this computer and nobody signs in. Create the owner account to let other people in
            with their own roles, to host Walaa on a server, and to see who did what.
          </Typography>
        </Box>
        <Alert severity="info">
          After this, everyone signs in, here too. You can let this computer in without signing in (below, once the account
          exists). The Walaa extension then needs an access token (Your account → Access tokens).
        </Alert>
        <Paper variant="outlined" sx={{ p: 3, maxWidth: 460 }}>
          <Typography variant="h6" gutterBottom>
            Create the owner account
          </Typography>
          <SetupForm needsCode={me.setupNeedsCode} onDone={() => void refresh().then(() => say("You are the owner now."))} />
        </Paper>
      </Stack>
    );

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 980 }}>
      <Box>
        <Typography variant="h5">People & access</Typography>
        <Typography color="text.secondary">Who may use this Walaa, what each may do, and what they did.</Typography>
      </Box>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <FormControlLabel
          control={
            <Switch
              checked={me.localOpen}
              onChange={async (e) => {
                try {
                  await api.authSettings(e.target.checked);
                  await refresh();
                } catch (err) {
                  say(messageOf(err), true);
                }
              }}
            />
          }
          label="This computer may come in without signing in"
        />
        <Typography variant="body2" color="text.secondary">
          Only for requests from this computer itself (127.0.0.1): never from the network, Docker or the internet. Handy for the
          extension and Claude Desktop here; leave it off if others use this computer.
        </Typography>
      </Paper>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable">
        <Tab label="People" />
        <Tab label="All tokens" />
        <Tab label="Activity" />
      </Tabs>
      <Box>
        {tab === 0 && <PeopleList />}
        {tab === 1 && <Tokens everyone />}
        {tab === 2 && <Activity />}
      </Box>
    </Stack>
  );
}
