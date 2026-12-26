// Settings: trash, appearance, what leaves this computer, and where tools and sign-in went.
import LanguageSwitch from "../../components/LanguageSwitch";
import {
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useColorScheme,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type TrashItem } from "../../api";
import { useConfirm } from "../../components/Confirm";
import { messageOf, useNotify } from "../../notify";
import { plural, when } from "../../words";
import { t } from "../../i18n";

const TRASH_KIND: Record<string, string> = {
  skill: "Skill",
  bloc: "Bloc",
  search: "Search",
  searches: "Searches",
  page: "Page",
  recording: "Recording",
  agent: "Agent",
  connector: "Connector",
  list: "List",
  note: "Note",
  sheet: "Sheet",
};

/** Tools and signing in to sites have pages of their own now. */
export function MovedCard() {
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" gutterBottom>
        {t("Tools and sites")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          "Tool keys, the gallery and your own connectors are in Tools. Your sites, the Chrome extension and signing in to a site are in Tools & store → Sites & extension.",
        )}
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" component={RouterLink} to="/tools">
          {t("Open Tools")}
        </Button>
        <Button component={RouterLink} to="/tools/sites">
          {t("Sites & extension")}
        </Button>
      </Stack>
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
        <Typography variant="h6">{t("Trash")}</Typography>
        {items.length > 0 && (
          <Button
            size="small"
            color="error"
            onClick={() =>
              ask({
                title: t("Delete {plural} for good?", { plural: plural(items.length, "item") }),
                text: t("They can't be brought back after this."),
                label: t("Delete for good"),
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
            {t("Empty trash")}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t("What you delete waits here for {n} days, then goes for good.", { n: data?.days ?? 7 })}
      </Typography>
      {data && items.length === 0 && <Typography color="text.secondary">{t("Nothing deleted lately.")}</Typography>}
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
                say(`${TRASH_KIND[i.kind] || t("Item")} “${i.label}” is back.`);
                void load();
              } catch (err) {
                say(messageOf(err), true);
              }
            }}
          >
            {t("Restore")}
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
        <Typography variant="h6">{t("Appearance")}</Typography>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={mode ?? "system"}
          onChange={(_, v) => v && setMode(v)}
          aria-label={t("Appearance")}
        >
          <ToggleButton value="system">{t("Auto")}</ToggleButton>
          <ToggleButton value="light">{t("Light")}</ToggleButton>
          <ToggleButton value="dark">{t("Dark")}</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t("Auto follows Windows' light or dark setting. The button at the top right switches too.")}
      </Typography>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1, mt: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {t("Language")}
        </Typography>
        <LanguageSwitch />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t("For the app, Walaa's messages and your Telegram bot. Arabic reads from right to left.")}
      </Typography>
      <Country />
    </Paper>
  );
}

/** Your country, for searches that take one (Maps: "pharmacy near Rabat" is then Rabat, Morocco). */
function Country() {
  const say = useNotify();
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    api
      .health()
      .then((h) => setValue(h.country ?? ""))
      .catch(() => setValue(""));
  }, []);
  async function save(next: string) {
    const code = next.trim().toLowerCase();
    if (code && !/^[a-z]{2}$/.test(code)) return say(t("Two letters, like ma for Morocco or fr for France"), true);
    try {
      await api.setCountry(code);
      say(code ? t("Saved: searches look in {code} first", { code: code.toUpperCase() }) : t("Saved: searches look worldwide"));
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  if (value === null) return null;
  return (
    <>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1, mt: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {t("Your country")}
        </Typography>
        <TextField
          size="small"
          value={value}
          placeholder="ma"
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => save(value)}
          slotProps={{ htmlInput: { maxLength: 2, "aria-label": t("Your country") } }}
          sx={{ width: 90 }}
        />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t(
          "Two letters, like ma for Morocco. Maps searches look there when you don't name a country; leave it empty for the whole world.",
        )}
      </Typography>
    </>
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
        {t("What leaves this computer")}
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {items.map(([b, rest]) => (
          <Typography component="li" variant="body2" key={b} sx={{ mb: 1 }}>
            <b>{t(b)}</b>
            {t(rest)}
          </Typography>
        ))}
      </Box>
      <Typography variant="body2" color="text.secondary">
        {t("Passwords, card numbers and codes are never recorded, so they can't be sent anywhere.")}
      </Typography>
    </Paper>
  );
}
