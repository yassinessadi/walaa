import ApiOutlined from "@mui/icons-material/ApiOutlined";
import DesktopWindowsOutlined from "@mui/icons-material/DesktopWindowsOutlined";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import LinkOutlined from "@mui/icons-material/LinkOutlined";
import LanguageOutlined from "@mui/icons-material/LanguageOutlined";
import MovieOutlined from "@mui/icons-material/MovieOutlined";
import OpenInBrowserOutlined from "@mui/icons-material/OpenInBrowserOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import TableChartOutlined from "@mui/icons-material/TableChartOutlined";
import YouTube from "@mui/icons-material/YouTube";
import WbSunnyOutlined from "@mui/icons-material/WbSunnyOutlined";
import PlaceOutlined from "@mui/icons-material/PlaceOutlined";
import EventOutlined from "@mui/icons-material/EventOutlined";
import CurrencyExchangeOutlined from "@mui/icons-material/CurrencyExchangeOutlined";
import NewspaperOutlined from "@mui/icons-material/NewspaperOutlined";
import MapOutlined from "@mui/icons-material/MapOutlined";
import ChecklistOutlined from "@mui/icons-material/ChecklistOutlined";
import NoteAltOutlined from "@mui/icons-material/NoteAltOutlined";
import RestaurantOutlined from "@mui/icons-material/RestaurantOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  IconButton,
  Link,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { api, type Icon, type ToolAction } from "../../api";
import { messageOf, useNotify } from "../../notify";
import ChoiceButton from "../../editor/Choices";
import { t } from "../../i18n";

const ICONS: Record<string, ComponentType<{ sx?: object }>> = {
  youtube: YouTube,
  web: LanguageOutlined,
  browser: OpenInBrowserOutlined,
  sheet: TableChartOutlined,
  titles: MovieOutlined,
  desktop: DesktopWindowsOutlined,
  // store tools that have no brand logo
  weather: WbSunnyOutlined,
  places: PlaceOutlined,
  holidays: EventOutlined,
  money: CurrencyExchangeOutlined,
  news: NewspaperOutlined,
  maps: MapOutlined,
  lists: ChecklistOutlined,
  notes: NoteAltOutlined,
  food_products: RestaurantOutlined,
};
/** The color of a drawn icon that has a natural one (the sun is yellow). */
const TINTS: Record<string, string> = {
  youtube: "#ef4444",
  weather: "#f59e0b",
  places: "#16a34a",
  maps: "#16a34a",
  holidays: "#ef4444",
  money: "#16a34a",
  news: "#0ea5e9",
};

/** The icon drawn for a built-in tool without a logo (desktop, web…), if there is one. */
export function drawnOf(name: string): ComponentType<{ sx?: object }> | undefined {
  return ICONS[name];
}

