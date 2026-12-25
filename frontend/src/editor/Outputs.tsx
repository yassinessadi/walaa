// What a run made and where it went (live), and its values: look at them, download them, send them on.
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import OpenInNewRounded from "@mui/icons-material/OpenInNewRounded";
import SendRounded from "@mui/icons-material/SendRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, runExportUrl, type ExportTo, type RunOutput, type RunState, type WebAddress } from "../api";
import { messageOf, useNotify } from "../notify";
import { startDrag } from "./code/ValuePicker";

const ICON: Record<string, string> = {
  sheet: "📊",
  note: "📝",
  list: "✅",
  file: "📄",
  page: "🌐",
  extension: "🧩",
  telegram: "✈️",
  discord: "💬",
  webhook: "🔗",
  gsheet: "🟩",
};

/** The same place once: a loop that adds 50 rows to one sheet is one line, "× 50", with the last detail. */
export function grouped(outputs: RunOutput[]): (RunOutput & { times?: number })[] {
  const seen = new Map<string, RunOutput & { times?: number }>();
  for (const o of outputs) {
    const key = `${o.kind}|${o.label}|${o.link}`;
    const had = seen.get(key);
    seen.delete(key); // the newest goes last
    seen.set(key, { ...o, times: (had?.times ?? 0) + 1 });
  }
  return [...seen.values()];
}

/** One place an output went, as a link when there is something to open. */
export function OutputLink({ o }: { o: RunOutput & { times?: number } }) {
  const detail = (o.detail ?? "").length > 60 ? `${(o.detail ?? "").slice(0, 60)}…` : (o.detail ?? "");
  const label = `${ICON[o.kind] ?? "📤"} ${o.label}${o.times && o.times > 1 ? ` × ${o.times}` : ""}${detail ? ` · ${detail}` : ""}${o.exported ? ` (${o.exported})` : ""}`;
  if (o.link.startsWith("/app/"))
    return (
      <Link
        component={RouterLink}
        to={o.link.slice(4)}
        underline="hover"
        dir="auto"
        title={o.detail}
        noWrap
        sx={{ display: "block" }}
      >
        {label}
      </Link>
    );
  if (o.link)
    return (
      <Link
        href={o.link}
        target="_blank"
        rel="noopener"
        underline="hover"
        dir="auto"
        title={o.detail}
        noWrap
        sx={{ display: "block" }}
      >
        {label} <OpenInNewRounded sx={{ fontSize: 13, verticalAlign: "middle" }} />
      </Link>
    );
  return (
    <Typography variant="body2" dir="auto" noWrap title={o.detail}>
      {label}
    </Typography>
  );
}

/** Where everything went, newest last. */
export function WhereItWent({ outputs }: { outputs: RunOutput[] }) {
  if (!outputs.length) return null;
  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="overline" color="text.secondary">
        Where it went
      </Typography>
      <Stack spacing={0.25} sx={{ maxHeight: 160, overflow: "auto" }}>
        {grouped(outputs).map((o, i) => (
          <OutputLink key={i} o={o} />
        ))}
      </Stack>
    </Box>
  );
}

/** A value as rows, the same way the server exports it. */
export function rowsOf(v: unknown): Record<string, unknown>[] {
  if (v && typeof v === "object" && !Array.isArray(v) && Array.isArray((v as { results?: unknown }).results))
    v = (v as { results: unknown[] }).results;
  if (Array.isArray(v))
    return v.map((x) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : { value: x }));
  if (v && typeof v === "object") return [v as Record<string, unknown>];
  return [{ value: v }];
}

/** A cell as short text: a list of words joined, a record by its size, never a wall of JSON. */
export const show = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v))
    return v.every((x) => x === null || typeof x !== "object") ? v.join(", ") : `${v.length} item${v.length === 1 ? "" : "s"}`;
  if (typeof v === "object") return `${Object.keys(v).length} fields`;
  return String(v);
};
const full = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v, null, 2) : show(v));

const SEND: [ExportTo, string, string][] = [
  ["sheet", "A sheet (CSV, opens in Excel)", "Its rows go in data/sheets/"],
  ["note", "A note", "As text, in Lists & notes"],
  ["list", "A list", "Each row becomes an item"],
  ["telegram", "My Telegram", "A message to you"],
  ["webhook", "A web address", "n8n, Make, Zapier or your server (set in Tools)"],
  ["gsheet", "A Google Sheet", "Once Google is connected in Tools"],
];

