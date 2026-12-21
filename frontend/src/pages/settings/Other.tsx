// Settings: tools, signing in to a site, trash, appearance, and what leaves this computer.
import {
  Box,
  Button,
  Chip,
  Link,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useColorScheme,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type Tool, type TrashItem } from "../../api";
import { useConfirm } from "../../components/Confirm";
import { messageOf, useNotify } from "../../notify";
import { plural, when } from "../../words";
import { KeyForm } from "./AiCard";

const TRASH_KIND: Record<string, string> = {
  skill: "Skill",
  bloc: "Bloc",
  search: "Search",
  searches: "Searches",
  page: "Page",
  recording: "Recording",
  agent: "Agent",
};

export function ToolsCard() {
  const say = useNotify();
  const [tools, setTools] = useState<Tool[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api
        .tools()
        .then((r) => setTools(r.tools))
        .catch((err) => setError(messageOf(err))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job();
      if (ok) say(ok);
      void load();
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" gutterBottom>
        Tools
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        What blocs, the agent and Telegram can use. In a bloc: use tool &lt;tool&gt;.&lt;action&gt; with name = value -&gt;
        result.
      </Typography>
      {error && <Typography color="error">{error}</Typography>}
      {!tools && !error && <Typography color="text.secondary">Loading…</Typography>}
      <Stack spacing={2}>
        {(tools ?? []).map((t) => (
          <Box key={t.name} sx={{ pb: 1.5, borderBottom: 1, borderColor: "divider" }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Typography sx={{ fontWeight: 600 }}>{t.title}</Typography>
              <Chip size="small" color={t.ready ? "success" : "warning"} label={t.ready ? "Ready" : "Not ready"} />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {t.about}
            </Typography>
            {!t.ready && <Typography variant="body2">→ {t.why}</Typography>}
            {t.key &&
              (t.key.set ? (
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", my: 0.5 }}>
                  <Chip size="small" color="success" label={`${t.key.label}: saved ${t.key.hint ? `(…${t.key.hint})` : ""}`} />
                  <Button size="small" color="error" onClick={() => run(() => api.removeToolKey(t.name))}>
                    Remove
                  </Button>
                </Stack>
              ) : (
                <Box sx={{ my: 1 }}>
                  <KeyForm
                    placeholder={t.key.label}
                    label={t.key.label}
                    button="Save key"
                    onSave={(v) => run(() => api.saveToolKey(t.name, v.trim()), "Saved.")}
                  />
                  {t.key.help && (
                    <Link href={t.key.help} target="_blank" rel="noopener" variant="body2">
                      Get a free key
                    </Link>
                  )}
                </Box>
              ))}
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
              {t.actions.map((a) => (
                <Typography component="li" variant="body2" key={a.name} sx={{ mb: 0.5 }}>
                  <Box component="code" sx={{ fontFamily: "monospace" }}>
                    {t.name}.{a.name}
                  </Box>{" "}
                  {a.about} {a.risky && <Chip size="small" color="warning" variant="outlined" label="asks you first" />}
                  <Box sx={{ fontFamily: "monospace", color: "text.secondary", fontSize: 12 }}>{a.example}</Box>
                </Typography>
              ))}
            </Box>
          </Box>
        ))}
      </Stack>
    </Paper>
  );
}

/** Sign in to a site once, yourself, in Walaa's own browser: skills then run signed in. */
export function SignInCard() {
  const say = useNotify();
  const [url, setUrl] = useState("");
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" gutterBottom>
        Sign in to a site
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Skills run in Walaa's own browser. Sign in there once and they stay signed in. You type your password yourself: Walaa
        never sees it or keeps it. Close the window when you're done.
      </Typography>
      <Box
        component="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!url.trim()) return;
          try {
            await api.signIn(url.trim());
            say("Walaa's browser is opening: sign in, then close its window.");
          } catch (err) {
            say(messageOf(err), true);
          }
        }}
        sx={{ display: "flex", gap: 1 }}
      >
        <TextField
          fullWidth
          size="small"
          type="url"
          placeholder="https://mail.google.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          slotProps={{ htmlInput: { "aria-label": "Site to sign in to" } }}
        />
        <Button type="submit" variant="contained" sx={{ flexShrink: 0 }}>
          Open Walaa's browser
        </Button>
      </Box>
    </Paper>
  );
}

