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
        <b>Your messages don't reach Walaa.</b> This bot is linked to another service
        {tg.webhook ? <> ({<Code>{tg.webhook}</Code>})</> : null} through a webhook. While that link is on, Telegram sends the
        bot's messages there, so Walaa never sees your pairing code or commands.
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button
            size="small"
            variant="contained"
            onClick={() =>
              ask({
                title: "Use this bot only for Walaa?",
                text: `The bot is now linked to ${tg.webhook || "another service"}. Walaa will unlink it, and that service will stop getting this bot's messages. If you still need it there, make a new bot for Walaa with @BotFather instead.`,
                label: "Unlink and use for Walaa",
                onYes: () => run(() => api.takeOverBot(), "Done. Send the code to your bot again."),
              })
            }
          >
            Use this bot only for Walaa
          </Button>
          <Button size="small" href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">
            Make a new bot instead ↗
          </Button>
        </Stack>
        {dialog}
      </Alert>
    );
  if (tg.problem === "other-copy")
    return (
      <Alert severity="warning">
        <b>Another program is reading this bot.</b> Maybe a second Walaa is running, on this or another computer. Close it, or
        give Walaa its own bot.
      </Alert>
    );
  if (tg.connected && !tg.running)
    return <Alert severity="warning">The bot isn't listening right now. Restart the Walaa server.</Alert>;
  return null;
}

export function TelegramCard({ tg, run }: { tg: TelegramStatus; run: Run }) {
  const [ask, dialog] = useConfirm();
  const chip = tg.paired ? (
    <Chip size="small" color="success" label={`Paired with ${tg.chatName}`} />
  ) : tg.connected ? (
    <Chip size="small" color="warning" label="Waiting for your phone" />
  ) : null;
  const disconnect = () =>
    ask({
      title: "Disconnect the Telegram bot?",
      text: tg.fromEnv
        ? "Walaa forgets your phone. The token is in the .env file (TELEGRAM_BOT_TOKEN): take it out there and restart Walaa to stop the bot."
        : "Walaa forgets the token and your phone. The bot stays in your Telegram; delete it with @BotFather if you like.",
      label: "Disconnect",
      onYes: () => run(() => api.disconnectTelegram(), "Telegram disconnected."),
    });

  if (!tg.connected)
    return (
      <Card title="Telegram">
        <Typography variant="body2" color="text.secondary">
          Run skills, approve steps and find things from your phone, with your own private bot.
        </Typography>
        <Box component="ol" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
          <li>
            In Telegram, open{" "}
            <Link href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">
              @BotFather
            </Link>
            , send <Code>/newbot</Code> and choose a name.
          </li>
          <li>Copy the token it gives you.</li>
          <li>Paste it here. It's encrypted like your AI keys.</li>
        </Box>
        <KeyForm
          placeholder="123456789:AAH…"
          label="Bot token"
          button="Connect bot"
          onSave={(v) => run(() => api.connectTelegram(v))}
        />
        <Typography variant="body2" color="text.secondary">
          Messages with your bot pass through Telegram's servers: step descriptions and the values a step will use. Never
          passwords or codes.
        </Typography>
      </Card>
    );

  if (!tg.paired)
    return (
      <Card title="Telegram" chip={chip}>
        <Problem tg={tg} run={run} />
        <Typography>
          Bot @{tg.botName} is connected. Now pair your phone (only that Telegram account will be able to use it):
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
                Open in Telegram ↗
              </Button>
            </Box>
            <Typography variant="body2">
              Or send this code to @{tg.botName}:{" "}
              <Box component="span" sx={{ fontFamily: "monospace", fontSize: 20, fontWeight: 700, letterSpacing: 2 }}>
                {tg.pairCode}
              </Box>
            </Typography>
            <Typography variant="body2" color="text.secondary">
              The code works until {hhmm(tg.pairExpires)}, for 5 tries.
            </Typography>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            The pairing code expired.
          </Typography>
        )}
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => run(() => api.newPairCode())}>
            New code
          </Button>
          <Button color="error" onClick={disconnect}>
            Disconnect bot
          </Button>
        </Stack>
        {dialog}
      </Card>
    );

  return (
    <Card title="Telegram" chip={chip}>
      <Problem tg={tg} run={run} />
      <Typography>Talk to @{tg.botName} in Telegram. Try:</Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
        <li>
          <Code>/skills</Code> – your skills, with Run buttons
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
          <Code>/blocs</Code> – your blocs, with Run buttons; <Code>/bloc price-watch item=PS5</Code>
        </li>
        <li>When a step needs your OK, you get Approve / Skip / Stop buttons.</li>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Runs started from Telegram happen in the background on this computer, and Telegram tells you how they went. The Walaa
        server has to be running.
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button
          variant="outlined"
          onClick={() =>
            ask({
              title: "Pair another phone?",
              text: "The current phone stops working with the bot until it pairs again.",
              label: "Make a new code",
              danger: false,
              onYes: () => run(() => api.newPairCode()),
            })
          }
        >
          Pair another phone
        </Button>
        <Button color="error" onClick={disconnect}>
          Disconnect bot
        </Button>
      </Stack>
      {dialog}
    </Card>
  );
}

export function DesktopCard({ cd, run }: { cd: DesktopStatus; run: Run }) {
  const say = useNotify();
  return (
    <Card title="Claude Desktop" chip={cd.connected ? <Chip size="small" color="success" label="Connected" /> : null}>
      <Typography variant="body2" color="text.secondary">
        Chat with Claude Desktop to manage Walaa on your Claude plan, no API key: “run find-anime with naruto”, “what's waiting
        for me?”, “find a used PS5 in Rabat and save it to Walaa”. Claude can run and schedule skills, but it can never approve a
        step: only you can, here or in Telegram.
      </Typography>
      {!cd.installed && (
        <Typography variant="body2">
          Claude Desktop doesn't seem to be installed.{" "}
          <Link href="https://claude.ai/download" target="_blank" rel="noopener noreferrer">
            Download it ↗
          </Link>
          , open it once, then come back.
        </Typography>
      )}
      <Box>
        <Button
          variant={cd.connected ? "text" : "contained"}
          color={cd.connected ? "error" : "primary"}
          onClick={() =>
            run(
              () => (cd.connected ? api.removeFromDesktop() : api.addToDesktop()),
              cd.connected ? "Removed. Restart Claude Desktop." : "Added. Now quit and reopen Claude Desktop.",
            ).catch((err) => say(messageOf(err), true))
          }
        >
          {cd.connected ? "Remove from Claude Desktop" : "Add Walaa to Claude Desktop"}
        </Button>
      </Box>
      {cd.connected && (
        <Box component="ol" sx={{ m: 0, pl: 2.5, fontSize: 14, "& li": { mb: 0.5 } }}>
          <li>Quit Claude Desktop completely (right-click its tray icon → Quit), then open it again.</li>
          <li>Keep the Walaa server running (python -m walaa server).</li>
          <li>In a chat, Walaa's tools appear under the tools (connectors) menu. Claude asks you before using them.</li>
        </Box>
      )}
      <Accordion variant="outlined" disableGutters>
        <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
          <Typography variant="body2">Show the settings it adds</Typography>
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
