import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import CloseOutlined from "@mui/icons-material/CloseOutlined";
import GridViewOutlined from "@mui/icons-material/GridViewOutlined";
import ImageSearchOutlined from "@mui/icons-material/ImageSearchOutlined";
import SearchOutlined from "@mui/icons-material/SearchOutlined";
import ViewListOutlined from "@mui/icons-material/ViewListOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type Find as FindData, type FindJob, type FindRequest, type GivenPage, type Health } from "../api";
import { messageOf, useNotify } from "../notify";
import { friendlyError, plural, when } from "../words";
import SaveResults from "../components/SaveResults";
import ByPicture from "./find/ByPicture";
import PageReportDialog from "./find/PageReport";
import Result, { KIND_ICON } from "./find/Result";
import { t } from "../i18n";

const EXAMPLES = [
  "Coffee shops with wifi in Maarif, Casablanca",
  "Used iPhone 13 under 3500 DH",
  "How to change a car tire (video)",
  "Pharmacy near Agdal, Rabat",
];
const KIND_TITLE: Record<string, string> = {
  product: "Products",
  place: "Places",
  video: "Videos",
  person: "Public figure",
  other: "Results",
};
const VIEW_KEY = "walaa-find-view";
const SORTS = ["best fit", "lowest price", "best rated", "closest"];

function sorted(f: FindData) {
  const items = [...(f.results ?? [])];
  const by = f.request?.sort || t("best fit");
  if (by === "lowest price") items.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  if (by === "best rated") items.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
  const best = items.find((r) => r.url === f.bestPick);
  return best ? [best, ...items.filter((r) => r !== best)] : items;
}