/** Deleted skills, blocs, searches, pages, agents and recordings wait here for a week. */
export function TrashCard() {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [data, setData] = useState<{ items: TrashItem[]; days: number } | null>(null);
  const load = useCallback(
    () =>
      api
        .trash()
        .then(setData)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const items = data?.items ?? [];
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
        <Typography variant="h6">Trash</Typography>
        {items.length > 0 && (
          <Button
            size="small"
            color="error"
            onClick={() =>
              ask({
                title: `Delete ${plural(items.length, "item")} for good?`,
                text: "They can't be brought back after this.",
                label: "Delete for good",
                onYes: async () => {
                  try {
                    await api.emptyTrash();
                    void load();
                  } catch (err) {
                    say(messageOf(err), true);
                  }
                },
              })
            }
          >
            Empty trash
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        What you delete waits here for {data?.days ?? 7} days, then goes for good.
      </Typography>
      {data && items.length === 0 && <Typography color="text.secondary">Nothing deleted lately.</Typography>}
      {items.slice(0, 30).map((i) => (
        <Stack
          key={i.id}
          direction="row"
          spacing={1.5}
          sx={{ py: 1, borderBottom: 1, borderColor: "divider", alignItems: "center" }}
        >
          <Chip size="small" variant="outlined" label={TRASH_KIND[i.kind] || i.kind} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" noWrap dir="auto">
              {i.label}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {when(i.at)}
            </Typography>
          </Box>
          <Button
            size="small"
            onClick={async () => {
              try {
                await api.restore(i.id);
                say(`${TRASH_KIND[i.kind] || "Item"} “${i.label}” is back.`);
                void load();
              } catch (err) {
                say(messageOf(err), true);
              }
            }}
          >
            Restore
          </Button>
        </Stack>
      ))}
      {dialog}
    </Paper>
  );
}

/** Light / dark: kept in this browser only. */
export function AppearanceCard() {
  const { mode, setMode } = useColorScheme();
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <Typography variant="h6">Appearance</Typography>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={mode ?? "system"}
          onChange={(_, v) => v && setMode(v)}
          aria-label="Appearance"
        >
          <ToggleButton value="system">Auto</ToggleButton>
          <ToggleButton value="light">Light</ToggleButton>
          <ToggleButton value="dark">Dark</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        Auto follows Windows' light or dark setting. The button at the top right switches too.
      </Typography>
    </Paper>
  );
}

export function PrivacyCard() {
  const items: [string, string][] = [
    ["Nothing", ", unless you connect something on this page. Recordings, skills, runs and keys stay here."],
    [
      "To the AI you choose: ",
      "the cleaned steps of a skill when you make or edit it (no passwords, no web addresses' query parts), a task you describe, and what you type in Find for me.",
    ],
    [
      "From your blocs: ",
      "the text of their “ask ai”, “find”, “agent” and “make” lines goes to the AI you chose. With a local model on this computer, nothing leaves.",
    ],
    ["To Telegram: ", "the messages with your bot, including step descriptions and the values a step will use."],
    ["To Claude Desktop: ", "what you ask there, and what Walaa's tools answer."],
  ];
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" gutterBottom>
        What leaves this computer
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {items.map(([b, rest]) => (
          <Typography component="li" variant="body2" key={b} sx={{ mb: 1 }}>
            <b>{b}</b>
            {rest}
          </Typography>
        ))}
      </Box>
      <Typography variant="body2" color="text.secondary">
        Passwords, card numbers and codes are never recorded, so they can't be sent anywhere.
      </Typography>
    </Paper>
  );
}
