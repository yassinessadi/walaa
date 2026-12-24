import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  Link,
  Paper,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { api, type AiSettings } from "../../api";
import { useConfirm } from "../../components/Confirm";
import { messageOf, useNotify } from "../../notify";
import { t } from "../../i18n";

const mono = { fontFamily: "monospace" };

function Code({ children }: { children: string }) {
  return (
    <Box component="code" sx={{ ...mono, px: 0.5, borderRadius: 0.5, bgcolor: "action.hover", fontSize: 13 }}>
      {children}
    </Box>
  );
}

/** A secret field: what you paste is sent once, encrypted, and never shown again. */
function KeyForm({
  placeholder,
  label,
  button,
  onSave,
}: {
  placeholder: string;
  label: string;
  button: string;
  onSave: (v: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Box
      component="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim()) return;
        setBusy(true);
        try {
          await onSave(value);
          setValue("");
        } finally {
          setBusy(false);
        }
      }}
      sx={{ display: "flex", gap: 1 }}
    >
      <TextField
        fullWidth
        size="small"
        type="password"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        slotProps={{ htmlInput: { spellCheck: false, "aria-label": label } }}
      />
      <Button type="submit" variant="contained" disabled={busy} sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
        {button}
      </Button>
    </Box>
  );
}

/** Settings → AI: Claude, ChatGPT, Gemini (with a key) or a model on this computer. */
export default function AiCard({ ai, reload }: { ai: AiSettings; reload: () => Promise<void> }) {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [viewing, setViewing] = useState(ai.provider);
  const info = ai.providers[viewing];
  const active = ai.provider === viewing;
  const [model, setModel] = useState(info.model);
  const [testing, setTesting] = useState(false);
  useEffect(() => setModel(ai.providers[viewing].model), [viewing, ai]);

  const run = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job();
      await reload();
      if (ok) say(ok);
    } catch (err) {
      say(messageOf(err), true);
    }
  };

  async function test() {
    setTesting(true);
    try {
      const r = await api.testAi();
      say(
        r.asked
          ? t("It works ✓ You asked for {asked}; {model} answered (the AI company chose it).", { asked: r.asked, model: r.model })
          : t("It works ✓ ({model})", { model: r.model }),
      );
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setTesting(false);
    }
  }

  const tabs = (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={viewing}
      onChange={(_, v) => v && setViewing(v)}
      aria-label={t("AI provider")}
      sx={{ flexWrap: "wrap" }}
    >
      {Object.entries(ai.providers).map(([key, v]) => (
        <ToggleButton key={key} value={key}>
          {v.label}
          {ai.provider === key ? " ●" : ""}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );

  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
        <Typography variant="h6">{t("AI")}</Typography>
        {active && (
          <Chip
            size="small"
            color="secondary"
            label={viewing === "local" ? t("Walaa uses your local model") : t("Walaa uses {label}", { label: info.label })}
          />
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "Used to name things in new skills, understand tasks you describe, edit skills in words, Find for me and lang-bloc. Only the parts listed under “What leaves this computer” are sent.",
        )}
      </Typography>
      {tabs}
      {viewing === "local" ? (
        <Local ai={ai} active={active} model={model} setModel={setModel} run={run} test={test} testing={testing} />
      ) : (
        <Stack spacing={1.75} sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography sx={{ fontWeight: 600 }}>
              {info.label} by {info.maker}
            </Typography>
            {info.key.set ? (
              <Chip
                size="small"
                color="success"
                label={
                  info.key.source === ".env" ? t("Key from .env") : t("Key saved · ends in …{v}", { v: info.key.hint || "••••" })
                }
              />
            ) : (
              <Chip size="small" label={t("No key yet")} />
            )}
          </Stack>
          <KeyForm
            placeholder={t("Paste your {label} API key", { label: info.label })}
            label={t("{label} API key", { label: info.label })}
            button={info.key.set ? t("Replace key") : t("Save key")}
            onSave={(v) =>
              run(
                async () => {
                  await api.saveKey(viewing, v);
                  if (!active) await api.setAi({ provider: viewing });
                },
                t("{label} key saved and encrypted.", { label: info.label }),
              )
            }
          />
          <Stack direction="row" spacing={2}>
            <Link href={info.keysUrl} target="_blank" rel="noopener noreferrer">
              {t("Get a {label} key ↗", { label: info.label })}
            </Link>
            {info.key.source === "dashboard" && (
              <Link
                component="button"
                color="error"
                onClick={() =>
                  ask({
                    title: t("Remove the {label} key?", { label: info.label }),
                    text: t("Walaa will stop using it. You can paste it again later."),
                    label: t("Remove key"),
                    onYes: () => run(() => api.removeKey(viewing), t("Key removed.")),
                  })
                }
              >
                {t("Remove key")}
              </Link>
            )}
          </Stack>
          <TextField
            size="small"
            label={t("Model")}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 80, style: mono } }}
            helperText={t("Default: {defaultModel}. Change it only if you know the exact model name.", {
              defaultModel: info.defaultModel,
            })}
          />
          <Stack direction="row" spacing={1}>
            <Button
              variant={active ? "outlined" : "contained"}
              onClick={() =>
                run(
                  () => api.setAi({ provider: viewing, model }),
                  active ? t("Model saved.") : t("Walaa now uses {label}.", { label: info.label }),
                )
              }
            >
              {active ? t("Save model") : `Use ${info.label}`}
            </Button>
            <Button variant="outlined" disabled={!(active && info.key.set) || testing} onClick={test}>
              {testing ? t("Testing…") : t("Test connection")}
            </Button>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ display: "flex", gap: 0.5, alignItems: "center" }}>
            <LockOutlined fontSize="inherit" />
            {ai.encrypted
              ? t("Keys are encrypted with your Windows account and are never shown again, not even here.")
              : t("Keys are stored on this computer, readable only by your user account.")}
          </Typography>
          {viewing !== "claude" && (
            <Typography variant="body2" color="text.secondary">
              {t("{label} works for everything, but Walaa was tuned on Claude; check its first results.", { label: info.label })}
            </Typography>
          )}
        </Stack>
      )}
      {dialog}
    </Paper>
  );
}

