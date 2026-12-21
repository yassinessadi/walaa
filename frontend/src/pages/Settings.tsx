import { Alert, Box, CircularProgress, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AppSettings } from "../api";
import { messageOf, useNotify } from "../notify";
import AiCard from "./settings/AiCard";
import { DesktopCard, TelegramCard } from "./settings/Channels";
import { AppearanceCard, MovedCard, PrivacyCard, TrashCard } from "./settings/Other";

export default function Settings() {
  const say = useNotify();
  const [st, setSt] = useState<AppSettings | null>(null);
  const [error, setError] = useState("");
  const paired = useRef<boolean | null>(null);

  const reload = useCallback(async () => {
    try {
      const s = await api.settings();
      setSt(s);
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // While waiting for the phone to pair, notice when it does.
  useEffect(() => {
    if (!st) return;
    if (paired.current === false && st.telegram.paired) say(`Paired with ${st.telegram.chatName} ✓`);
    paired.current = st.telegram.paired;
    if (!st.telegram.connected || st.telegram.paired) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [st, reload, say]);

  const run = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job();
      await reload();
      if (ok) say(ok);
    } catch (err) {
      say(messageOf(err), true);
    }
  };

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!st) return <CircularProgress />;
  return (
    <Stack spacing={3} sx={{ maxWidth: 1200 }}>
      <Typography variant="h5">Settings</Typography>
      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1fr)" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2.5}>
          <AiCard ai={st.ai} reload={reload} />
          <PrivacyCard />
        </Stack>
        <Stack spacing={2.5}>
          <AppearanceCard />
          <TelegramCard tg={st.telegram} run={run} />
          <DesktopCard cd={st.claudeDesktop} run={run} />
          <MovedCard />
          <TrashCard />
        </Stack>
      </Box>
    </Stack>
  );
}
