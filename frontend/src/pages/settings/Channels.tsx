// Settings: Telegram and Claude Desktop.
import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Link,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ReactNode } from "react";
import { api, type DesktopStatus, type TelegramStatus } from "../../api";
import { useConfirm } from "../../components/Confirm";
import { messageOf, useNotify } from "../../notify";
import { hhmm } from "../../words";
import { Code, KeyForm } from "./AiCard";
import { t } from "../../i18n";

type Run = (job: () => Promise<unknown>, ok?: string) => Promise<void>;

function Card({ title, chip, children }: { title: string; chip?: ReactNode; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6">{title}</Typography>
        {chip}
      </Stack>
      <Stack spacing={1.5}>{children}</Stack>
    </Paper>
  );
}

/** Why messages may not arrive: another service holds the bot through a webhook, or another program polls it. */
function Problem({ tg, run }: { tg: TelegramStatus; run: Run }) {
  const [ask, dialog] = useConfirm();
  if (tg.webhook || tg.problem === "webhook")
    return (
      <Alert severity="warning">
        <b>{t("Your messages don't reach Walaa.")}</b> {t("This bot is linked to another service")}
        {tg.webhook ? <> ({<Code>{tg.webhook}</Code>})</> : null}{" "}
        {t(
          "through a webhook. While that link is on, Telegram sends the bot's messages there, so Walaa never sees your pairing code or commands.",
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button
            size="small"
            variant="contained"
            onClick={() =>
              ask({
                title: t("Use this bot only for Walaa?"),
                text: `The bot is now linked to ${tg.webhook || t("another service")}. Walaa will unlink it, and that service will stop getting this bot's messages. If you still need it there, make a new bot for Walaa with @BotFather instead.`,
                label: t("Unlink and use for Walaa"),
                onYes: () => run(() => api.takeOverBot(), t("Done. Send the code to your bot again.")),
              })
            }
          >
            {t("Use this bot only for Walaa")}
          </Button>
          <Button size="small" href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">
            {t("Make a new bot instead ↗")}
          </Button>
        </Stack>
        {dialog}
      </Alert>
    );
  if (tg.problem === "other-copy")
    return (
      <Alert severity="warning">
        <b>{t("Another program is reading this bot.")}</b>{" "}
        {t("Maybe a second Walaa is running, on this or another computer. Close it, or give Walaa its own bot.")}
      </Alert>
    );
  if (tg.connected && !tg.running)
    return <Alert severity="warning">{t("The bot isn't listening right now. Restart the Walaa server.")}</Alert>;
  return null;
}

export function TelegramCard({ tg, run }: { tg: TelegramStatus; run: Run }) {
  const [ask, dialog] = useConfirm();
  const chip = tg.paired ? (
    <Chip size="small" color="success" label={t("Paired with {chatName}", { chatName: tg.chatName })} />
  ) : tg.connected ? (
    <Chip size="small" color="warning" label={t("Waiting for your phone")} />
  ) : null;
  const disconnect = () =>
    ask({
      title: t("Disconnect the Telegram bot?"),
      text: tg.fromEnv
        ? t(
            "Walaa forgets your phone. The token is in the .env file (TELEGRAM_BOT_TOKEN): take it out there and restart Walaa to stop the bot.",
          )
        : t("Walaa forgets the token and your phone. The bot stays in your Telegram; delete it with @BotFather if you like."),
      label: t("Disconnect"),
      onYes: () => run(() => api.disconnectTelegram(), t("Telegram disconnected.")),
    });

  if (!tg.connected)
    return (
      <Card title={t("Telegram")}>
        <Typography variant="body2" color="text.secondary">
          {t("Run skills, approve steps and find things from your phone, with your own private bot.")}
        </Typography>
        <Box component="ol" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
          <li>
            {t("In Telegram, open")}{" "}
            <Link href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">
              {t("@BotFather")}
            </Link>
            {t(", send")} <Code>/newbot</Code> {t("and choose a name.")}
          </li>
          <li>{t("Copy the token it gives you.")}</li>
          <li>{t("Paste it here. It's encrypted like your AI keys.")}</li>
        </Box>
        <KeyForm
          placeholder={t("123456789:AAH…")}
          label={t("Bot token")}
          button={t("Connect bot")}
          onSave={(v) => run(() => api.connectTelegram(v))}
        />
        <Typography variant="body2" color="text.secondary">
          {t(
            "Messages with your bot pass through Telegram's servers: step descriptions and the values a step will use. Never passwords or codes.",
          )}
        </Typography>
      </Card>
    );

  if (!tg.paired)
    return (
      <Card title={t("Telegram")} chip={chip}>
        <Problem tg={tg} run={run} />
        <Typography>
          {t("Bot @{botName} is connected. Now pair your phone (only that Telegram account will be able to use it):", {
            botName: tg.botName,
          })}
        </Typography>
        {tg.pairCode ? (
          <>
            <Box>
              <Button
                variant="contained"
                href={tg.pairLink || `https://t.me/${tg.botName}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("Open in Telegram ↗")}
              </Button>
            </Box>
            <Typography variant="body2">
              {t("Or send this code to @")}
              {tg.botName}:{" "}
              <Box component="span" sx={{ fontFamily: "monospace", fontSize: 20, fontWeight: 700, letterSpacing: 2 }}>
                {tg.pairCode}
              </Box>
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t("The code works until {hhmm}, for 5 tries.", { hhmm: hhmm(tg.pairExpires) })}
            </Typography>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {t("The pairing code expired.")}
          </Typography>
        )}
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => run(() => api.newPairCode())}>
            {t("New code")}
          </Button>
          <Button color="error" onClick={disconnect}>
            {t("Disconnect bot")}
          </Button>
        </Stack>
        {dialog}
      </Card>
    );

  return (
    <Card title={t("Telegram")} chip={chip}>
      <Problem tg={tg} run={run} />
      <Typography>{t("Talk to @{botName} in Telegram. Try:", { botName: tg.botName })}</Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
        <li>
          <Code>/skills</Code> {t("– your skills, with Run buttons")}
        </li>
        <li>
          <Code>/find used iPhone 13 under 4000 MAD Casablanca</Code>
        </li>
        <li>
          <Code>/schedule find-anime weekdays 09:00</Code>
        </li>
        <li>
          <Code>/teach every Monday I email unpaid invoices</Code>
        </li>
        <li>
          <Code>/blocs</Code> {t("– your blocs, with Run buttons;")} <Code>/bloc price-watch item=PS5</Code>
        </li>
        <li>{t("When a step needs your OK, you get Approve / Skip / Stop buttons.")}</li>
      </Box>
      <Typography variant="body2" color="text.secondary">
        {t(
          "Runs started from Telegram happen in the background on this computer, and Telegram tells you how they went. The Walaa server has to be running.",
        )}
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button
          variant="outlined"
          onClick={() =>
            ask({
              title: t("Pair another phone?"),
              text: t("The current phone stops working with the bot until it pairs again."),
              label: t("Make a new code"),
              danger: false,
              onYes: () => run(() => api.newPairCode()),
            })
          }
        >
          {t("Pair another phone")}
        </Button>
        <Button color="error" onClick={disconnect}>
          {t("Disconnect bot")}
        </Button>
      </Stack>
      {dialog}
    </Card>
  );
}

export function DesktopCard({ cd, run }: { cd: DesktopStatus; run: Run }) {
  const say = useNotify();
  return (
    <Card title={t("Claude Desktop")} chip={cd.connected ? <Chip size="small" color="success" label={t("Connected")} /> : null}>
      <Typography variant="body2" color="text.secondary">
        {t(
          "Chat with Claude Desktop to manage Walaa on your Claude plan, no API key: “run find-anime with naruto”, “what's waiting for me?”, “find a used PS5 in Rabat and save it to Walaa”. Claude can run and schedule skills, but it can never approve a step: only you can, here or in Telegram.",
        )}
      </Typography>
      {!cd.installed && (
        <Typography variant="body2">
          {t("Claude Desktop doesn't seem to be installed.")}{" "}
          <Link href="https://claude.ai/download" target="_blank" rel="noopener noreferrer">
            {t("Download it ↗")}
          </Link>
          {t(", open it once, then come back.")}
        </Typography>
      )}
      <Box>
        <Button
          variant={cd.connected ? "text" : "contained"}
          color={cd.connected ? "error" : "primary"}
          onClick={() =>
            run(
              () => (cd.connected ? api.removeFromDesktop() : api.addToDesktop()),
              cd.connected ? t("Removed. Restart Claude Desktop.") : t("Added. Now quit and reopen Claude Desktop."),
            ).catch((err) => say(messageOf(err), true))
          }
        >
          {cd.connected ? t("Remove from Claude Desktop") : t("Add Walaa to Claude Desktop")}
        </Button>
      </Box>
      {cd.connected && (
        <Box component="ol" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
          <li>{t("Quit Claude Desktop completely (right-click its tray icon → Quit), then open it again.")}</li>
          <li>{t("Keep the Walaa server running (python -m walaa server).")}</li>
          <li>{t("In a chat, Walaa's tools appear under the tools (connectors) menu. Claude asks you before using them.")}</li>
        </Box>
      )}
      <Accordion variant="outlined" disableGutters>
        <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
          <Typography variant="body2">{t("Show the settings it adds")}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Box component="pre" sx={{ m: 0, fontSize: 12, overflow: "auto" }}>
            {JSON.stringify(cd.snippet, null, 2)}
          </Box>
        </AccordionDetails>
      </Accordion>
    </Card>
  );
}