/** A model running on this computer (Ollama, LM Studio, or any OpenAI-compatible server). No key, no internet. */
function Local(props: {
  ai: AiSettings;
  active: boolean;
  model: string;
  setModel: (m: string) => void;
  run: (job: () => Promise<unknown>, ok?: string) => Promise<void>;
  test: () => void;
  testing: boolean;
}) {
  const { ai, active, model, setModel, run, test, testing } = props;
  const say = useNotify();
  const info = ai.providers.local;
  const [url, setUrl] = useState(ai.localUrl);
  const [models, setModels] = useState<string[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState("");

  async function detect() {
    setLooking(true);
    setProblem("");
    try {
      // The address is saved first, so the server asks the right place.
      await api.setAi({ provider: ai.provider, localUrl: url });
      const r = await api.localModels();
      setModels(r.models);
      if (r.models.length === 1 && !model) setModel(r.models[0]);
    } catch (err) {
      setProblem(messageOf(err));
    } finally {
      setLooking(false);
    }
  }

  return (
    <Stack spacing={1.75} sx={{ mt: 2 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <Typography sx={{ fontWeight: 600 }}>{t("A model on your own computer")}</Typography>
        <Chip
          size="small"
          color="success"
          label={ai.localSearch ? t("Free · only web searches leave this computer") : t("Free · nothing leaves this computer")}
        />
      </Stack>
      <Box component="ol" sx={{ m: 0, pl: 2.5, "& li": { mb: 0.5 }, fontSize: 14 }}>
        <li>
          Install{" "}
          <Link href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">
            {t("Ollama ↗")}
          </Link>{" "}
          (or{" "}
          <Link href="https://lmstudio.ai" target="_blank" rel="noopener noreferrer">
            {t("LM Studio ↗")}
          </Link>{" "}
          {t("and start its server).")}
        </li>
        <li>
          {t("Get a model, in a terminal:")} <Code>ollama pull qwen2.5:3b</Code> {t("(good with Arabic;")}{" "}
          <Code>qwen2.5:1.5b</Code> {t("is faster,")} <Code>qwen2.5:7b</Code> smarter).
        </li>
        <li>{t("Press “Find my models”, pick one, then “Use the local model”.")}</li>
      </Box>
      <TextField
        size="small"
        label={t("Server address")}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 300, spellCheck: false, style: mono } }}
        helperText={t("Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1")}
      />
      {!ai.localIsThisComputer && (
        <Alert severity="warning">
          {t("This address is another computer: what Walaa asks the model goes there over your network.")}
        </Alert>
      )}
      <Box>
        <Button variant="outlined" onClick={detect} disabled={looking}>
          {looking ? t("Looking…") : t("Find my models")}
        </Button>
      </Box>
      {problem && <Alert severity="error">{problem}</Alert>}
      {models && models.length === 0 && (
        <Typography variant="body2">
          {t("The server is running but has no models yet. In a terminal:")} <Code>ollama pull llama3.1:8b</Code>
        </Typography>
      )}
      {models && models.length > 0 && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
          {models.map((m) => (
            <Chip
              key={m}
              label={m}
              color={m === model ? "secondary" : "default"}
              variant={m === model ? "filled" : "outlined"}
              onClick={() => setModel(m)}
            />
          ))}
        </Stack>
      )}
      <Autocomplete
        freeSolo
        options={models ?? []}
        inputValue={model}
        onInputChange={(_, v) => setModel(v)}
        renderInput={(params) => <TextField {...params} size="small" label={t("Model")} placeholder={t("e.g. llama3.1:8b")} />}
      />
      <Stack direction="row" spacing={1}>
        <Button
          variant={active ? "outlined" : "contained"}
          onClick={() => {
            if (!model.trim()) return say(t("Choose a model first: press “Find my models”."), true);
            void run(
              () => api.setAi({ provider: "local", model, localUrl: url }),
              active ? t("Saved.") : t("Walaa now uses your local model."),
            );
          }}
        >
          {active ? t("Save") : t("Use the local model")}
        </Button>
        <Button variant="outlined" disabled={!(active && info.model) || testing} onClick={test}>
          {testing ? t("Testing… (a first answer can take a minute)") : t("Test connection")}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {t(
          "Small models (1–3B) answer in seconds on a laptop but make more mistakes; 7B is better and slower. Check a local model's first results.",
        )}
      </Typography>
      <WebSearch ai={ai} run={run} />
      <Accordion variant="outlined" disableGutters>
        <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
          <Typography variant="body2">{t("My server needs a key")}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Stack spacing={1.5}>
            <Typography variant="body2" color="text.secondary">
              {t("Most don't. If yours does, it's encrypted like the others.")}
            </Typography>
            <KeyForm
              placeholder={t("Only if your server asks for one")}
              label={t("Local server key")}
              button={t("Save key")}
              onSave={(v) => run(() => api.saveKey("local", v), t("Key saved and encrypted."))}
            />
            {info.key.set && (
              <Box>
                <Button size="small" color="error" onClick={() => run(() => api.removeKey("local"), t("Key removed."))}>
                  {t("Remove key")}
                </Button>
              </Box>
            )}
          </Stack>
        </AccordionDetails>
      </Accordion>
    </Stack>
  );
}

