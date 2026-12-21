import DoneOutlined from "@mui/icons-material/DoneOutlined";
import SkipNextOutlined from "@mui/icons-material/SkipNextOutlined";
import StopCircleOutlined from "@mui/icons-material/StopCircleOutlined";
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { api, type Approval } from "../api";
import { usePendingContext } from "../Shell";

type Decision = "approve" | "skip" | "stop";

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function Question({ a, onDone }: { a: Approval; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const values = Object.entries(a.values ?? {});

  async function decide(decision: Decision) {
    setBusy(true);
    setError("");
    try {
      await api.answer(a.id, decision);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center", flexWrap: "wrap" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {a.skill}
          </Typography>
          <Chip size="small" label={`step ${a.step} of ${a.total}`} />
          {a.source && <Chip size="small" variant="outlined" label={a.source} />}
        </Stack>
        <Typography sx={{ mb: 1 }}>{a.description}</Typography>
        {a.reason && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Why it asks: {a.reason}
          </Typography>
        )}
        {values.length > 0 && (
          <Box
            component="dl"
            sx={{ m: 0, display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", columnGap: 2, rowGap: 0.5 }}
          >
            {values.map(([k, v]) => (
              <Box key={k} sx={{ display: "contents" }}>
                <Typography component="dt" variant="body2" color="text.secondary">
                  {k}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: "anywhere" }}>
                  {typeof v === "string" ? v : JSON.stringify(v)}
                </Typography>
              </Box>
            ))}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          Asked {when(a.createdAt)} · gives up {when(a.expiresAt)}
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </CardContent>
      <CardActions sx={{ px: 2, pb: 2 }}>
        <Button variant="contained" startIcon={<DoneOutlined />} disabled={busy} onClick={() => decide("approve")}>
          Yes, do it
        </Button>
        <Button startIcon={<SkipNextOutlined />} disabled={busy} onClick={() => decide("skip")}>
          Skip this step
        </Button>
        <Button color="error" startIcon={<StopCircleOutlined />} disabled={busy} onClick={() => decide("stop")}>
          Stop the run
        </Button>
      </CardActions>
    </Card>
  );
}

/** The questions runs ask before a risky step (send, pay, delete, publish...). */
export default function Waiting() {
  const { items, error, refresh } = usePendingContext();
  return (
    <Stack spacing={2} sx={{ maxWidth: 760 }}>
      <Typography variant="h5">Needs you</Typography>
      {error && <Alert severity="error">Can't reach Walaa: {error}</Alert>}
      {!error && items.length === 0 && (
        <Alert severity="success">Nothing is waiting. When a run reaches a step that asks you first, it shows here.</Alert>
      )}
      {items.map((a) => (
        <Question key={a.id} a={a} onDone={refresh} />
      ))}
    </Stack>
  );
}