function download(f: FindData, type: "csv" | "json") {
  const items = sorted(f);
  const name = `walaa-${(f.request.query || "search").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}`;
  let blob: Blob;
  if (type === "json") {
    blob = new Blob([JSON.stringify({ query: f.request, at: f.at, summary: f.summary, results: items }, null, 2)], {
      type: "application/json",
    });
  } else {
    const cols = ["title", "kind", "price", "currency", "location", "rating", "reviews", "seller", "description", "url"] as const;
    const cell = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [
      cols.join(","),
      ...items.map((r) => cols.map((c) => cell(c === "description" ? r.description || r.fits : r[c])).join(",")),
    ];
    blob = new Blob(["\ufeff" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" }); // BOM: Excel reads Arabic right
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.${type}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return `${name}.${type}`;
}

/** A bloc that runs the same search every morning: opened in the editor, saved only if you press Save. */
function repeatBloc(f: FindData) {
  const q = String(f.request.query || "")
    .replace(/["{}]/g, "")
    .trim();
  const where = String(f.request.location || "")
    .replace(/["{}]/g, "")
    .trim();
  return `bloc "Search: ${q.slice(0, 40)}"
about "Searches again every morning and tells me the best result"
when daily at 09:00

find "${where ? `${q} in ${where}` : q}" -> found
if {found.count} is 0:
  stop "Nothing found today"
tell me "{found.count} results for ${q.slice(0, 60)}. Best: {found.first.title} {found.first.url}"
`;
}

function Confirm({
  open,
  title,
  text,
  label,
  onYes,
  onClose,
}: {
  open: boolean;
  title: string;
  text: string;
  label: string;
  onYes: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText>{text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button
          color="error"
          variant="contained"
          onClick={() => {
            onClose();
            onYes();
          }}
        >
          {label}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Find anything: things to buy, places, videos, articles, services. */
/** Find anything: by words (the default) or by a picture. */
export default function Find() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const byPicture = !id && params.get("by") === "picture";
  return (
    <Stack spacing={3} sx={{ maxWidth: byPicture ? "none" : 1300 }}>
      <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
        <Typography variant="h5">{t("Find anything")}</Typography>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={byPicture ? "picture" : "words"}
          onChange={(_, v) => v && navigate(v === "picture" ? "/find?by=picture" : "/find")}
          aria-label={t("Find by")}
        >
          <ToggleButton value="words">
            <SearchOutlined fontSize="small" sx={{ mr: 0.75 }} /> {t("By words")}
          </ToggleButton>
          <ToggleButton value="picture">
            <ImageSearchOutlined fontSize="small" sx={{ mr: 0.75 }} /> {t("By picture")}
          </ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {byPicture ? <ByPicture /> : <ByWords />}
    </Stack>
  );
}

function ByWords() {
  const { id } = useParams();
  const draft = (useLocation().state ?? {}) as { query?: string; location?: string };
  const navigate = useNavigate();
  const say = useNotify();
  const [health, setHealth] = useState<Health | null>(null);
  const [form, setForm] = useState<FindRequest>({
    query: draft.query ?? "",
    location: draft.location ?? "",
    budget: "",
    needs: "",
    sort: "best fit",
  });
  const [more, setMore] = useState(!!draft.location);
  const [busy, setBusy] = useState<"" | "search" | "page">("");
  const [found, setFound] = useState<FindData | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<"grid" | "list">(localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid");
  const [reviewing, setReviewing] = useState(false);
  const [past, setPast] = useState<{ id: string; query: string; count: number; at: string }[]>([]);
  const [filter, setFilter] = useState("");
  const [pages, setPages] = useState<GivenPage[]>([]);
  const [reporting, setReporting] = useState<GivenPage | null>(null);
  const [ask, setAsk] = useState<null | "one" | "all">(null);
  const [job, setJob] = useState<FindJob | null>(null);
  const pageIds = useRef("");

  const loadPast = useCallback(
    () =>
      api
        .finds()
        .then(setPast)
        .catch(() => {}),
    [],
  );

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => {});
    void loadPast();
    // A search started before a reload (or in another tab) is still going: follow it.
    api
      .findJobs()
      .then((jobs) => {
        const running = jobs.find((j) => j.status === "running" && !j.request.picture);
        if (running) {
          setJob(running);
          setBusy(running.request.page ? "page" : "search");
        }
      })
      .catch(() => {});
  }, [loadPast]);

  // Follow the running search: its steps live, then open what it found.
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const timer = window.setTimeout(() => {
      api
        .findJob(job.id)
        .then((j) => {
          if (j.status === "running") return setJob(j);
          setJob(null);
          setBusy("");
          if (j.status === "done" && j.findId) {
            void loadPast();
            navigate(`/find/${j.findId}`);
          } else say(friendlyError(j.error ?? t("The search didn't work.")), true);
        })
        .catch(() => {
          setJob(null); // Walaa restarted: the search is gone
          setBusy("");
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [job, loadPast, navigate, say]);

  // A page sent from the extension shows up here without reloading.
  useEffect(() => {
    let first = true;
    const look = () =>
      api
        .pages()
        .then((list) => {
          const sig = list.map((p) => p.id).join(",");
          if (sig === pageIds.current) return;
          if (!first && list[0] && !pageIds.current.startsWith(list[0].id))
            say(t("Walaa has “{title}”. Press “Find in this page”.", { title: list[0].title }));
          pageIds.current = sig;
          first = false;
          setPages(list);
        })
        .catch(() => {});
    void look();
    const timer = window.setInterval(look, 4000);
    return () => window.clearInterval(timer);
  }, [say]);

  useEffect(() => {
    if (!id) {
      setFound(null);
      return;
    }
    api
      .findOne(id)
      .then((f) => {
        setFound(f);
        setForm({ sort: "best fit", ...f.request, page: undefined });
        setMore(!!(f.request.budget || f.request.location || f.request.needs));
        setError("");
      })
      .catch((err) => setError(messageOf(err)));
  }, [id]);

  async function search(page?: GivenPage) {
    if (busy) return;
    const body: FindRequest = { ...form, page: undefined };
    if (page) {
      body.page = page.id;
      if (body.query.trim().length < 2) body.query = page.title.slice(0, 300);
    } else if (body.query.trim().length < 2) return say(t("Write what you're looking for first."), true);
    setBusy(page ? "page" : "search");
    setError("");
    try {
      setJob(await api.startFind(body)); // runs on in the background; followed above
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
      setBusy("");
    }
  }

  async function review() {
    if (!found) return;
    setReviewing(true);
    try {
      setFound(await api.reviewFind(found.id));
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setReviewing(false);
    }
  }

  const canSearch = !!health?.canSearch;
  const local = health?.provider === "local";
  const items = found ? sorted(found) : [];
  const prices = items.map((r) => r.price).filter((p): p is number => typeof p === "number");
  const googleYourself = () => {
    const q = form.query.trim();
    if (!q) return say(t("Write what you're looking for first."), true);
    window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, "_blank", "noopener");
  };
  const host = (u: string) => {
    try {
      return new URL(u).host.replace(/^www\./, "");
    } catch {
      return u;
    }
  };
  const shownPast = past
    .filter((f) => !filter.trim() || String(f.query).toLowerCase().includes(filter.trim().toLowerCase()))
    .slice(0, 12);

  return (
    <>
      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 320px" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2.5} sx={{ minWidth: 0 }}>
          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Box
              component="form"
              onSubmit={(e) => {
                e.preventDefault();
                void search();
              }}
              sx={{ display: "flex", gap: 1 }}
            >
              <TextField
                fullWidth
                value={form.query}
                onChange={(e) => setForm({ ...form, query: e.target.value })}
                placeholder={t("What are you looking for? A phone, a café, a video, a plumber…")}
                slotProps={{ htmlInput: { maxLength: 300, dir: "auto", "aria-label": t("What are you looking for?") } }}
              />
              <Button type="submit" variant="contained" disabled={!canSearch || !!busy} sx={{ px: 3 }}>
                {busy === "search" ? t("Searching…") : t("Search")}
              </Button>
            </Box>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, my: 1.5 }}>
              {EXAMPLES.map((x) => (
                <Chip key={x} variant="outlined" label={t(x)} onClick={() => setForm({ ...form, query: t(x) })} />
              ))}
            </Stack>
            <Accordion variant="outlined" disableGutters expanded={more} onChange={(_, v) => setMore(v)}>
              <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
                <Typography variant="body2">{t("More options")}</Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Box
                  sx={{
                    display: "grid",
                    gap: 1.5,
                    gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)" },
                  }}
                >
                  <TextField
                    size="small"
                    label={t("Where")}
                    placeholder={t("e.g. Casablanca")}
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    slotProps={{ htmlInput: { maxLength: 120 } }}
                  />
                  <TextField
                    size="small"
                    label={t("Budget")}
                    placeholder={t("e.g. under 4000 DH")}
                    value={form.budget}
                    onChange={(e) => setForm({ ...form, budget: e.target.value })}
                    slotProps={{ htmlInput: { maxLength: 80 } }}
                  />
                  <TextField
                    select
                    size="small"
                    label={t("Sort by")}
                    value={form.sort}
                    onChange={(e) => setForm({ ...form, sort: e.target.value })}
                  >
                    {SORTS.map((s) => (
                      <MenuItem key={s} value={s}>
                        {t(s)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
                <TextField
                  fullWidth
                  multiline
                  minRows={2}
                  size="small"
                  label={t("What matters to you")}
                  placeholder={t("e.g. open late, good reviews, delivery, original box…")}
                  value={form.needs}
                  onChange={(e) => setForm({ ...form, needs: e.target.value })}
                  sx={{ mt: 1.5 }}
                  slotProps={{ htmlInput: { maxLength: 500 } }}
                />
              </AccordionDetails>
            </Accordion>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {!health?.aiReady ? (
                <>
                  <Link component={RouterLink} to="/settings">
                    {t("Connect an AI in Settings")}
                  </Link>{" "}
                  {t("to search.")}
                </>
              ) : !canSearch ? (
                <>
                  {t("Your local model needs web search for the Search button")} (
                  <Link component={RouterLink} to="/settings">
                    {t("Settings → AI → Local")}
                  </Link>
                  ).
                </>
              ) : local ? (
                t("Your words go to the search engine you chose; your local model reads the results.")
              ) : (
                t("Only what you type here is sent to {name}.", { name: health.providerLabel })
              )}{" "}
              {t("Or")}{" "}
              <Link component="button" type="button" onClick={googleYourself}>
                {t("search Google yourself ↗")}
              </Link>
              {t(", then in Chrome click the Walaa extension → “Read this page for Walaa”.")}
            </Typography>
          </Paper>

          {busy && (
            <Paper variant="outlined" sx={{ p: 3, display: "flex", gap: 2, alignItems: "center" }}>
              <CircularProgress size={32} />
              <Box>
                <Typography sx={{ fontWeight: 600 }} dir="auto">
                  {busy === "page"
                    ? t("Reading your page…")
                    : job
                      ? t("Searching for “{q}”…", { q: job.request.query })
                      : t("Searching…")}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {busy === "page"
                    ? t("Picking what fits from the page you gave me.")
                    : local
                      ? t("Your local model is reading the results: this can take a minute.")
                      : t("This can take a minute.")}{" "}
                  {t("It goes on if you reload or leave this page.")}
                </Typography>
                {job && job.steps.length > 0 && (
                  <Box component="ol" sx={{ m: 0, mt: 1, pl: 2.5 }}>
                    {job.steps.slice(-8).map((s, i, all) => (
                      <Typography
                        component="li"
                        key={`${s.at}-${i}`}
                        variant="body2"
                        color={i === all.length - 1 ? "text.primary" : "text.secondary"}
                        dir="auto"
                      >
                        {s.text}{" "}
                        <Typography component="span" variant="caption" color="text.secondary">
                          {s.at}s
                        </Typography>
                      </Typography>
                    ))}
                  </Box>
                )}
              </Box>
            </Paper>
          )}
          {error && <Alert severity="error">{error}</Alert>}

          {found && !busy && (
            <>
              <Paper variant="outlined" sx={{ p: 2.5 }}>
                <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 1 }}>
                  <Typography variant="h6" dir="auto">
                    {found.request.query}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {found.kind && found.kind !== "other"
                      ? `${KIND_ICON[found.kind] ?? ""} ${t(KIND_TITLE[found.kind] ?? found.kind)} · `
                      : ""}
                    {plural(items.length, "result")} · {when(found.at)}
                  </Typography>
                </Stack>
                {found.summary && (
                  <Typography dir="auto" sx={{ mt: 1 }}>
                    {found.summary}
                  </Typography>
                )}
                {prices.length > 1 && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {t("Prices from {low} to {high}.", {
                      low: Math.min(...prices).toLocaleString(),
                      high: Math.max(...prices).toLocaleString(),
                    })}
                  </Typography>
                )}
                {found.bestPickWhy && (
                  <Typography variant="body2" dir="auto" sx={{ mt: 0.5 }}>
                    <b>{t("Best pick:")} </b>
                    {found.bestPickWhy}
                  </Typography>
                )}
                {found.notice && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {found.notice}
                  </Alert>
                )}
                {found.verdict && (
                  <Alert severity="info" icon={<AutoAwesomeOutlined />} sx={{ mt: 1 }} dir="auto">
                    <b>{t("Walaa's review:")} </b>
                    {found.verdict}
                  </Alert>
                )}
                <Stack direction="row" sx={{ mt: 2, justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={view}
                    onChange={(_, v) => {
                      if (v) {
                        setView(v);
                        localStorage.setItem(VIEW_KEY, v);
                      }
                    }}
                    aria-label={t("Show as")}
                  >
                    <ToggleButton value="grid" aria-label={t("Grid")}>
                      <GridViewOutlined fontSize="small" />
                    </ToggleButton>
                    <ToggleButton value="list" aria-label={t("List")}>
                      <ViewListOutlined fontSize="small" />
                    </ToggleButton>
                  </ToggleButtonGroup>
                  <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
                    {items.length > 0 && !found.verdict && health?.aiReady && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<AutoAwesomeOutlined />}
                        disabled={reviewing}
                        onClick={review}
                        title={t("Compares the results using only what was found")}
                      >
                        {reviewing ? t("Reviewing…") : t("AI review")}
                      </Button>
                    )}
                    {items.length > 0 && (
                      <>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => say(t("Saved {download} in your Downloads.", { download: download(found, "csv") }))}
                          title={t("Opens in Excel")}
                        >
                          {t("Export CSV")}
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => say(t("Saved {download} in your Downloads.", { download: download(found, "json") }))}
                        >
                          {t("JSON")}
                        </Button>
                        <SaveResults
                          query={found.request.query || "search"}
                          rows={items.map((r) => ({
                            title: r.title,
                            url: r.url ?? "",
                            kind: r.kind,
                            price: r.price,
                            currency: r.currency,
                            location: r.location,
                            rating: r.rating,
                            seller: r.seller,
                            snippet: r.description,
                          }))}
                        />
                      </>
                    )}
                    <Button
                      size="small"
                      variant="outlined"
                      title={t("A bloc that searches again on a schedule and tells you")}
                      onClick={() => navigate("/editor", { state: { draft: repeatBloc(found) } })}
                    >
                      {t("Repeat it…")}
                    </Button>
                    <Button size="small" color="error" onClick={() => setAsk("one")}>
                      {t("Delete")}
                    </Button>
                  </Stack>
                </Stack>
              </Paper>
              {items.length === 0 ? (
                <Paper variant="outlined" sx={{ p: 3 }}>
                  <Typography color="text.secondary">
                    {t("Nothing that fits. Try other words, fewer options, or a page you open yourself.")}
                  </Typography>
                </Paper>
              ) : (
                <Box
                  sx={
                    view === "grid"
                      ? { display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }
                      : { display: "grid", gap: 1.5 }
                  }
                >
                  {items.map((r, i) => (
                    <Result key={`${r.url}-${i}`} r={r} best={r.url === found.bestPick} view={view} />
                  ))}
                </Box>
              )}
              {found.tips && found.tips.length > 0 && (
                <Accordion variant="outlined" disableGutters>
                  <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
                    <Typography sx={{ fontWeight: 600 }}>{t("Tips")}</Typography>
                  </AccordionSummary>
                  <AccordionDetails>
                    {found.tips.map((t) => (
                      <Typography key={t} variant="body2" dir="auto" sx={{ mb: 0.5 }}>
                        • {t}
                      </Typography>
                    ))}
                  </AccordionDetails>
                </Accordion>
              )}
              {prices.length > 0 && (
                <Typography variant="body2" color="text.secondary">
                  {t(
                    "Prices and stock change quickly: check on the seller's page before paying. Walaa never buys or pays for you.",
                  )}
                </Typography>
              )}
            </>
          )}
        </Stack>

        <Stack spacing={2.5}>
          <PageReportDialog page={reporting} onClose={() => setReporting(null)} />
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="h6" gutterBottom>
              {t("Pages you gave Walaa")}
            </Typography>
            {pages.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                {t(
                  "None yet. In Chrome, open any page (a Google search, a shop, a map list…), click the Walaa extension → “Read this page for Walaa”. It stays on this computer.",
                )}
              </Typography>
            )}
            <Stack spacing={1}>
              {pages.slice(0, 5).map((p, i) => (
                <Paper key={p.id} variant="outlined" sx={{ p: 1.25, display: "flex", gap: 1 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                      {p.title}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {host(p.url)} · {plural(p.links, "link")} · {when(new Date(p.at).toISOString())}
                    </Typography>
                    <Box>
                      <Button
                        size="small"
                        variant={i === 0 ? "contained" : "outlined"}
                        disabled={!health?.aiReady || !!busy}
                        onClick={() => search(p)}
                        sx={{ mt: 0.5 }}
                      >
                        {t("Find in this page")}
                      </Button>{" "}
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={!health?.aiReady}
                        onClick={() => setReporting(p)}
                        sx={{ mt: 0.5 }}
                      >
                        {t("Report")}
                      </Button>
                    </Box>
                  </Box>
                  <IconButton
                    size="small"
                    aria-label={t("Delete this page")}
                    onClick={async () => {
                      await api.deletePage(p.id).catch(() => {});
                      setPages((all) => all.filter((x) => x.id !== p.id));
                    }}
                  >
                    <CloseOutlined fontSize="small" />
                  </IconButton>
                </Paper>
              ))}
            </Stack>
          </Paper>

          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
              <Typography variant="h6">{t("Your searches")}</Typography>
              {past.length > 0 && (
                <Button size="small" color="error" onClick={() => setAsk("all")}>
                  {t("Clear all")}
                </Button>
              )}
            </Stack>
            {past.length > 6 && (
              <TextField
                size="small"
                fullWidth
                type="search"
                placeholder={t("Filter…")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                sx={{ mb: 1 }}
                slotProps={{ htmlInput: { "aria-label": t("Filter your searches") } }}
              />
            )}
            {past.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                {t("Nothing yet. Your searches are kept here, on this computer.")}
              </Typography>
            )}
            {shownPast.map((f) => (
              <Stack
                key={f.id}
                direction="row"
                component={RouterLink}
                to={`/find/${f.id}`}
                sx={{
                  py: 0.75,
                  px: 1,
                  mx: -1,
                  borderRadius: 1,
                  color: "inherit",
                  textDecoration: "none",
                  alignItems: "center",
                  bgcolor: f.id === id ? "action.selected" : undefined,
                  "&:hover": { bgcolor: "action.hover" },
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap dir="auto">
                    {f.query}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {plural(f.count, "result")} · {when(f.at)}
                  </Typography>
                </Box>
                <IconButton
                  size="small"
                  aria-label={t("Delete")}
                  onClick={async (e) => {
                    e.preventDefault();
                    await api.deleteFind(f.id).catch(() => {});
                    void loadPast();
                    if (f.id === id) navigate("/find");
                  }}
                >
                  <CloseOutlined fontSize="small" />
                </IconButton>
              </Stack>
            ))}
          </Paper>
        </Stack>
      </Box>

      <Confirm
        open={ask === "one"}
        title={t("Delete this search?")}
        text={t("It goes to the trash (Settings) for 7 days.")}
        label={t("Delete")}
        onClose={() => setAsk(null)}
        onYes={async () => {
          try {
            await api.deleteFind(found!.id);
            void loadPast();
            navigate("/find");
          } catch (err) {
            say(messageOf(err), true);
          }
        }}
      />
      <Confirm
        open={ask === "all"}
        title={t("Delete all {length} {v}?", { length: past.length, v: past.length === 1 ? "search" : "searches" })}
        text={t("They go to the trash (Settings) for 7 days, where you can bring them back.")}
        label={t("Delete all")}
        onClose={() => setAsk(null)}
        onYes={async () => {
          try {
            await api.clearFinds();
            void loadPast();
            navigate("/find");
          } catch (err) {
            say(messageOf(err), true);
          }
        }}
      />
    </>
  );
}