const HUES = ["#4f46e5", "#0ea5e9", "#16a34a", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"];

/** A color that stays the same for the same name. */
export function hueOf(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/** How light a color is, 0 (black) to 1 (white). */
function lightness(hex: string): number {
  const n = parseInt(hex, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Only a tool's logo or picture (no tile): for the editor's steps, which draw their own tile. */
export function ToolGlyph({ icon, size = 20 }: { icon: Icon; size?: number }) {
  if (icon.kind === "file")
    return <Box component="img" src={icon.url} alt="" sx={{ width: size, height: size, objectFit: "contain" }} />;
  const dark = lightness(icon.hex) < 0.2;
  return (
    <Box component="svg" viewBox="0 0 24 24" role="img" aria-label={icon.title} sx={{ width: size, height: size }}>
      <title>{icon.title}</title>
      <path d={icon.path} fill={dark ? "currentColor" : `#${icon.hex}`} />
    </Box>
  );
}

/** The color a logo stands for (near-black ones: none, they take the text color). */
export function logoColor(icon: Icon | null | undefined): string | null {
  if (!icon || icon.kind !== "brand" || lightness(icon.hex) < 0.2) return null;
  return `#${icon.hex}`;
}

/** The square with a tool's icon: its logo, your own picture, a drawn icon, or a plain one. */
export function ToolIcon({ name, size = 44, icon }: { name: string; size?: number; icon?: Icon | null }) {
  const brand = icon?.kind === "brand" ? icon : null;
  // near-black logos (GitHub, X…) take the text color, so they show in dark mode too
  const dark = brand ? lightness(brand.hex) < 0.2 : false;
  const c = brand && !dark ? `#${brand.hex}` : icon || dark ? "#64748b" : (TINTS[name] ?? hueOf(name));
  const Drawn = ICONS[name] ?? ApiOutlined;
  return (
    <Box
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: 2.5,
        display: "grid",
        placeItems: "center",
        color: dark ? "text.primary" : c,
        bgcolor: `color-mix(in srgb, ${c} 13%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 30%, transparent)`,
        overflow: "hidden",
      }}
    >
      {brand ? (
        <Box
          component="svg"
          viewBox="0 0 24 24"
          role="img"
          aria-label={brand.title}
          sx={{ width: size * 0.5, height: size * 0.5 }}
        >
          <title>{brand.title}</title>
          <path d={brand.path} fill={dark ? "currentColor" : c} />
        </Box>
      ) : icon?.kind === "file" ? (
        <Box component="img" src={icon.url} alt="" sx={{ width: size * 0.62, height: size * 0.62, objectFit: "contain" }} />
      ) : (
        <Drawn sx={{ fontSize: size * 0.52 }} />
      )}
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
      <Tooltip title={t("Copy")}>
        <IconButton
          size="small"
          onClick={() => navigator.clipboard?.writeText(text).then(() => say(t("Copied: paste it in a bloc.")))}
        >
          <ContentCopyOutlined sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

/** The bloc line for these values: use tool youtube.search with query = "lofi" -> result */
export function lineOf(tool: string, action: ToolAction, values: Record<string, string>): string {
  const filled = Object.entries(values).filter(([, v]) => v.trim());
  const shown = filled.length
    ? filled
    : (action.required.length ? action.required : Object.keys(action.params).slice(0, 1)).map((n) => [n, "…"]);
  const args = shown.map(([n, v]) => `${n} = "${v.replace(/"/g, "'")}"`).join(", ");
  return `use tool ${tool}.${action.name}${args ? ` with ${args}` : ""} -> result`;
}

/** Wait until the person stops typing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/** Try one action as you type: the bloc line and the address it would use change with every
 *  letter, and an action that only reads (a search, a GET) shows its answer by itself.
 *  An action that opens something waits for the button; a risky one only runs from a bloc. */
export function TryAction({ tool, action }: { tool: string; action: ToolAction }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [auto, setAuto] = useState(Boolean(action.live));
  const asked = useRef(0);
  const names = Object.keys(action.params);
  const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
  const ready = action.required.every((n) => filled[n]);
  const settled = useSettled(JSON.stringify(filled), 250);
  const slow = useSettled(JSON.stringify(filled), 700);

  const run = useCallback(
    async (input: Record<string, string>) => {
      const mine = ++asked.current;
      setBusy(true);
      try {
        const r = await api.tryTool(tool, action.name, input);
        if (mine === asked.current)
          setOut({ ok: true, text: typeof r.result === "string" ? r.result : JSON.stringify(r.result, null, 2) });
      } catch (err) {
        if (mine === asked.current) setOut({ ok: false, text: messageOf(err) });
      } finally {
        if (mine === asked.current) setBusy(false);
      }
    },
    [tool, action.name],
  );

  // the address, as you type
  useEffect(() => {
    if (!action.preview) return;
    let gone = false;
    api
      .previewTool(tool, action.name, JSON.parse(settled))
      .then((p) => !gone && setUrl(p.missing.length ? null : p.url))
      .catch(() => !gone && setUrl(null));
    return () => {
      gone = true;
    };
  }, [settled, tool, action.name, action.preview]);

  // the answer, as you type (read-only actions only)
  useEffect(() => {
    if (!auto || action.risky || !action.live) return;
    const input = JSON.parse(slow) as Record<string, string>;
    if (!action.required.every((n) => input[n])) return;
    void run(input);
  }, [slow, auto, action.live, action.risky, action.required, run]);

  return (
    <Stack spacing={1.25}>
      <CopyLine text={lineOf(tool, action, values)} />
      {names.length > 0 && (
        <Box
          sx={{
            display: "grid",
            gap: 1,
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: names.length > 1 ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
            },
          }}
        >
          {names.map((n) => (
            <TextField
              key={n}
              size="small"
              label={`${n}${action.required.includes(n) ? " *" : ""}`}
              placeholder={action.params[n]}
              helperText={action.params[n] || undefined}
              value={values[n] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [n]: e.target.value }))}
              onKeyDown={(e) => e.key === "Enter" && !action.risky && ready && run(filled)}
              slotProps={{
                htmlInput: { dir: "auto" },
                input: action.choices?.includes(n)
                  ? {
                      endAdornment: (
                        <ChoiceButton
                          tool={tool}
                          action={action.name}
                          param={n}
                          values={Object.entries(values).map(([k, v]) => [k, `"${v}"`])}
                          onPick={(v) => setValues((old) => ({ ...old, [n]: JSON.parse(v) as string }))}
                        />
                      ),
                    }
                  : undefined,
              }}
            />
          ))}
        </Box>
      )}
      {action.preview && (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", minWidth: 0 }}>
          <LinkOutlined sx={{ fontSize: 18, color: "text.secondary" }} />
          {url ? (
            <Link href={url} target="_blank" rel="noopener noreferrer" variant="body2" noWrap dir="ltr" sx={{ minWidth: 0 }}>
              {url}
            </Link>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {Object.keys(filled).length ? t("Not an address yet: keep typing") : t("The address shows here as you type")}
            </Typography>
          )}
        </Stack>
      )}
      {action.risky ? (
        <Alert severity="warning" variant="outlined" sx={{ py: 0 }}>
          {t(
            "This one sends, changes or deletes something, so it asks you first every time. Use it in a bloc: Walaa asks before it runs.",
          )}
        </Alert>
      ) : (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Button
            size="small"
            variant={action.live && auto ? "text" : "outlined"}
            startIcon={busy ? <CircularProgress size={14} /> : <PlayArrowRounded />}
            onClick={() => run(filled)}
            disabled={busy || !ready}
          >
            {tool === "browser" ? t("Open it") : t("Try it")}
          </Button>
          {action.live && (
            <FormControlLabel
              control={<Switch size="small" checked={auto} onChange={(e) => setAuto(e.target.checked)} />}
              label={<Typography variant="body2">{t("Show results as I type")}</Typography>}
            />
          )}
        </Stack>
      )}
      {out && (
        <Box
          component="pre"
          dir="auto"
          sx={{
            m: 0,
            p: 1.25,
            maxHeight: 300,
            overflow: "auto",
            borderRadius: 1.5,
            fontSize: 12,
            fontFamily: "'JetBrains Mono', monospace",
            bgcolor: out.ok ? "action.hover" : "error.main",
            color: out.ok ? "text.primary" : "error.contrastText",
            whiteSpace: "pre-wrap",
            opacity: busy ? 0.6 : 1,
            transition: "opacity .15s",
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
