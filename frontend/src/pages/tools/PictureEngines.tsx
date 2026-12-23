import { Alert, Box, Button, Chip, LinearProgress, MenuItem, Paper, Radio, Stack, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type PictureEngines } from "../../api";
import { messageOf, useNotify } from "../../notify";

/** Choose what sees your pictures: your Ollama model, or a model you install here (ONNX, Ultralytics). */
export default function PictureEnginesPanel({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [state, setState] = useState<PictureEngines | null>(null);
  const load = useCallback(() => {
    api
      .pictureEngines()
      .then(setState)
      .catch(() => setState(null));
  }, []);
  useEffect(load, [load]);
  const installing = state?.engines.some((e) => e.job?.state === "installing");
  // While something installs, show each step as it goes.
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [installing, load]);
  useEffect(() => {
    if (state && !installing) onChanged();
    // only when an install finishes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installing]);
  if (!state) return null;

  async function run(job: () => Promise<PictureEngines>) {
    try {
      setState(await job());
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        What sees your pictures
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Free and on this PC: no API key, and pictures never leave it (a web search sends only words). Walaa reads pictures only in
        the folders you allowed under Files. Nothing is installed until you press Install.
      </Typography>
      <Stack spacing={1}>
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" sx={{ alignItems: "center" }}>
            <Radio
              size="small"
              checked={state.engine === "auto"}
              onChange={() => run(() => api.choosePictureEngine("auto", state.model))}
            />
            <Box>
              <Typography sx={{ fontWeight: 600 }}>Pick for me</Typography>
              <Typography variant="body2" color="text.secondary">
                Each step uses the first ready engine that can do it. A step can also say engine = "onnx".
              </Typography>
            </Box>
          </Stack>
        </Paper>
        {state.engines.map((e) => (
          <Paper key={e.name} variant="outlined" sx={{ p: 1.5 }}>
            <Stack direction="row" sx={{ alignItems: "flex-start" }}>
              <Radio
                size="small"
                checked={state.engine === e.name}
                disabled={!e.ready}
                onChange={() => run(() => api.choosePictureEngine(e.name, state.model))}
              />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}>
                  <Typography sx={{ fontWeight: 600 }}>{e.title}</Typography>
                  <Chip size="small" color={e.ready ? "success" : "default"} label={e.ready ? "ready" : "not ready"} />
                  {e.can.map((c) => (
                    <Chip key={c} size="small" variant="outlined" label={c} className="mono" />
                  ))}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {e.about}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {e.size}
                  {e.license && ` · license: ${e.license}`}
                </Typography>
                {e.name === "ollama" && state.visionModels.length > 0 && (
                  <TextField
                    select
                    size="small"
                    label="Model that sees pictures"
                    value={state.model}
                    sx={{ mt: 1, minWidth: 240, display: "flex", maxWidth: 320 }}
                    onChange={(ev) => run(() => api.choosePictureEngine(state.engine, ev.target.value))}
                  >
                    {state.visionModels.map((m) => (
                      <MenuItem key={m} value={m}>
                        {m}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                {!e.ready && e.needs === "vcredist" ? (
                  <Alert
                    severity="warning"
                    sx={{ mt: 1 }}
                    action={
                      <Stack spacing={0.5}>
                        <Button
                          size="small"
                          color="inherit"
                          variant="outlined"
                          href="https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Get it from Microsoft
                        </Button>
                        <Button size="small" color="inherit" onClick={load}>
                          Check again
                        </Button>
                      </Stack>
                    }
                  >
                    It is installed, but Windows is missing Microsoft&apos;s C++ runtime that it needs. On Microsoft&apos;s page,
                    download <b>Visual C++ Redistributable, X64</b> (vc_redist.x64.exe), run it, then press Check again (or
                    restart Walaa).
                  </Alert>
                ) : (
                  !e.ready &&
                  e.why &&
                  e.job?.state !== "installing" &&
                  e.job?.state !== "failed" && (
                    <Typography variant="body2" sx={{ mt: 0.5 }}>
                      {e.why}
                    </Typography>
                  )
                )}
                {e.job?.state === "installing" && (
                  <Box sx={{ mt: 1 }}>
                    <LinearProgress />
                    <Typography variant="caption">{e.job.step}…</Typography>
                  </Box>
                )}
                {e.job?.state === "failed" && (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {e.job.error}
                    {e.job.log && (
                      <Box
                        component="pre"
                        sx={{ m: 0, mt: 1, maxHeight: 160, overflow: "auto", fontSize: 11, whiteSpace: "pre-wrap" }}
                      >
                        {e.job.log}
                      </Box>
                    )}
                  </Alert>
                )}
              </Box>
              {e.installable && !e.ready && e.needs !== "vcredist" && e.job?.state !== "installing" && (
                <Button size="small" variant="outlined" onClick={() => run(() => api.installPictureEngine(e.name))}>
                  {e.job?.state === "failed" ? "Try again" : "Install"}
                </Button>
              )}
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Box>
  );
}
