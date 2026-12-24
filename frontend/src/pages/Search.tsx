import AddRounded from "@mui/icons-material/AddRounded";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ImageSearchOutlined from "@mui/icons-material/ImageSearchOutlined";
import OpenInNewRounded from "@mui/icons-material/OpenInNewRounded";
import PlayCircleOutlineRounded from "@mui/icons-material/PlayCircleOutlineRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Link,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router";
import { api, type SearchAnswer, type SearchHit, type SearchPage, type SearchTab, type SearchTools, type ToolCard } from "../api";
import SaveResults, { type SavedRow } from "../components/SaveResults";
import { messageOf } from "../notify";
import { friendlyError } from "../words";
import { ToolIcon } from "./tools/parts";
import { t } from "../i18n";

const TABS: { value: SearchTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "images", label: "Images" },
  { value: "news", label: "News" },
  { value: "videos", label: "Videos" },
];
const TIMES = [
  { value: "", label: "Any time" },
  { value: "day", label: "Past day" },
  { value: "week", label: "Past week" },
  { value: "month", label: "Past month" },
  { value: "year", label: "Past year" },
];
const LANGS = [
  { value: "", label: "Any language" },
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
  { value: "fr", label: "Français" },
  { value: "es", label: "Español" },
  { value: "de", label: "Deutsch" },
];
const AUTO_ANSWER = "walaa.search.answer"; // you turned "Answer with AI" on: it stays on

/** The first letter of a site, in a circle (Walaa never fetches favicons from the internet). */
function Site({ host }: { host: string }) {
  return (
    <Box
      aria-hidden
      sx={{
        width: 26,
        height: 26,
        flex: "none",
        borderRadius: "50%",
        display: "grid",
        placeItems: "center",
        fontSize: 12,
        fontWeight: 700,
        bgcolor: "action.selected",
        color: "text.secondary",
        textTransform: "uppercase",
      }}
    >
      {host.slice(0, 1) || "?"}
    </Box>
  );
}

/** The AI's answer: [n] marks become links to the numbered sources. */
function Cited({ text, sources }: { text: string; sources: SearchAnswer["sources"] }) {
  const parts = text.split(/(\[\d{1,2}\])/g);
  return (
    <Typography variant="body1" dir="auto" sx={{ lineHeight: 1.7 }}>
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d{1,2})\]$/);
        const s = m ? sources.find((x) => x.n === Number(m[1])) : undefined;
        return s ? (
          <Link
            key={i}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            title={s.title}
            sx={{ fontSize: "0.75em", verticalAlign: "super", px: 0.25, textDecoration: "none" }}
          >
            {s.n}
          </Link>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        );
      })}
    </Typography>
  );
}

