import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { Link } from "react-router";
import { EXAMPLES } from "../../editor/examples";
import { t } from "../../i18n";

/** Bigger jobs, ready to open in the editor: several tools, AI agents working together, and you in the loop. */
const READY = [
  "Daily orders summary",
  "Competitor price watch",
  "Restock from stock",
  "Weekly offers",
  "Product research desk",
  "COD order confirmation",
  "Reply desk",
  "Desktop organizer",
  "Word, check, email",
  "Photos on this PC",
  "Picture search",
  "Excel to Google Sheet",
];

/** What a bloc uses, read from its text: shown as chips so you know what to set up first. */
function needs(text: string): string[] {
  const out: string[] = [];
  const has = (re: RegExp) => re.test(text);
  if (has(/^\s*agent /m)) out.push(`${(text.match(/^\s*agent /gm) ?? []).length} agents`);
  if (has(/^\s*(review|ask me) /m) || has(/gmail\.send|channel\.post|files\.move|files\.download|run skill/))
    out.push(t("asks you"));
  if (has(/gsheets\./)) out.push(t("Google Sheets"));
  if (has(/gmail\./)) out.push(t("Gmail"));
  if (has(/files\.|docs\./)) out.push(t("your folders"));
  if (has(/docs\.(word|excel)/)) out.push(t("Word / Excel"));
  if (has(/images\./)) out.push(t("image search"));
  if (has(/^\s*find /m)) out.push(t("web search"));
  if (has(/web\.read/)) out.push(t("reads web pages"));
  if (has(/channel\.post/)) out.push(t("Telegram channel"));
  if (has(/^\s*ask ai /m)) out.push(t("the AI writes"));
  if (has(/run skill/)) out.push(t("a skill you teach"));
  if (has(/^\s*when /m)) out.push(t("runs on its own"));
  return out;
}

export default function ReadyTasks() {
  const tasks = READY.map((label) => EXAMPLES.find(([l]) => l === label)).filter((x) => !!x);
  return (
    <Box>
      <Typography variant="h6" sx={{ mb: 0.5 }}>
        {t("Ready-made tasks")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          "Bigger jobs to start from: open one, change its inputs, Run. Anything that sends, moves, downloads or submits asks you first.",
        )}
      </Typography>
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" },
        }}
      >
        {tasks.map(([label, about, text]) => (
          <Paper key={label} variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column", gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {t(label)}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              {t(about)}
            </Typography>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5 }}>
              {needs(text).map((n) => (
                <Chip key={n} size="small" variant="outlined" color={n === t("asks you") ? "warning" : "default"} label={n} />
              ))}
            </Stack>
            <Box>
              <Button size="small" component={Link} to="/editor" state={{ draft: text }}>
                {t("Open in the editor →")}
              </Button>
            </Box>
          </Paper>
        ))}
      </Box>
    </Box>
  );
}
