import CheckCircleOutlined from "@mui/icons-material/CheckCircleOutlined";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControlLabel,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Step,
  StepButton,
  StepContent,
  Stepper,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import { api, type AppSettings, type SetupState } from "../api";
import { messageOf, useNotify } from "../notify";
import AiCard from "./settings/AiCard";
import { TelegramCard } from "./settings/Channels";

const STEPS = ["Where your keys go", "Your AI", "Telegram (optional)", "Tools, servers and people"];

/** The first-run setup: everything a new Walaa needs, in the app, step by step. */
export default function Setup() {
  const say = useNotify();
  const go = useNavigate();
  const [st, setSt] = useState<AppSettings | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [keys, setKeys] = useState<"env" | "vault">("env");

  const reload = useCallback(async () => {
    try {
      const s = await api.settings();
      setSt(s);
      setError("");
      return s;
    } catch (err) {
      setError(messageOf(err));
      return null;
    }
  }, []);

  useEffect(() => {
    void reload().then((s) => {
      if (s?.setup.done) setKeys(s.setup.keys);
    });
  }, [reload]);

  const run = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job();
      await reload();
      if (ok) say(ok);
    } catch (err) {
      say(messageOf(err), true);
    }
  };

  const saveKeys = () =>
    run(async () => {
      const r = await api.setSetup({ keys });
      if (r.moved) say(`Moved ${r.moved} saved key${r.moved === 1 ? "" : "s"}.`);
      setStep(1);
    });

  const finish = () =>
    run(async () => {
      await api.setSetup({ done: true });
      go("/");
    }, "Walaa is set up ✓");

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!st) return <CircularProgress />;
  const setup: SetupState = st.setup;
  const aiReady = st.ai.providers[st.ai.provider]?.key?.set || st.ai.provider === "local";

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 820 }}>
      <Box>
        <Typography variant="h5">Set up Walaa</Typography>
        <Typography color="text.secondary">
          A few questions, all optional but the AI. You can come back here any time (Settings → Setup).
        </Typography>
      </Box>
      <Stepper orientation="vertical" nonLinear activeStep={step}>
        <Step>
          <StepButton onClick={() => setStep(0)}>{STEPS[0]}</StepButton>
          <StepContent>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <RadioGroup value={keys} onChange={(e) => setKeys(e.target.value as "env" | "vault")}>
                <FormControlLabel
                  value="env"
                  control={<Radio />}
                  label={
                    <Box sx={{ py: 0.5 }}>
                      <Typography>A .env file</Typography>
                      <Typography variant="body2" color="text.secondary">
                        Like n8n and other self-hosted tools: keys are saved as lines in <code>{setup.envFile.path}</code>
                        {setup.docker ? " (inside Walaa's data volume)" : ""}. Plain text: anyone who can read that file can read
                        them.
                      </Typography>
                    </Box>
                  }
                />
                <FormControlLabel
                  value="vault"
                  control={<Radio />}
                  label={
                    <Box sx={{ py: 0.5 }}>
                      <Typography>Walaa's vault</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {setup.encrypted
                          ? "Encrypted, locked to your Windows account: the safer choice on this computer."
                          : "A file only Walaa may read (on Linux and in Docker it isn't encrypted either)."}
                      </Typography>
                    </Box>
                  }
                />
              </RadioGroup>
              {keys === "env" && !setup.envFile.writable && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  Walaa can't write {setup.envFile.path}. Choose the vault, or give Walaa the right to write there.
                </Alert>
              )}
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Keys you saved already move to your choice. Either way the app never shows a key back, only its last 4 characters.
              </Typography>
              <Button variant="contained" sx={{ mt: 1.5 }} onClick={() => void saveKeys()}>
                Save and go on
              </Button>
            </Paper>
          </StepContent>
        </Step>

        <Step completed={aiReady}>
          <StepButton onClick={() => setStep(1)}>{STEPS[1]}</StepButton>
          <StepContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              A key from Claude, ChatGPT or Gemini, or a model on your own computer (Ollama, LM Studio): it never leaves your
              machine.
            </Typography>
            <AiCard ai={st.ai} reload={async () => void (await reload())} />
            <Button variant="contained" sx={{ mt: 1.5 }} onClick={() => setStep(2)}>
              Next
            </Button>
          </StepContent>
        </Step>

        <Step completed={st.telegram.paired}>
          <StepButton onClick={() => setStep(2)}>{STEPS[2]}</StepButton>
          <StepContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Talk to Walaa from your phone, and answer its questions there. Skip it if you don't use Telegram.
            </Typography>
            <TelegramCard tg={st.telegram} run={run} />
            <Button variant="contained" sx={{ mt: 1.5 }} onClick={() => setStep(3)}>
              Next
            </Button>
          </StepContent>
        </Step>

        <Step>
          <StepButton onClick={() => setStep(3)}>{STEPS[3]}</StepButton>
          <StepContent>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={1.25}>
                <Typography variant="body2">
                  <b>Tool store:</b> install ready tools (weather, maps, your shop, your media server, posting to your channels…)
                  and paste their keys. <RouterLink to="/tools/gallery">Open the store</RouterLink>
                </Typography>
                <Typography variant="body2">
                  <b>Your servers (SSH):</b> off until you turn it on; every command asks you, with your password.{" "}
                  <RouterLink to="/servers">Servers</RouterLink>
                </Typography>
                <Typography variant="body2">
                  <b>People:</b> invite others as members or viewers. <RouterLink to="/people">People & access</RouterLink>
                </Typography>
                <Typography variant="body2">
                  <b>Chrome extension:</b> teaches Walaa a task by showing it once. See “Teach a task”.
                </Typography>
              </Stack>
            </Paper>
            <Button
              variant="contained"
              startIcon={<CheckCircleOutlined />}
              sx={{ mt: 1.5 }}
              onClick={() => void finish()}
              disabled={!aiReady}
            >
              Finish
            </Button>
            {!aiReady && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                Choose an AI first (step 2).
              </Typography>
            )}
          </StepContent>
        </Step>
      </Stepper>
    </Stack>
  );
}