/** What one of your tools answered ("weather Rabat"): a card above the results, saying which tool. */
function ToolAnswer({ c }: { c: ToolCard }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 1.5, borderRadius: 3 }}>
      <Stack direction="row" sx={{ gap: 2 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" sx={{ gap: 1, alignItems: "center", mb: 0.75 }}>
            <ToolIcon name={c.tool} icon={c.icon} size={24} />
            <Typography variant="caption" color="text.secondary">
              {t("From your tool {name}", { name: c.from })}
            </Typography>
          </Stack>
          {c.title && (
            <Typography variant="h6" sx={{ fontWeight: 650, lineHeight: 1.3 }} dir="auto">
              {c.title}
            </Typography>
          )}
          {c.text && (
            <Typography variant="body2" color="text.secondary" dir="auto" sx={{ mt: 0.5 }}>
              {c.text}
            </Typography>
          )}
          {!!c.facts?.length && (
            <Box
              sx={{
                mt: 1.5,
                display: "grid",
                gap: 1,
                gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
              }}
            >
              {c.facts.map((f) => (
                <Box key={f.label}>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {t(f.label)}
                  </Typography>
                  <Typography sx={{ fontSize: 20, fontWeight: 650 }} dir="auto">
                    {f.value}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
          {!!c.list?.length && (
            <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
              {c.list.map((l, i) => (
                <Typography key={i} component="li" variant="body2" dir="auto">
                  {l}
                </Typography>
              ))}
            </Box>
          )}
          {c.url && (
            <Link href={c.url} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: "inline-block", mt: 1 }}>
              Open {c.from} <OpenInNewRounded sx={{ fontSize: 14, verticalAlign: "-2px" }} />
            </Link>
          )}
        </Box>
        {c.image && (
          <Box
            component="img"
            src={c.image}
            alt=""
            referrerPolicy="no-referrer"
            onError={(e) => ((e.target as HTMLImageElement).style.display = "none")}
            sx={{ width: 120, height: 120, objectFit: "cover", borderRadius: 2, flex: "none" }}
          />
        )}
      </Stack>
    </Paper>
  );
}

type Helper = SearchTools["tools"][number];
/** A suggestion in the box: words to search, or one of your tools with what you typed after its word. */
type Option = string | { helper: Helper; word: string; rest: string };

/** The tool whose word starts the search ("weather Rabat" -> Weather), when there is one. */
export function toolOf(text: string, helpers: Helper[]): { helper: Helper; word: string; rest: string } | null {
  const low = text.trimStart().toLowerCase();
  for (const helper of helpers)
    for (const word of [...helper.words].sort((a, b) => b.length - a.length))
      if (low.startsWith(`${word} `)) return { helper, word, rest: text.trimStart().slice(word.length).trim() };
  return null;
}

/** Your tools to suggest for what you type: the one you are using, or those whose word starts like it. */
export function toolOptions(text: string, helpers: Helper[]): Option[] {
  const using = toolOf(text, helpers);
  if (using) return [using];
  const low = text.trim().toLowerCase();
  if (!low) return helpers.slice(0, 6).map((helper) => ({ helper, word: helper.words[0], rest: "" }));
  if (low.includes(" ")) return [];
  const out: Option[] = [];
  for (const helper of helpers) {
    const word = helper.words.find((w) => w.startsWith(low) || helper.title.toLowerCase().startsWith(low));
    if (word) out.push({ helper, word, rest: "" });
  }
  return out.slice(0, 4);
}

const labelOf = (o: Option) => (typeof o === "string" ? o : o.rest ? `${o.word} ${o.rest}` : `${o.word} `);

/** A key, drawn like one. */
function Key({ children }: { children: string }) {
  return (
    <Box
      component="kbd"
      sx={{
        px: 0.75,
        py: 0.1,
        mx: 0.25,
        borderRadius: 1,
        border: 1,
        borderColor: "divider",
        borderBottomWidth: 2,
        fontFamily: "inherit",
        fontSize: 12,
        bgcolor: "background.paper",
      }}
    >
      {children}
    </Box>
  );
}

/** A result as a row to save (to a list, a sheet, a note or a CSV file). */
function rowOf(r: SearchHit): SavedRow {
  const row: SavedRow = { title: r.title, url: r.url };
  for (const k of ["snippet", "source", "date", "duration", "image"] as const) if (r[k]) row[k] = r[k];
  return row;
}

function WebHit({ r, active }: { r: SearchHit; active: boolean }) {
  return (
    <Box
      component="article"
      data-hit
      tabIndex={-1}
      sx={{
        display: "flex",
        gap: 2,
        py: 1.5,
        px: 1,
        mx: -1,
        borderRadius: 2,
        outline: active ? "2px solid" : "none",
        outlineColor: "primary.main",
        "&:hover .t": { textDecoration: "underline" },
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" sx={{ gap: 1, alignItems: "center", mb: 0.25 }}>
          <Site host={r.host} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" noWrap>
              {r.source || r.host}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap component="div">
              {r.url.replace(/^https?:\/\//, "").slice(0, 80)}
            </Typography>
          </Box>
        </Stack>
        <Link
          className="t"
          href={r.url}
          target="_blank"
          rel="noopener noreferrer"
          underline="none"
          dir="auto"
          sx={{ fontSize: 19, lineHeight: 1.35, display: "block", mt: 0.5 }}
        >
          {r.title}
        </Link>
        <Typography variant="body2" color="text.secondary" dir="auto" sx={{ mt: 0.5 }}>
          {r.date ? <b>{r.date.slice(0, 10)} — </b> : null}
          {r.snippet}
        </Typography>
      </Box>
      {r.image && (
        <Box
          component="img"
          src={r.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(e) => ((e.target as HTMLImageElement).style.display = "none")}
          sx={{ width: 104, height: 104, objectFit: "cover", borderRadius: 2, flex: "none", mt: 0.5 }}
        />
      )}
    </Box>
  );
}

function VideoHit({ r, active }: { r: SearchHit; active: boolean }) {
  return (
    <Paper
      variant="outlined"
      component="a"
      href={r.url}
      target="_blank"
      rel="noopener noreferrer"
      data-hit
      sx={{
        display: "block",
        overflow: "hidden",
        color: "inherit",
        textDecoration: "none",
        borderRadius: 2,
        outline: active ? "2px solid" : "none",
        outlineColor: "primary.main",
        transition: "transform .15s, box-shadow .15s",
        "&:hover": { transform: "translateY(-2px)", boxShadow: 4 },
      }}
    >
      <Box sx={{ position: "relative", aspectRatio: "16 / 9", bgcolor: "action.hover", display: "grid", placeItems: "center" }}>
        {r.image ? (
          <Box
            component="img"
            src={r.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            sx={{ width: 1, height: 1, objectFit: "cover" }}
          />
        ) : (
          <PlayCircleOutlineRounded sx={{ fontSize: 48, color: "text.secondary" }} />
        )}
        {r.duration && (
          <Box
            component="span"
            sx={{
              position: "absolute",
              right: 6,
              bottom: 6,
              px: 0.75,
              borderRadius: 1,
              fontSize: 12,
              bgcolor: "rgba(0,0,0,.8)",
              color: "#fff",
            }}
          >
            {r.duration}
          </Box>
        )}
      </Box>
      <Box sx={{ p: 1.25 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }} dir="auto">
          {r.title}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {r.source || r.host}
          {r.date ? ` · ${r.date.slice(0, 10)}` : ""}
        </Typography>
      </Box>
    </Paper>
  );
}

/**
 * Walaa search: your own search engine (Settings → AI: SearXNG or Brave) as a full search page:
 * tabs, more pages, time and language, suggestions while you type, "did you mean", a knowledge
 * panel, the engine's quick answers and, when you ask, an answer by the AI with its sources.
 * Keys: / to search, ↓ ↑ (or j k) to move through the results, Enter to open one.
 */
export default function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tab = (params.get("tab") as SearchTab) || "all";
  const time = params.get("time") ?? "";
  const lang = params.get("lang") ?? "";
  const [text, setText] = useState(q);
  const [options, setOptions] = useState<string[]>([]);
  const [focused, setFocused] = useState(false);
  const [page, setPage] = useState<SearchPage | null>(null);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(-1);
  const [preview, setPreview] = useState<SearchHit | null>(null);
  const [answer, setAnswer] = useState<SearchAnswer | null>(null);
  const [answering, setAnswering] = useState(false);
  const [answerError, setAnswerError] = useState("");
  const [autoAnswer, setAutoAnswer] = useState(() => localStorage.getItem(AUTO_ANSWER) === "1");
  const [cards, setCards] = useState<ToolCard[]>([]);
  const [helpers, setHelpers] = useState<SearchTools["tools"]>([]);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const go = useCallback(
    (next: { q?: string; tab?: SearchTab; time?: string; lang?: string }) => {
      const v = { q, tab, time, lang, ...next };
      const p: Record<string, string> = { q: v.q.trim() };
      if (v.tab !== "all") p.tab = v.tab;
      if (v.time) p.time = v.time;
      if (v.lang) p.lang = v.lang;
      if (p.q) setParams(p);
    },
    [q, tab, time, lang, setParams],
  );

  const ask = useCallback(async (query: string, results: SearchHit[]) => {
    setAnswering(true);
    setAnswerError("");
    setAnswer(null);
    try {
      setAnswer(await api.searchAnswer(query, results));
    } catch (err) {
      setAnswerError(friendlyError(messageOf(err)));
    } finally {
      setAnswering(false);
    }
  }, []);

  // a search: the first page of the tab, with your filters
  useEffect(() => {
    setText(q);
    setActive(-1);
    setAnswer(null);
    setAnswerError("");
    if (!q) {
      setPage(null);
      setHits([]);
      return;
    }
    document.title = t("{q} · Walaa search", { q: q });
    let gone = false;
    setLoading(true);
    setError("");
    api
      .search(q, tab, 1, time, lang)
      .then((p) => {
        if (gone) return;
        setPage(p);
        setHits(p.results);
        if (autoAnswer && tab === "all" && p.results.length) void ask(q, p.results);
      })
      .catch((err) => !gone && (setError(friendlyError(messageOf(err))), setHits([]), setPage(null)))
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- autoAnswer is read, not followed
  }, [q, tab, time, lang, ask]);

  // your tools' cards ("weather Rabat"), beside the engine's results; and which tools can answer
  useEffect(() => {
    setCards([]);
    if (q && tab !== "all") return;
    let gone = false;
    api
      .searchTools(q)
      .then((r) => !gone && (setCards(r.answers), setHelpers(r.tools)))
      .catch(() => !gone && setCards([]));
    return () => {
      gone = true;
    };
  }, [q, tab]);

  // suggestions while you type
  useEffect(() => {
    const t = text.trim();
    if (t.length < 2 || t === q) return setOptions([]);
    const timer = window.setTimeout(() => {
      api
        .searchSuggest(t)
        .then(setOptions)
        .catch(() => setOptions([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [text, q]);

  // keys: / to search, ↓ ↑ or j k through the results, Enter to open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input, textarea, [contenteditable=true]");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        box.current?.focus();
        box.current?.select();
        return;
      }
      if (typing || preview || !hits.length) return;
      const n = list.current?.querySelectorAll("[data-hit]").length ?? 0;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        setActive((a) => Math.min(n - 1, a + 1));
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
      } else if (e.key === "Enter" && active >= 0) {
        const r = hits[active];
        if (!r) return;
        if (tab === "images") setPreview(r);
        else window.open(r.url, "_blank", "noopener,noreferrer");
      } else if (e.key === "Escape") setActive(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hits, active, preview, tab]);
  useEffect(() => {
    list.current?.querySelectorAll("[data-hit]")[active]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  async function loadMore() {
    if (!page) return;
    setMore(true);
    try {
      const next = await api.search(q, tab, page.page + 1, time, lang);
      const seen = new Set(hits.map((h) => h.url + (h.image ?? "")));
      setHits([...hits, ...next.results.filter((h) => !seen.has(h.url + (h.image ?? "")))]);
      setPage({ ...page, page: next.page, more: next.more });
    } catch (err) {
      setError(friendlyError(messageOf(err)));
    } finally {
      setMore(false);
    }
  }

  const using = toolOf(text, helpers);
  const searchBox = (big: boolean) => (
    <Box
      component="form"
      onSubmit={(e) => {
        e.preventDefault();
        go({ q: text });
      }}
      sx={{ width: 1, maxWidth: big ? 680 : 760 }}
    >
      <Autocomplete<Option, false, false, true>
        freeSolo
        options={[...toolOptions(text, helpers), ...options.filter((o) => !toolOf(o, helpers) || !toolOf(text, helpers))]}
        filterOptions={(x) => x}
        getOptionLabel={labelOf}
        isOptionEqualToValue={(a, b) => labelOf(a) === labelOf(b)}
        open={focused && (options.length > 0 || toolOptions(text, helpers).length > 0)}
        onOpen={() => setFocused(true)}
        onClose={(_, why) => why !== "selectOption" && setFocused(false)}
        inputValue={text}
        onInputChange={(_, v, why) => why !== "reset" && setText(v)}
        onChange={(_, v) => {
          if (v == null) return;
          if (typeof v !== "string" && !v.rest) {
            setText(`${v.word} `); // the tool's word: now say what (a place, a title…)
            box.current?.focus();
            return;
          }
          const words = labelOf(v).trim();
          setText(words);
          setFocused(false);
          if (words) go({ q: words });
        }}
        renderOption={({ key, ...props }, o) => (
          <Box component="li" key={key} {...props} sx={{ gap: 1.5 }}>
            {typeof o === "string" ? (
              <>
                <SearchRounded fontSize="small" color="action" />
                <Typography dir="auto">{o}</Typography>
              </>
            ) : (
              <>
                <ToolIcon name={o.helper.tool} icon={o.helper.icon} size={28} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography dir="auto">
                    <b>{o.word}</b>{" "}
                    {o.rest || (
                      <Box component="span" sx={{ color: "text.secondary" }}>
                        {o.helper.example.slice(o.word.length).trim() || "…"}
                      </Box>
                    )}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {o.rest
                      ? t("Ask your tool {name}", { name: o.helper.title })
                      : t("Your tool {name}: type what after “{word}”", { name: o.helper.title, word: o.word })}
                  </Typography>
                </Box>
              </>
            )}
          </Box>
        )}
        renderInput={(p) => (
          <TextField
            {...p}
            inputRef={box}
            autoFocus={big}
            placeholder={t("Search the web with Walaa")}
            slotProps={{
              ...p.slotProps,
              htmlInput: { ...p.slotProps.htmlInput, dir: "auto", "aria-label": "Search", enterKeyHint: "search" },
              input: {
                ...p.slotProps.input,
                sx: { borderRadius: 7, pl: 2, py: big ? 0.75 : 0.25, fontSize: big ? 18 : 16, boxShadow: big ? 3 : 0 },
                startAdornment: (
                  <InputAdornment position="start">
                    {using ? (
                      <Tooltip title={t("Your tool {name} answers this search", { name: using.helper.title })}>
                        <Box sx={{ display: "flex" }}>
                          <ToolIcon name={using.helper.tool} icon={using.helper.icon} size={26} />
                        </Box>
                      </Tooltip>
                    ) : (
                      <SearchRounded color="action" />
                    )}
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end" sx={{ mr: 1 }}>
                    {text && (
                      <IconButton size="small" aria-label={t("Clear")} onClick={() => setText("")}>
                        <CloseRounded fontSize="small" />
                      </IconButton>
                    )}
                    <Tooltip title={t("Search by picture")}>
                      <IconButton aria-label={t("Search by picture")} onClick={() => navigate("/find?by=picture")}>
                        <ImageSearchOutlined />
                      </IconButton>
                    </Tooltip>
                  </InputAdornment>
                ),
              },
            }}
          />
        )}
      />
    </Box>
  );

  // the start: a big box in the middle
  if (!q)
    return (
      <Stack sx={{ alignItems: "center", pt: { xs: 6, md: "14vh" }, px: 2, gap: 3 }}>
        <Typography sx={{ fontSize: { xs: 40, md: 56 }, fontWeight: 750, letterSpacing: -1.5 }}>
          <Box component="span" sx={{ color: "primary.main" }}>
            {t("Walaa")}
          </Box>{" "}
          {t("search")}
        </Typography>
        {searchBox(true)}
        <Box sx={{ width: 1, maxWidth: 680 }}>
          <Typography variant="overline" color="text.secondary" sx={{ display: "block", textAlign: "center", mb: 1 }}>
            {helpers.length ? t("Your tools answer too") : t("Tools can answer searches too")}
          </Typography>
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
            {helpers.map((h) => (
              <Paper
                key={h.tool}
                variant="outlined"
                component="button"
                type="button"
                title={`${h.title}: ${h.words.join(", ")}`}
                onClick={() => {
                  setText(`${h.words[0]} `);
                  setFocused(true);
                  box.current?.focus();
                }}
                sx={{
                  p: 1.5,
                  borderRadius: 3,
                  cursor: "pointer",
                  textAlign: "start",
                  font: "inherit",
                  color: "inherit",
                  display: "flex",
                  alignItems: "center",
                  gap: 1.25,
                  bgcolor: "background.paper",
                  transition: "border-color .15s, transform .15s",
                  "&:hover": { borderColor: "primary.main", transform: "translateY(-1px)" },
                }}
              >
                <ToolIcon name={h.tool} icon={h.icon} size={36} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 650 }} noWrap>
                    {h.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap component="div" dir="auto">
                    {h.example}
                  </Typography>
                </Box>
              </Paper>
            ))}
            <Paper
              variant="outlined"
              component={RouterLink}
              to="/tools/gallery"
              sx={{
                p: 1.5,
                borderRadius: 3,
                borderStyle: "dashed",
                display: "flex",
                alignItems: "center",
                gap: 1.25,
                color: "text.secondary",
                textDecoration: "none",
                "&:hover": { borderColor: "primary.main", color: "primary.main" },
              }}
            >
              <Box
                sx={{ width: 36, height: 36, borderRadius: 2.5, display: "grid", placeItems: "center", bgcolor: "action.hover" }}
              >
                <AddRounded />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 650 }}>
                  {helpers.length ? t("More tools") : t("Add tools")}
                </Typography>
                <Typography variant="caption" noWrap component="div">
                  {t("weather, Wikipedia…")}
                </Typography>
              </Box>
            </Paper>
          </Box>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center" }}>
          <Key>/</Key> {t("search ·")} <Key>↓</Key>
          <Key>↑</Key> {t("move ·")} <Key>{t("Enter")}</Key> {t("open · your own engine (Settings → AI) · safe search on")}
        </Typography>
      </Stack>
    );

  const showPanel = tab === "all" && !!(page?.infobox || page?.answers.length);
  return (
    <Stack spacing={1.5} sx={{ pb: 6 }}>
      <Stack direction="row" sx={{ gap: 2, alignItems: "center", flexWrap: "wrap" }}>
        <Typography
          component="button"
          onClick={() => navigate("/search")}
          sx={{ all: "unset", cursor: "pointer", fontSize: 26, fontWeight: 750, letterSpacing: -0.8, color: "primary.main" }}
        >
          {t("Walaa")}
        </Typography>
        {searchBox(false)}
      </Stack>
      <Stack direction="row" sx={{ alignItems: "center", gap: 2, flexWrap: "wrap", borderBottom: 1, borderColor: "divider" }}>
        <Tabs value={tab} onChange={(_, v) => go({ tab: v })} sx={{ minHeight: 40, "& .MuiTab-root": { minHeight: 40 } }}>
          {TABS.map((x) => (
            <Tab key={x.value} value={x.value} label={t(x.label)} />
          ))}
        </Tabs>
        <Box sx={{ flex: 1 }} />
        {!loading && hits.length > 0 && <SaveResults query={q} rows={hits.map(rowOf)} />}
        <TextField
          select
          size="small"
          variant="standard"
          slotProps={{ select: { displayEmpty: true } }}
          value={time}
          onChange={(e) => go({ time: e.target.value })}
          sx={{ minWidth: 110 }}
        >
          {TIMES.map((x) => (
            <MenuItem key={x.value} value={x.value} disabled={tab === "images" && !!x.value}>
              {t(x.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          variant="standard"
          slotProps={{ select: { displayEmpty: true } }}
          value={lang}
          onChange={(e) => go({ lang: e.target.value })}
          sx={{ minWidth: 120 }}
        >
          {LANGS.map((x) => (
            <MenuItem key={x.value} value={x.value}>
              {t(x.label)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {page?.correction && (
        <Typography variant="body1">
          {t("Did you mean")}{" "}
          <Link
            component="button"
            onClick={() => go({ q: page.correction })}
            sx={{ fontWeight: 700, fontStyle: "italic", verticalAlign: "baseline" }}
          >
            {page.correction}
          </Link>
          ?
        </Typography>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {!loading && !!page?.fallback?.length && hits.length > 0 && (
        <Typography variant="caption" color="text.secondary">
          {t("Your SearXNG's own web engines gave nothing")}
          {page.unresponsive?.length
            ? ` (${t("{names} paused", { names: page.unresponsive.map((u) => u.engine).join(", ") })})`
            : ""}
          {t(", so Walaa asked {names}.", { names: page.fallback.join(", ") })}
        </Typography>
      )}
      {!loading && page && !hits.length && (
        <Alert severity="info">
          {t("Nothing found for “{q}”.", { q })}{" "}
          {page.unresponsive?.length
            ? t(
                "Some engines of your SearXNG didn't answer: {names}. Try again later, or turn on more engines in SearXNG's settings.",
                {
                  names: page.unresponsive.map((u) => `${u.engine} (${u.why.toLowerCase()})`).join(", "),
                },
              )
            : t("Try other words, another tab or any time.")}
        </Alert>
      )}

      <Box
        sx={{
          display: "grid",
          gap: 4,
          alignItems: "start",
          gridTemplateColumns: {
            xs: "minmax(0,1fr)",
            lg: tab === "images" ? "minmax(0,1fr)" : "minmax(0,760px) minmax(0,400px)",
          },
        }}
      >
        <Box ref={list} sx={{ minWidth: 0 }}>
          {tab === "all" && cards.map((c) => <ToolAnswer key={`${c.tool}.${c.action}`} c={c} />)}
          {tab === "all" && hits.length > 0 && (
            <Paper variant="outlined" sx={{ p: 2, mb: 1.5, borderRadius: 3, borderColor: answer ? "primary.main" : "divider" }}>
              <Stack direction="row" sx={{ alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <AutoAwesomeOutlined color="primary" fontSize="small" />
                <Typography sx={{ fontWeight: 650, flex: 1 }}>{t("Answer with AI")}</Typography>
                <FormControlLabel
                  sx={{ mr: 0 }}
                  control={
                    <Switch
                      size="small"
                      checked={autoAnswer}
                      onChange={(e) => {
                        setAutoAnswer(e.target.checked);
                        localStorage.setItem(AUTO_ANSWER, e.target.checked ? "1" : "0");
                      }}
                    />
                  }
                  label={<Typography variant="caption">{t("every search")}</Typography>}
                />
                {!answer && !answering && (
                  <Button size="small" variant="contained" onClick={() => void ask(q, hits)}>
                    {t("Answer")}
                  </Button>
                )}
              </Stack>
              {answering && (
                <Stack sx={{ mt: 1 }}>
                  <Typography variant="caption" color="text.secondary">
                    {t("Reading the first pages and writing an answer with the AI of Settings…")}
                  </Typography>
                  <Skeleton width="95%" />
                  <Skeleton width="88%" />
                  <Skeleton width="60%" />
                </Stack>
              )}
              {answerError && (
                <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                  {answerError}
                </Typography>
              )}
              {answer && (
                <Box sx={{ mt: 1 }}>
                  <Cited text={answer.answer} sources={answer.sources} />
                  <Stack direction="row" sx={{ gap: 0.75, flexWrap: "wrap", mt: 1 }}>
                    {answer.sources.map((s) => (
                      <Chip
                        key={s.n}
                        size="small"
                        component="a"
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        clickable
                        label={`${s.n} · ${s.title.slice(0, 40)}`}
                        variant="outlined"
                      />
                    ))}
                  </Stack>
                </Box>
              )}
              {!answer && !answering && !answerError && (
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                  {t("The AI of Settings reads the first results and pages, and answers with numbered sources.")}
                </Typography>
              )}
            </Paper>
          )}

          {loading &&
            (tab === "images" ? (
              <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
                {Array.from({ length: 12 }, (_, i) => (
                  <Skeleton key={i} variant="rounded" sx={{ aspectRatio: "1", height: "auto" }} />
                ))}
              </Box>
            ) : (
              Array.from({ length: 6 }, (_, i) => (
                <Box key={i} sx={{ py: 1.5 }}>
                  <Skeleton width="30%" />
                  <Skeleton width="70%" height={28} />
                  <Skeleton width="95%" />
                </Box>
              ))
            ))}

          {!loading && tab === "images" && (
            <Box sx={{ columnWidth: 220, columnGap: 8 }}>
              {hits.map((r, i) => (
                <Box
                  key={r.url + (r.image ?? "")}
                  data-hit
                  role="button"
                  tabIndex={0}
                  onClick={() => setPreview(r)}
                  onKeyDown={(e) => e.key === "Enter" && setPreview(r)}
                  sx={{
                    breakInside: "avoid",
                    mb: 1,
                    borderRadius: 2,
                    overflow: "hidden",
                    cursor: "zoom-in",
                    position: "relative",
                    bgcolor: "action.hover",
                    outline: active === i ? "3px solid" : "none",
                    outlineColor: "primary.main",
                    "&:hover .cap": { opacity: 1 },
                  }}
                >
                  <Box
                    component="img"
                    src={r.thumb || r.image}
                    alt={r.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) =>
                      ((e.target as HTMLImageElement).closest("[data-hit]") as HTMLElement).style.setProperty("display", "none")
                    }
                    sx={{ width: 1, display: "block" }}
                  />
                  <Box
                    className="cap"
                    sx={{
                      position: "absolute",
                      inset: "auto 0 0 0",
                      p: 0.75,
                      opacity: 0,
                      transition: "opacity .15s",
                      background: "linear-gradient(transparent, rgba(0,0,0,.75))",
                      color: "#fff",
                    }}
                  >
                    <Typography variant="caption" noWrap component="div" dir="auto">
                      {r.title}
                    </Typography>
                    <Typography variant="caption" noWrap component="div" sx={{ opacity: 0.8 }}>
                      {r.host}
                    </Typography>
                  </Box>
                </Box>
              ))}
            </Box>
          )}

          {!loading && tab === "videos" && (
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}>
              {hits.map((r, i) => (
                <VideoHit key={r.url} r={r} active={active === i} />
              ))}
            </Box>
          )}

          {!loading &&
            (tab === "all" || tab === "news") &&
            hits.map((r, i) => <WebHit key={r.url} r={r} active={active === i} />)}

          {!loading && page?.more && (
            <Box sx={{ textAlign: "center", mt: 2 }}>
              <Button variant="outlined" onClick={() => void loadMore()} disabled={more} sx={{ borderRadius: 6, px: 4 }}>
                {more ? <CircularProgress size={18} /> : t("More results")}
              </Button>
            </Box>
          )}

          {!loading && tab !== "images" && !!page?.suggestions.length && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="h6" sx={{ fontSize: 17, mb: 1 }}>
                {t("Related searches")}
              </Typography>
              <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
                {page.suggestions.map((s) => (
                  <Chip
                    key={s}
                    icon={<SearchRounded />}
                    label={s}
                    onClick={() => go({ q: s })}
                    sx={{ justifyContent: "flex-start", height: 40, borderRadius: 5 }}
                  />
                ))}
              </Box>
            </Box>
          )}
        </Box>

        {showPanel && (
          <Stack spacing={2} sx={{ position: { lg: "sticky" }, top: 16 }}>
            {page?.infobox && (
              <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
                {page.infobox.image && (
                  <Box
                    component="img"
                    src={page.infobox.image}
                    alt=""
                    referrerPolicy="no-referrer"
                    sx={{ width: 1, maxHeight: 240, objectFit: "cover", display: "block", bgcolor: "action.hover" }}
                  />
                )}
                <Box sx={{ p: 2 }}>
                  <Typography variant="h5" sx={{ fontWeight: 650 }} dir="auto">
                    {page.infobox.title}
                  </Typography>
                  {page.infobox.text && (
                    <Typography variant="body2" sx={{ mt: 1 }} dir="auto">
                      {page.infobox.text}{" "}
                      {page.infobox.url && (
                        <Link href={page.infobox.url} target="_blank" rel="noopener noreferrer">
                          more
                        </Link>
                      )}
                    </Typography>
                  )}
                  {page.infobox.facts.length > 0 && (
                    <Box
                      component="dl"
                      sx={{ m: 0, mt: 1.5, display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 1.5, rowGap: 0.5 }}
                    >
                      {page.infobox.facts.map((f) => (
                        <Fragment key={f.label}>
                          <Typography component="dt" variant="body2" sx={{ fontWeight: 650 }}>
                            {f.label}
                          </Typography>
                          <Typography component="dd" variant="body2" sx={{ m: 0 }} dir="auto">
                            {f.value}
                          </Typography>
                        </Fragment>
                      ))}
                    </Box>
                  )}
                  {page.infobox.links.length > 0 && (
                    <Stack direction="row" sx={{ gap: 0.75, flexWrap: "wrap", mt: 1.5 }}>
                      {page.infobox.links.map((l) => (
                        <Chip
                          key={l.url}
                          size="small"
                          component="a"
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          clickable
                          label={l.label}
                        />
                      ))}
                    </Stack>
                  )}
                </Box>
              </Paper>
            )}
            {page?.answers.map((a, i) => (
              <Paper key={i} variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                <Typography variant="body1" dir="auto">
                  {a.text}
                </Typography>
                {a.url && (
                  <Link href={a.url} target="_blank" rel="noopener noreferrer" variant="caption">
                    {a.url.replace(/^https?:\/\//, "").slice(0, 60)}
                  </Link>
                )}
              </Paper>
            ))}
          </Stack>
        )}
      </Box>

      <Dialog open={!!preview} onClose={() => setPreview(null)} maxWidth="lg">
        {preview && (
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0, 1fr) 300px" } }}>
            <Box sx={{ bgcolor: "#000", display: "grid", placeItems: "center", minHeight: 300 }}>
              <Box
                component="img"
                src={preview.image || preview.thumb}
                alt={preview.title}
                referrerPolicy="no-referrer"
                sx={{ maxWidth: "100%", maxHeight: "80vh", display: "block" }}
              />
            </Box>
            <Stack spacing={1.5} sx={{ p: 2.5 }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                <Typography sx={{ fontWeight: 650 }} dir="auto">
                  {preview.title}
                </Typography>
                <IconButton size="small" aria-label={t("Close")} onClick={() => setPreview(null)}>
                  <CloseRounded />
                </IconButton>
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {preview.source || preview.host}
              </Typography>
              <Button
                variant="contained"
                startIcon={<OpenInNewRounded />}
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("Visit the page")}
              </Button>
              {preview.image?.startsWith("https://") && (
                <Button
                  variant="outlined"
                  startIcon={<ImageSearchOutlined />}
                  onClick={() => navigate(`/find?by=picture&url=${encodeURIComponent(preview.image ?? "")}`)}
                >
                  {t("Find look-alikes")}
                </Button>
              )}
            </Stack>
          </Box>
        )}
      </Dialog>
    </Stack>
  );
}
