import ApiOutlined from "@mui/icons-material/ApiOutlined";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import LanguageOutlined from "@mui/icons-material/LanguageOutlined";
import MovieOutlined from "@mui/icons-material/MovieOutlined";
import OpenInBrowserOutlined from "@mui/icons-material/OpenInBrowserOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import TableChartOutlined from "@mui/icons-material/TableChartOutlined";
import YouTube from "@mui/icons-material/YouTube";
import { Alert, Box, Button, Chip, CircularProgress, IconButton, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useState, type ComponentType } from "react";
import { api, type ToolAction } from "../../api";
import { messageOf, useNotify } from "../../notify";

const ICONS: Record<string, ComponentType<{ sx?: object }>> = {
  youtube: YouTube,
  web: LanguageOutlined,
  browser: OpenInBrowserOutlined,
  sheet: TableChartOutlined,
  titles: MovieOutlined,
};

const HUES = ["#4f46e5", "#0ea5e9", "#16a34a", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"];

/** A color that stays the same for the same name. */
export function hueOf(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/** The square with a tool's icon (or the first letter of a connector). */
export function ToolIcon({ name, size = 44 }: { name: string; size?: number }) {
  const Icon = ICONS[name] ?? ApiOutlined;
  const c = name === "youtube" ? "#ef4444" : hueOf(name);
  return (
    <Box
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: 2.5,
        display: "grid",
        placeItems: "center",
        color: c,
        bgcolor: `color-mix(in srgb, ${c} 13%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 30%, transparent)`,
      }}
    >
      <Icon sx={{ fontSize: size * 0.52 }} />
    </Box>
  );
}

export const METHOD_COLOR: Record<string, "success" | "info" | "warning" | "error" | "default"> = {
  GET: "success",
  POST: "info",
  PUT: "warning",
  PATCH: "warning",
  DELETE: "error",
};

/** Text you can copy with one click (the line to write in a bloc). */
export function CopyLine({ text }: { text: string }) {
  const say = useNotify();
  return (
    <Stack
      direction="row"
      sx={{ alignItems: "center", bgcolor: "action.hover", borderRadius: 1.5, pl: 1.25, pr: 0.5, py: 0.25, minWidth: 0 }}
    >
      <Box
        component="code"
        sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, flex: 1, overflowX: "auto", whiteSpace: "nowrap" }}
      >
        {text}
      </Box>
      <Tooltip title="Copy">
        <IconButton
          size="small"
          onClick={() => navigator.clipboard?.writeText(text).then(() => say("Copied: paste it in a bloc."))}
        >
          <ContentCopyOutlined sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

/** Try one action with values you type, and see what it gives back. Risky actions only run from a bloc. */
export function TryAction({ tool, action }: { tool: string; action: ToolAction }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  if (action.risky)
    return (
      <Alert severity="warning" variant="outlined" sx={{ py: 0 }}>
        This one sends, changes or deletes something, so it asks you first every time. Use it in a bloc: Walaa asks before it
        runs.
      </Alert>
    );
  const names = Object.keys(action.params);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.tryTool(tool, action.name, Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())));
      setOut({ ok: true, text: typeof r.result === "string" ? r.result : JSON.stringify(r.result, null, 2) });
    } catch (err) {
      setOut({ ok: false, text: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1.25}>
      {names.length > 0 && (
        <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
          {names.map((n) => (
            <TextField
              key={n}
              size="small"
              label={`${n}${action.required.includes(n) ? " *" : ""}`}
              placeholder={action.params[n]}
              value={values[n] ?? ""}
              onChange={(e) => setValues({ ...values, [n]: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && run()}
              slotProps={{ htmlInput: { dir: "auto" } }}
            />
          ))}
        </Box>
      )}
      <Box>
        <Button
          size="small"
          variant="outlined"
          startIcon={busy ? <CircularProgress size={14} /> : <PlayArrowRounded />}
          onClick={run}
          disabled={busy}
        >
          Try it
        </Button>
      </Box>
      {out && (
        <Box
          component="pre"
          dir="auto"
          sx={{
            m: 0,
            p: 1.25,
            maxHeight: 260,
            overflow: "auto",
            borderRadius: 1.5,
            fontSize: 12,
            fontFamily: "'JetBrains Mono', monospace",
            bgcolor: out.ok ? "action.hover" : "error.main",
            color: out.ok ? "text.primary" : "error.contrastText",
            whiteSpace: "pre-wrap",
          }}
        >
          {out.text.length > 6000 ? `${out.text.slice(0, 6000)}\n…` : out.text}
        </Box>
      )}
    </Stack>
  );
}

export function MethodChip({ method }: { method: string }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      color={METHOD_COLOR[method] ?? "default"}
      label={method}
      sx={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, fontSize: 11, height: 20 }}
    />
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <Typography color="text.secondary" sx={{ py: 6, textAlign: "center" }}>
      {text}
    </Typography>
  );
}
