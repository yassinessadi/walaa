import CenterFocusStrongOutlined from "@mui/icons-material/CenterFocusStrongOutlined";
import StopRounded from "@mui/icons-material/StopRounded";
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from "@mui/material";
import { Link } from "react-router";
import type { RunState } from "../api";

interface Props {
  run: RunState | null;
  onStop: () => void;
  onAnswer: (decision: "approve" | "skip" | "stop") => void;
  onShowStep: () => void;
}

const STATUS: Record<string, [string, "default" | "success" | "error" | "warning" | "info"]> = {
  running: ["Running", "info"],
  done: ["Done", "success"],
  failed: ["Failed", "error"],
  stopped: ["Stopped", "warning"],
  expired: ["Nobody answered", "warning"],
};

/** What a run says while it runs: its messages, the question it waits on, and how it ended. */
export default function RunPanel({ run, onStop, onAnswer, onShowStep }: Props) {
  if (!run)
    return (
      <Typography color="text.secondary" sx={{ p: 2 }}>
        Press <b>Run</b>: the step that is running lights up on the canvas, and what the bloc says shows here.
      </Typography>
    );
  const running = run.status === "running";
  const [label, color] = STATUS[run.status] ?? [run.status, "default"];
  return (
    <Box sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <Chip
          size="small"
          color={color}
          label={label}
          icon={running ? <CircularProgress size={12} color="inherit" sx={{ ml: "6px !important" }} /> : undefined}
        />
        {running && (
          <Button size="small" startIcon={<CenterFocusStrongOutlined />} onClick={onShowStep}>
            Show the step
          </Button>
        )}
        {running && (
          <Button size="small" color="error" startIcon={<StopRounded />} onClick={onStop}>
            Stop
          </Button>
        )}
      </Stack>
      {run.waiting && (
        <Alert
          severity="info"
          variant="outlined"
          sx={{ mb: 1 }}
          action={
            <Stack direction="row" spacing={1}>
              {run.waiting.stepUp ? (
                <Button size="small" variant="contained" component={Link} to="/waiting">
                  Answer in Needs you
                </Button>
              ) : (
                <Button size="small" variant="contained" onClick={() => onAnswer("approve")}>
                  Yes
                </Button>
              )}
              <Button size="small" onClick={() => onAnswer("skip")}>
                No
              </Button>
              <Button size="small" color="error" onClick={() => onAnswer("stop")}>
                Stop the bloc
              </Button>
            </Stack>
          }
        >
          <b dir="auto">{run.waiting.question}?</b>
        </Alert>
      )}
      <Box component="ol" className="log" dir="auto">
        {run.lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </Box>
      {run.error && (
        <Alert severity="error" sx={{ mt: 1 }}>
          <span dir="auto">{run.error}</span>
        </Alert>
      )}
      {run.result && (
        <Alert severity="success" icon={false} sx={{ mt: 1 }}>
          <b>Result: </b>
          <span dir="auto">{run.result}</span>
        </Alert>
      )}
    </Box>
  );
}