/** Off by default. When on, the local model may search the web through an engine that allows it (SearXNG or Brave's API). */
function WebSearch({ ai, run }: { ai: AiSettings; run: (job: () => Promise<unknown>, ok?: string) => Promise<void> }) {
  const st = ai.search;
  const [searx, setSearx] = useState(st.searxngUrl);
  const status = !ai.localSearch ? t("Off") : st.ready ? t("On") : t("Needs setup");
  return (
    <Accordion variant="outlined" disableGutters defaultExpanded={ai.localSearch}>
      <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
        <Typography sx={{ fontWeight: 600, flex: 1 }}>{t("Search the web for Find for me")}</Typography>
        <Chip size="small" color={ai.localSearch && st.ready ? "success" : "default"} label={status} sx={{ mr: 1 }} />
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Switch
              checked={ai.localSearch}
              onChange={(e) =>
                run(
                  () => api.setAi({ provider: ai.provider, localSearch: e.target.checked }),
                  e.target.checked ? t("Web search is on for the local model.") : t("Web search is off."),
                )
              }
              slotProps={{ input: { "aria-label": "Let the local model search the web" } }}
            />
            <Typography variant="body2">{t("Let the local model search the web")}</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {t(
              "Your search words go to the engine you choose, and Walaa opens the top few pages in a fresh hidden browser with no cookies or sign-ins. Nothing else of yours is sent. The model may only use links Walaa found.",
            )}
          </Typography>
          {ai.localSearch && (
            <>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={st.engine}
                onChange={(_, v) => v && run(() => api.setAi({ provider: ai.provider, searchEngine: v }))}
                aria-label={t("Search engine")}
              >
                <ToggleButton value="searxng">{t("SearXNG (yours)")}</ToggleButton>
                <ToggleButton value="brave">{t("Brave Search API")}</ToggleButton>
              </ToggleButtonGroup>
              {!st.engine && <Alert severity="warning">{t("Choose a search engine to finish.")}</Alert>}
              {st.engine === "searxng" && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    {t("A free search engine you run yourself, e.g. with Docker:")}{" "}
                    <Code>docker run -d -p 8888:8080 searxng/searxng</Code>
                    {t(". In its settings.yml add")} <Code>json</Code> under <Code>search → formats</Code>
                    {t(", then restart it.")}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <TextField
                      fullWidth
                      size="small"
                      value={searx}
                      onChange={(e) => setSearx(e.target.value)}
                      slotProps={{
                        htmlInput: { maxLength: 300, spellCheck: false, style: mono, "aria-label": "SearXNG address" },
                      }}
                    />
                    <Button
                      variant="outlined"
                      onClick={() => run(() => api.setAi({ provider: ai.provider, searxngUrl: searx }), t("Address saved."))}
                    >
                      {t("Save address")}
                    </Button>
                  </Stack>
                </>
              )}
              {st.engine === "brave" && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    {t("Brave's official search API, with a free monthly allowance.")}{" "}
                    <Link href="https://brave.com/search/api/" target="_blank" rel="noopener noreferrer">
                      {t("Get a key ↗")}
                    </Link>
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    {st.braveKey.set ? (
                      <Chip
                        size="small"
                        color="success"
                        label={t("Key saved · ends in …{v}", { v: st.braveKey.hint || "••••" })}
                      />
                    ) : (
                      <Chip size="small" label={t("No key yet")} />
                    )}
                    {st.braveKey.set && (
                      <Button size="small" color="error" onClick={() => run(() => api.removeSearchKey(), t("Key removed."))}>
                        {t("Remove key")}
                      </Button>
                    )}
                  </Stack>
                  <KeyForm
                    placeholder={t("Paste your Brave Search API key")}
                    label={t("Brave Search API key")}
                    button={st.braveKey.set ? t("Replace key") : t("Save key")}
                    onSave={(v) => run(() => api.saveSearchKey(v), t("Key saved and encrypted."))}
                  />
                </>
              )}
            </>
          )}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}

export { KeyForm, Code };
