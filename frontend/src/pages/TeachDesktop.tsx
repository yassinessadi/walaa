import FiberManualRecord from "@mui/icons-material/FiberManualRecord";
import CloseRounded from "@mui/icons-material/CloseRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import { Alert, Box, Button, Chip, IconButton, List, ListItem, ListItemText, Paper, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, type DesktopStep, type DesktopTeach } from "../api";
import { messageOf, useNotify } from "../notify";

/** One step in plain words: "Pressed Save in notepad", "Typed in Text editor". */
function said(s: DesktopStep): { what: string; detail?: string } {
  if (s.action === "click") return { what: `Pressed “${s.name}” in ${s.app}` };
  return { what: `Typed in ${s.field || "the text"} (${s.app})`, detail: s.text };
}

/** Teach on the desktop: Walaa watches only the apps you allowed, only while you press Record. */
export default function TeachDesktop() {
  const say = useNotify();
  const navigate = useNavigate();
  const [state, setState] = useState<DesktopTeach | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await api.desktopTeach());
    } catch (err) {
      say(messageOf(err), true);
    }
  }, [say]);
  useEffect(() => {
    load();
  }, [load]);
  // While it watches, show each new step as it comes.
  useEffect(() => {
    if (!state?.recording) return;
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, [state?.recording, load]);

  async function act(run: () => Promise<DesktopTeach>) {
    setBusy(true);
    try {
      setState(await run());
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }

  const steps = state?.steps ?? [];
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 820 }}>
      <Box>
        <Typography variant="h4">Teach on the desktop</Typography>
        <Typography color="text.secondary">
          Press Record, do the task once in an app you allowed, then press Stop. Walaa writes down the buttons you pressed and
          what you typed, you read the steps, and it becomes a bloc it can do by itself.
        </Typography>
      </Box>

      <Alert severity="info">
        It only watches while you press Record (an hour at most), only in the apps you allowed in{" "}
        <Link to="/tools">Tools → desktop</Link>. It keeps the names of buttons and fields, never the mouse, the screen or
        passwords. When it does the task later, pressing send, delete or pay still asks you first.
      </Alert>

      {state?.error && <Alert severity="warning">{state.error}</Alert>}

      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
          {state?.recording ? (
            <Button
              variant="contained"
              color="error"
              startIcon={<StopRounded />}
              disabled={busy}
              onClick={() => act(api.stopDesktopTeach)}
            >
              Stop
            </Button>
          ) : (
            <Button
              variant="contained"
              color="error"
              startIcon={<FiberManualRecord />}
              disabled={busy}
              onClick={() => act(api.startDesktopTeach)}
            >
              Record
            </Button>
          )}
          {state?.recording && <Chip color="error" variant="outlined" label="Watching…" />}
          {(state?.apps ?? []).map((a) => (
            <Chip key={a} size="small" label={a} />
          ))}
          <Box sx={{ flex: 1 }} />
          {steps.length > 0 && !state?.recording && (
            <Button color="inherit" disabled={busy} onClick={() => act(api.forgetDesktopTeach)}>
              Forget it
            </Button>
          )}
        </Stack>

        <Typography variant="subtitle1" sx={{ mt: 2, fontWeight: 600 }}>
          What I saw ({steps.length})
        </Typography>
        {steps.length === 0 ? (
          <Typography color="text.secondary" variant="body2">
            Nothing yet.
          </Typography>
        ) : (
          <List dense>
            {steps.map((s, i) => {
              const { what, detail } = said(s);
              return (
                <ListItem
                  key={i}
                  disableGutters
                  secondaryAction={
                    !state?.recording && (
                      <IconButton
                        edge="end"
                        size="small"
                        aria-label={`Remove step ${i + 1}`}
                        disabled={busy}
                        onClick={() => act(() => api.removeDesktopStep(i))}
                      >
                        <CloseRounded fontSize="small" />
                      </IconButton>
                    )
                  }
                >
                  <ListItemText
                    primary={`${i + 1}. ${what}`}
                    secondary={detail}
                    slotProps={{ secondary: { sx: { whiteSpace: "pre-wrap" } } }}
                  />
                </ListItem>
              );
            })}
          </List>
        )}

        {state?.bloc && !state.recording && (
          <Button variant="contained" sx={{ mt: 1 }} onClick={() => navigate("/editor", { state: { draft: state.bloc } })}>
            Open as a bloc →
          </Button>
        )}
      </Paper>
    </Stack>
  );
}