/** The values a run ended with: pick one, see it as a table, download it or send it on. */
export function Values({ run, onOutput }: { run: RunState; onOutput: (o: RunOutput) => void }) {
  const say = useNotify();
  const data = run.data ?? {};
  const names = Object.keys(data);
  const [picked, setPicked] = useState<string | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [send, setSend] = useState<ExportTo | null>(null);
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"add" | "replace">("add");
  const [busy, setBusy] = useState(false);
  const [hooks, setHooks] = useState<WebAddress[] | null>(null);
  useEffect(() => {
    if (send !== "webhook") return;
    api
      .webhooks()
      .then((r) => {
        setHooks(r.webhooks);
        setTarget((t) => t || r.webhooks[0]?.name || "");
      })
      .catch(() => setHooks([]));
  }, [send]);
  if (!names.length) return null;
  const name = picked && names.includes(picked) ? picked : names[names.length - 1];
  const rows = rowsOf(data[name]);
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 12);
  const one = rows.length === 1 && columns.length > 1 ? rows[0] : null; // one record: a name and its value per line
  const ask = (to: ExportTo) => {
    setMenu(null);
    setTarget(to === "telegram" || to === "gsheet" || to === "webhook" ? "" : (run.bloc ?? name));
    setMode("add");
    setSend(to);
  };
  const go = async () => {
    if (!send) return;
    setBusy(true);
    try {
      const o = await api.exportRun(run.id, { name, to: send, target: target.trim(), mode });
      onOutput(o);
      say(`Sent ${name} to ${o.label}`);
      setSend(null);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box sx={{ mt: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
        <Typography variant="overline" color="text.secondary">
          Values
        </Typography>
        {names.map((n) => (
          <Chip
            key={n}
            size="small"
            label={n}
            color={n === name ? "primary" : "default"}
            variant={n === name ? "filled" : "outlined"}
            onClick={() => setPicked(n)}
            className="mono"
            draggable
            onDragStart={(e) => startDrag(e, n)}
            title="Drag it onto a step's field"
          />
        ))}
        <Box sx={{ flex: 1 }} />
        <Button size="small" startIcon={<DownloadRounded />} href={runExportUrl(run.id, name, "csv")}>
          CSV
        </Button>
        <Button size="small" startIcon={<DownloadRounded />} href={runExportUrl(run.id, name, "json")}>
          JSON
        </Button>
        <Button size="small" variant="outlined" startIcon={<SendRounded />} onClick={(e) => setMenu(e.currentTarget)}>
          Send to…
        </Button>
      </Stack>
      {one ? (
        <Box sx={{ maxHeight: 260, overflow: "auto", border: 1, borderColor: "divider", borderRadius: 1, mt: 0.5 }}>
          <Table size="small">
            <TableBody>
              {Object.entries(one).map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell sx={{ fontWeight: 600, width: 140, verticalAlign: "top" }} className="mono">
                    {k}
                  </TableCell>
                  <TableCell dir="auto" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    <Box sx={{ maxHeight: 96, overflow: "auto" }}>{full(v)}</Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      ) : (
        <Box sx={{ maxHeight: 260, overflow: "auto", border: 1, borderColor: "divider", borderRadius: 1, mt: 0.5 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {columns.map((c) => (
                  <TableCell key={c} sx={{ fontWeight: 600 }}>
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.slice(0, 100).map((r, i) => (
                <TableRow key={i}>
                  {columns.map((c) => (
                    <TableCell
                      key={c}
                      dir="auto"
                      sx={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                      title={full(r[c])}
                    >
                      {show(r[c])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      {rows.length > 100 && (
        <Typography variant="caption" color="text.secondary">
          The first 100 of {rows.length} rows: the download has them all.
        </Typography>
      )}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        {SEND.map(([to, label, about]) => (
          <MenuItem key={to} onClick={() => ask(to)}>
            <ListItemText primary={label} secondary={about} />
          </MenuItem>
        ))}
      </Menu>
      <Dialog open={!!send} onClose={() => setSend(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          Send “{name}” to {SEND.find(([t]) => t === send)?.[1].toLowerCase()}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {rows.length} row{rows.length === 1 ? "" : "s"}. Nothing is sent until you press Send.
            </Typography>
            {send === "gsheet" && (
              <Typography variant="caption" color="text.secondary">
                Not connected yet?{" "}
                <Link component={RouterLink} to="/tools/accounts">
                  Connect your Google account in Tools
                </Link>
                . Rows are added at the end, as plain text.
              </Typography>
            )}
            {send === "webhook" && hooks?.length === 0 && (
              <Alert severity="info">
                No web address yet.{" "}
                <Link component={RouterLink} to="/tools?open=webhook">
                  Add one in Tools
                </Link>
                .
              </Alert>
            )}
            {send === "webhook" && !!hooks?.length && (
              <TextField select size="small" label="Which web address" value={target} onChange={(e) => setTarget(e.target.value)}>
                {hooks.map((h) => (
                  <MenuItem key={h.name} value={h.name}>
                    <ListItemText primary={h.name} secondary={h.host} />
                  </MenuItem>
                ))}
              </TextField>
            )}
            {send !== "telegram" && send !== "webhook" && (
              <TextField
                autoFocus
                size="small"
                label={send === "gsheet" ? "Google Sheet (link or id)" : "Name"}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                slotProps={{ htmlInput: { dir: "auto", maxLength: 300 } }}
              />
            )}
            {(send === "sheet" || send === "note") && (
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
                <ToggleButton value="add">Add to it</ToggleButton>
                <ToggleButton value="replace">Replace it</ToggleButton>
              </ToggleButtonGroup>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSend(null)}>Cancel</Button>
          <Tooltip title={send === "telegram" ? "A message to you, in your Telegram chat with Walaa" : ""}>
            <span>
              <Button variant="contained" onClick={go} disabled={busy || (send !== "telegram" && !target.trim())}>
                Send
              </Button>
            </span>
          </Tooltip>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
