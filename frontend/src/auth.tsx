import LockOutlined from "@mui/icons-material/LockOutlined";
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, SIGNED_OUT, type Me, type Role } from "./api";
import { messageOf } from "./notify";
import { t } from "./i18n";

const NO_ONE: Me = {
  user: null,
  accounts: false,
  signInNeeded: false,
  canSetup: true,
  setupNeedsCode: false,
  localOpen: false,
  fromHere: true,
  server: false,
};

const AuthContext = createContext<{ me: Me; refresh: () => Promise<void> }>({ me: NO_ONE, refresh: async () => {} });

/** Who is signed in (null before accounts, or when this computer may come in without them). */
export const useMe = () => useContext(AuthContext);

/** What the person may do: owners everything, members build and run, viewers look. */
export function useRole(): Role {
  const { me } = useMe();
  if (!me.accounts) return "owner"; // before accounts, this computer may do everything
  return me.user?.role ?? "viewer";
}

function Screen({ title, text, children }: { title: string; text: ReactNode; children: ReactNode }) {
  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        p: 2,
        background: (t) =>
          `radial-gradient(circle at 20% 10%, ${t.vars?.palette.primary.main ?? t.palette.primary.main}2a, transparent 50%), radial-gradient(circle at 90% 90%, ${t.vars?.palette.secondary.main ?? t.palette.secondary.main}22, transparent 45%)`,
      }}
    >
      <Paper variant="outlined" sx={{ p: { xs: 3, sm: 4 }, width: "100%", maxWidth: 420, borderRadius: 4 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 2 }}>
          <Box
            sx={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              display: "grid",
              placeItems: "center",
              color: "#fff",
              background: "radial-gradient(circle at 34% 30%, #fff 0, #c9c2ff 22%, #5b4bff 62%, #2a1fb8 100%)",
            }}
          >
            <LockOutlined fontSize="small" />
          </Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            {title}
          </Typography>
        </Stack>
        <Typography color="text.secondary" sx={{ mb: 2.5 }}>
          {text}
        </Typography>
        {children}
      </Paper>
    </Box>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    setError("");
    try {
      await api.signInAs(username.trim(), password);
      setPassword("");
      onDone();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen
      title={t("Sign in to Walaa")}
      text={t("This Walaa has accounts. Sign in with the name and password the owner gave you.")}
    >
      <Stack
        component="form"
        spacing={2}
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <TextField
          label={t("User name")}
          autoComplete="username"
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <TextField
          label={t("Password")}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <Alert severity="error">{error}</Alert>}
        <Button type="submit" variant="contained" size="large" disabled={busy || !username.trim() || !password}>
          {busy ? <CircularProgress size={22} color="inherit" /> : t("Sign in")}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {t("Forgot your password? The owner can set a new one in People & access.")}
        </Typography>
      </Stack>
    </Screen>
  );
}

/** The first account: the owner. Shown on a server before anyone exists, and in People & access. */
export function SetupForm({ needsCode, onDone }: { needsCode: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = !!again && again !== password;
  async function go() {
    setBusy(true);
    setError("");
    try {
      await api.setup({ username: username.trim(), password, name: name.trim(), code: code.trim() || undefined });
      onDone();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack
      component="form"
      spacing={2}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <TextField label={t("Your name")} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Sara")} />
      <TextField
        label={t("User name (to sign in)")}
        autoComplete="username"
        value={username}
        onChange={(e) => setUsername(e.target.value.toLowerCase())}
        helperText={t("Small letters, digits, dots or dashes, like sara")}
      />
      <TextField
        label={t("Password")}
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        helperText={t("At least 10 characters. A few words make a good one.")}
      />
      <TextField
        label={t("The password again")}
        type="password"
        autoComplete="new-password"
        value={again}
        error={mismatch}
        helperText={mismatch ? t("Not the same") : " "}
        onChange={(e) => setAgain(e.target.value)}
      />
      {needsCode && (
        <TextField
          label={t("Setup code")}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          helperText={t("Printed in the server's logs: docker compose logs walaa, or the Logs tab in Dokploy")}
        />
      )}
      {error && <Alert severity="error">{error}</Alert>}
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={busy || !username.trim() || password.length < 10 || password !== again || (needsCode && !code.trim())}
      >
        {busy ? <CircularProgress size={22} color="inherit" /> : t("Create the owner account")}
      </Button>
    </Stack>
  );
}

/** Shows the app to someone allowed in, and the sign-in (or first setup) to anyone else. */
export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      setMe(await api.me());
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const again = () => void refresh();
    window.addEventListener(SIGNED_OUT, again);
    return () => window.removeEventListener(SIGNED_OUT, again);
  }, [refresh]);

  if (!me)
    return (
      <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 2 }}>
        {error ? <Alert severity="error">{t("Can't reach Walaa: {error}", { error: error })}</Alert> : <CircularProgress />}
      </Box>
    );
  if (me.signInNeeded && me.canSetup)
    return (
      <Screen
        title={t("Welcome to Walaa")}
        text={t("This Walaa runs on a server and has no owner yet. Create the owner account: you can add other people after.")}
      >
        <SetupForm needsCode={me.setupNeedsCode} onDone={refresh} />
      </Screen>
    );
  if (me.signInNeeded) return <SignIn onDone={refresh} />;
  return <AuthContext.Provider value={{ me, refresh }}>{children}</AuthContext.Provider>;
}
