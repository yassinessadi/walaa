import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type RunState } from "../../api";
import { messageOf } from "../../notify";

/** Give a saved agent a task now and watch it work, step by step. */
export default function TryPanel({ agent, dirty }: { agent: string | null; dirty: boolean }) {
  const [task, setTask] = useState("");
  const [run, setRun] = useState<RunState | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const running = run?.status === "running";

  // follow the run while it goes
  useEffect(() => {
    if (!run || run.status !== "running") return;
    const id = setTimeout(() => {
      api
        .runState(run.id)
        .then(setRun)
        .catch(() => {});
    }, 700);
    return () => clearTimeout(id);
  }, [run]);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [run?.lines.length]);

  const start = async () => {
    if (!agent || !task.trim()) return;
    setError("");
    setStarting(true);
    try {
      const r = await api.tryAgent(agent, task.trim());
      setRun({ id: r.id, status: "running", lines: [], waiting: null });
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6">Try it</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Give it a task and watch each step. Steps that send, pay or delete still wait for you in Needs you.
      </Typography>
      {!agent ? (
        <Alert severity="info" variant="outlined">
          Save the agent to try it.
        </Alert>
      ) : (
        <Stack spacing={1.25}>
          {dirty && (
            <Alert severity="warning" variant="outlined" sx={{ py: 0 }}>
              You have changes: it runs as last saved.
            </Alert>
          )}
          <TextField
            multiline
            minRows={2}
            maxRows={6}
            size="small"
            placeholder="Find the 3 best-rated cafés in Rabat and say why"
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void start();
            }}
            slotProps={{ htmlInput: { dir: "auto" } }}
          />
          <Stack direction="row" spacing={1}>
            <Button
              variant="contained"
              disableElevation
              startIcon={starting ? <CircularProgress size={14} color="inherit" /> : <PlayArrowRounded />}
              disabled={!task.trim() || running || starting}
              onClick={start}
            >
              Run
            </Button>
            {running && (
              <Button color="error" startIcon={<StopRounded />} onClick={() => run && api.stop(run.id).catch(() => {})}>
                Stop
              </Button>
            )}
            {run && (
              <Button component={RouterLink} to={`/history/steps/${run.id}`}>
                See its thinking
              </Button>
            )}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          {run?.waiting && (
            <Alert
              severity="warning"
              action={
                <Button component={RouterLink} to="/waiting" color="inherit" size="small">
                  Answer
                </Button>
              }
            >
              Waiting for you: {run.waiting.question}
            </Alert>
          )}
          {run && (
            <Box
              ref={log}
              dir="auto"
              sx={{
                maxHeight: 360,
                overflow: "auto",
                p: 1.25,
                borderRadius: 1.5,
                bgcolor: "action.hover",
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: 12,
                whiteSpace: "pre-wrap",
              }}
            >
              {run.lines.length ? run.lines.join("\n") : "Starting…"}
              {running && <CircularProgress size={12} sx={{ ml: 1, verticalAlign: "middle" }} />}
            </Box>
          )}
          {run && !running && (
            <Alert severity={run.status === "done" ? "success" : run.status === "stopped" ? "info" : "error"} variant="outlined">
              {run.status === "done" ? "Done." : run.status === "stopped" ? "Stopped." : run.error || "It didn't finish."}
            </Alert>
          )}
        </Stack>
      )}
    </Paper>
  );
}
