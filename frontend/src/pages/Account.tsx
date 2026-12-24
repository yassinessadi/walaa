import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import KeyOutlined from "@mui/icons-material/KeyOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type AccessToken, type Role } from "../api";
import { useMe } from "../auth";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { when } from "../words";
import { t as tr } from "../i18n";

export const ROLE_TEXT: Record<Role, string> = {
  owner: "Owner: everything, with people, keys and settings",
  member: "Member: builds, runs and approves",
  viewer: "Viewer: looks only",
};
const LOWER: Record<Role, Role[]> = { owner: ["owner", "member", "viewer"], member: ["member", "viewer"], viewer: ["viewer"] };

export function RoleChip({ role }: { role: Role }) {
  return (
    <Chip
      size="small"
      label={role}
      color={role === "owner" ? "secondary" : role === "member" ? "primary" : "default"}
      variant={role === "viewer" ? "outlined" : "filled"}
    />
  );
}

/** Access tokens: for the extension, Claude Desktop on another computer, scripts. */
export function Tokens({ everyone = false }: { everyone?: boolean }) {
  const { me } = useMe();
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [list, setList] = useState<AccessToken[] | null>(null);
  const [making, setMaking] = useState(false);
  const [label, setLabel] = useState("Chrome extension");
  const [role, setRole] = useState<Role>(me.user?.role ?? "member");
  const [days, setDays] = useState(0);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api
      .tokens(everyone)
      .then(setList)
      .catch((err) => setError(messageOf(err)));
  }, [everyone]);
  useEffect(load, [load]);
  const canMake = !!me.user && me.user.id !== "local" && !me.user.token;

  async function make() {
    try {
      const t = await api.makeToken(label.trim(), role, days || undefined);
      setMade(t.token);
      setMaking(false);
      load();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <Box>
      {dialog}
      {error && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {list?.length === 0 && (
        <Typography color="text.secondary" variant="body2" sx={{ mb: 1 }}>
          {tr("No tokens yet.")}
        </Typography>
      )}
      <Stack spacing={1}>
        {list?.map((t) => (
          <Stack
            key={t.id}
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", p: 1.25, border: 1, borderColor: "divider", borderRadius: 2 }}
          >
            <KeyOutlined color="action" />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }} noWrap>
                {t.label}{" "}
                <Typography component="span" variant="caption" color="text.secondary">
                  …{t.hint}
                </Typography>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {everyone && t.username ? `${t.username} · ` : ""}made {when(t.created)} ·{" "}
                {t.lastUsed ? `used ${when(t.lastUsed)}` : tr("never used")}
                {t.expires ? ` · ends ${when(t.expires)}` : ""}
              </Typography>
            </Box>
            <RoleChip role={t.role} />
            <Tooltip title={tr("Stop this token")}>
              <IconButton
                aria-label={`Stop ${t.label}`}
                onClick={() =>
                  ask({
                    title: `Stop “${t.label}”?`,
                    text: tr("Programs using it are refused from now on. You can make a new one any time."),
                    label: tr("Stop it"),
                    onYes: async () => {
                      try {
                        await api.revokeToken(t.id);
                        say(tr("Stopped."));
                        load();
                      } catch (err) {
                        say(messageOf(err), true);
                      }
                    },
                  })
                }
              >
                <DeleteOutlineOutlined />
              </IconButton>
            </Tooltip>
          </Stack>
        ))}
      </Stack>
      {canMake && (
        <Button sx={{ mt: 1.5 }} variant="outlined" startIcon={<KeyOutlined />} onClick={() => setMaking(true)}>
          {tr("Make a token")}
        </Button>
      )}

      <Dialog open={making} onClose={() => setMaking(false)} fullWidth maxWidth="xs">
        <DialogTitle>{tr("A new access token")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={tr("For")}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              helperText={tr("So you know what uses it")}
            />
            <TextField select label={tr("It may")} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {LOWER[me.user?.role ?? "viewer"].map((r) => (
                <MenuItem key={r} value={r}>
                  {ROLE_TEXT[r]}
                </MenuItem>
              ))}
            </TextField>
            {role === "viewer" && /extension|chrome|إضافة/i.test(label) && (
              <Alert severity="warning">
                {tr(
                  "The Chrome extension needs the member role: it sends what it records and runs skills. A viewer token only lets it look.",
                )}
              </Alert>
            )}
            <TextField select label={tr("Ends")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <MenuItem value={0}>{tr("Never (until you stop it)")}</MenuItem>
              <MenuItem value={30}>{tr("In 30 days")}</MenuItem>
              <MenuItem value={90}>{tr("In 90 days")}</MenuItem>
              <MenuItem value={365}>{tr("In a year")}</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMaking(false)}>{tr("Cancel")}</Button>
          <Button variant="contained" disabled={!label.trim()} onClick={make}>
            {tr("Make it")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!made} onClose={() => setMade(null)} fullWidth maxWidth="sm">
        <DialogTitle>{tr("Copy your token now")}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {tr("It is shown only this once. Walaa keeps only a fingerprint of it, so it can't show it again.")}
          </Alert>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <TextField
              fullWidth
              value={made ?? ""}
              slotProps={{ htmlInput: { readOnly: true, style: { fontFamily: "monospace" } } }}
            />
            <Tooltip title={tr("Copy")}>
              <IconButton
                aria-label={tr("Copy the token")}
                onClick={() => navigator.clipboard?.writeText(made ?? "").then(() => say(tr("Copied.")))}
              >
                <ContentCopyOutlined />
              </IconButton>
            </Tooltip>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {tr("In the Walaa extension: open its popup → Connection → paste it. In a program: send it as the header")}{" "}
            <code>{tr("Authorization: Bearer wla_…")}</code>
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setMade(null)}>
            {tr("I copied it")}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function Password() {
  const say = useNotify();
  const { refresh } = useMe();
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  async function change() {
    setError("");
    try {
      await api.changePassword(old, next);
      say(tr("Password changed. Sign in again with it."));
      void refresh();
    } catch (err) {
      setError(messageOf(err));
    }
  }
  return (
    <Stack spacing={1.5} sx={{ maxWidth: 420 }}>
      <TextField
        label={tr("Current password")}
        type="password"
        autoComplete="current-password"
        value={old}
        onChange={(e) => setOld(e.target.value)}
      />
      <TextField
        label={tr("New password")}
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        helperText={tr("At least 10 characters")}
      />
      <TextField
        label={tr("New password again")}
        type="password"
        autoComplete="new-password"
        value={again}
        error={!!again && again !== next}
        onChange={(e) => setAgain(e.target.value)}
      />
      {error && <Alert severity="error">{error}</Alert>}
      <Box>
        <Button variant="contained" disabled={!old || next.length < 10 || next !== again} onClick={change}>
          {tr("Change it")}
        </Button>
      </Box>
      <Typography variant="caption" color="text.secondary">
        {tr("Every browser where you are signed in is signed out.")}
      </Typography>
    </Stack>
  );
}

/** You: your role, your password and your access tokens. */
export default function Account() {
  const { me } = useMe();
  const user = me.user;
  if (!me.accounts)
    return (
      <Alert severity="info" sx={{ maxWidth: 760 }}>
        {tr(
          "Walaa has no accounts yet, so nobody signs in. To host Walaa for others or on a server, create the owner account in People & access.",
        )}
      </Alert>
    );
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 820 }}>
      <Box>
        <Typography variant="h5">{tr("Your account")}</Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.5 }}>
          <Typography color="text.secondary">
            {user?.name} ({user?.username})
          </Typography>
          {user && <RoleChip role={user.role} />}
        </Stack>
      </Box>
      {user?.id === "local" && (
        <Alert severity="info">
          {tr(
            "You came in from this computer without signing in (the owner allows it). Sign in with your account to change your password or make tokens.",
          )}
        </Alert>
      )}
      {user && user.id !== "local" && !user.token && (
        <Paper variant="outlined" sx={{ p: 2.5 }}>
          <Typography variant="h6" gutterBottom>
            {tr("Password")}
          </Typography>
          <Password />
        </Paper>
      )}
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography variant="h6">{tr("Access tokens")}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {tr(
            "For programs that use Walaa as you: the Walaa extension, scripts, Claude Desktop on another computer. A token never has more rights than you.",
          )}
        </Typography>
        <Tokens />
      </Paper>
    </Stack>
  );
}
