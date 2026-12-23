import AddOutlined from "@mui/icons-material/AddOutlined";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Slider,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  api,
  type ExtensionState,
  type PictureCandidate,
  type PictureChecked,
  type PictureDescribed,
  type PictureModels,
} from "../../api";
import { messageOf, useNotify } from "../../notify";
import { friendlyError } from "../../words";

const THINK: Record<string, string> = {
  local: "Local model (on this PC)",
  claude: "Claude (the picture goes to Anthropic)",
  gemini: "Gemini (the picture goes to Google)",
};
const SEE: Record<string, string> = {
  "": "Nobody: compare only",
  onnx: "ONNX (fast, on this PC)",
  ultralytics: "YOLO (on this PC)",
  local: "Local model (slower, names each thing)",
  claude: "Claude (the pages' photos go to Anthropic)",
  gemini: "Gemini (the pages' photos go to Google)",
};
const KIND_LABEL: Record<string, string> = {
  auto: "Let the AI decide",
  product: "Product",
  place: "Place",
  "plant or animal": "Plant or animal",
  thing: "Something else",
};
const CLOUD = new Set(["claude", "gemini"]);

type Card = PictureCandidate & {
  state: "opening" | "comparing" | "done";
  check?: PictureChecked;
};

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const at = (b: [number, number, number, number]) => ({
  left: `${b[0] * 100}%`,
  top: `${b[1] * 100}%`,
  width: `${(b[2] - b[0]) * 100}%`,
  height: `${(b[3] - b[1]) * 100}%`,
});

/** Talk to the Walaa extension in this Chrome (it lets only Walaa's own page ask). */
function toExtension<T>(id: string, msg: object): Promise<T> {
  type Runtime = { sendMessage: (id: string, m: object, cb: (r: T) => void) => void; lastError?: { message?: string } };
  const runtime = (window as unknown as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  return new Promise((resolve, reject) => {
    if (!runtime?.sendMessage) return reject(new Error("The Walaa extension isn't in this Chrome"));
    runtime.sendMessage(id, msg, (r) => {
      const err = runtime.lastError;
      if (err) reject(new Error(err.message || "The extension didn't answer"));
      else resolve(r);
    });
  });
}

function Step({ n, title, children, done }: { n: number; title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <Box sx={{ display: "flex", gap: 1.5 }}>
      <Box
        sx={{
          width: 26,
          height: 26,
          borderRadius: "50%",
          flex: "none",
          display: "grid",
          placeItems: "center",
          fontSize: 13,
          fontWeight: 700,
          bgcolor: done ? "success.main" : "primary.main",
          color: "#fff",
          mt: 0.25,
        }}
      >
        {done ? "✓" : n}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 650, mb: 1 }}>{title}</Typography>
        {children}
      </Box>
    </Box>
  );
}

/** How alike, as a ring: green from your close-match score. */
function Ring({ score, close }: { score: number | null | undefined; close: number }) {
  if (typeof score !== "number")
    return (
      <Box sx={{ width: 46, height: 46, display: "grid", placeItems: "center" }}>
        <CircularProgress size={22} />
      </Box>
    );
  const pct = Math.round(Math.max(0, Math.min(1, score)) * 100);
  const color = score >= close ? "success" : score >= close - 0.12 ? "primary" : "inherit";
  return (
    <Box sx={{ position: "relative", width: 46, height: 46, flex: "none" }}>
      <CircularProgress
        variant="determinate"
        value={100}
        size={46}
        thickness={4}
        sx={{ color: "action.hover", position: "absolute" }}
      />
      <CircularProgress variant="determinate" value={pct} size={46} thickness={4} color={color} sx={{ position: "absolute" }} />
      <Typography
        variant="caption"
        sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontWeight: 700 }}
      >
        {pct}%
      </Typography>
    </Box>
  );
}

function LiveCard({ c, close }: { c: Card; close: number }) {
  const img = c.check?.image || c.check?.page?.photo || c.image || "";
  const page = c.check?.page;
  const isClose = typeof c.check?.score === "number" && c.check.score >= close;
  return (
    <Paper
      variant="outlined"
      sx={{
        overflow: "hidden",
        borderColor: isClose ? "success.main" : undefined,
        borderWidth: isClose ? 2 : 1,
        animation: "walaaPop .3s ease-out",
        "@keyframes walaaPop": { from: { opacity: 0, transform: "translateY(8px) scale(.98)" }, to: { opacity: 1 } },
      }}
    >
      <Box sx={{ position: "relative", aspectRatio: "4 / 3", bgcolor: "action.hover" }}>
        {img.startsWith("https://") ? (
          <Box
            component="img"
            src={img}
            alt=""
            referrerPolicy="no-referrer"
            sx={{ width: 1, height: 1, objectFit: "contain", display: "block" }}
          />
        ) : (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}
          >
            no picture
          </Typography>
        )}
        {(c.check?.objects ?? []).map((o, k) => (
          <Tooltip key={k} title={o.name || o.label}>
            <Box
              sx={{
                position: "absolute",
                ...at(o.box),
                border: "2px solid",
                borderColor: "warning.main",
                borderRadius: 0.5,
                animation: "walaaBox .4s ease-out",
                "@keyframes walaaBox": { from: { opacity: 0, transform: "scale(1.08)" }, to: { opacity: 1 } },
              }}
            >
              <Box
                component="span"
                sx={{ position: "absolute", top: -1, left: -1, px: 0.5, fontSize: 10, bgcolor: "warning.main", color: "#000" }}
              >
                {o.label}
              </Box>
            </Box>
          </Tooltip>
        ))}
        {c.state !== "done" && (
          <Chip
            size="small"
            icon={<CircularProgress size={10} />}
            label={c.state === "opening" ? "opening in your Chrome…" : "comparing…"}
            sx={{ position: "absolute", bottom: 8, left: 8, bgcolor: "background.paper" }}
          />
        )}
      </Box>
      <Stack direction="row" sx={{ gap: 1.25, p: 1.25, alignItems: "center" }}>
        <Ring score={c.state === "done" ? (c.check?.score ?? null) : undefined} close={close} />
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="body2"
            sx={{ fontWeight: 600 }}
            noWrap
            dir="auto"
            title={page?.title || c.title}
            component="a"
            href={c.url}
            target="_blank"
            rel="noopener noreferrer"
            color="inherit"
            style={{ textDecoration: "none", display: "block" }}
          >
            {page?.title || c.title || host(c.url)}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap component="div">
            {host(c.url)}
            {typeof page?.price === "number" ? ` · ${page.price.toLocaleString()} ${page.currency ?? ""}` : ""}
            {page?.stock ? ` · ${page.stock}` : ""}
            {c.state === "done" && c.check?.why ? ` · ${c.check.why}` : ""}
          </Typography>
        </Box>
      </Stack>
    </Paper>
  );
}

/**
 * Find by picture, live: 1. the model that thinks describes your picture and writes searches (you
 * can change them); 2. you choose the model that sees, how many cards at once, how many tries and
 * from what score a result is close; 3. the cards are checked a few at a time, live (your Chrome
 * can open each page for its real photo and price); then the list and the map.
 */
export default function LiveSearch({ id, onDone }: { id: string; onDone: (findId: string) => void }) {
  const say = useNotify();
  const [models, setModels] = useState<PictureModels | null>(null);
  const [ext, setExt] = useState<ExtensionState | null>(null);
  const [kind, setKind] = useState("auto");
  const [think, setThink] = useState("");
  const [see, setSee] = useState("");
  const [words, setWords] = useState("");
  const [described, setDescribed] = useState<PictureDescribed | null>(null);
  const [describing, setDescribing] = useState(false);
  const [searches, setSearches] = useState<string[]>([]);
  const [more, setMore] = useState("");
  const [atOnce, setAtOnce] = useState(3);
  const [tries, setTries] = useState(12);
  const [close, setClose] = useState(83);
  const [pages, setPages] = useState(false);
  const [ask, setAsk] = useState<{ what: "think" | "see"; model: string } | null>(null);
  const [agreed, setAgreed] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [cards, setCards] = useState<Card[]>([]);
  const [checked, setChecked] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [notice, setNotice] = useState("");
  const stop = useRef(false);

  useEffect(() => {
    api
      .pictureModels()
      .then((m) => {
        setModels(m);
        setThink((t) => t || (m.think.includes("local") ? "local" : ""));
        setSee((s) => s || (m.see.includes("onnx") ? "onnx" : m.see.includes("ultralytics") ? "ultralytics" : ""));
      })
      .catch(() => {});
    api
      .extension()
      .then(setExt)
      .catch(() => {});
  }, []);
  useEffect(() => {
    // a new picture: start again, and ask again before sending it anywhere
    setDescribed(null);
    setSearches([]);
    setCards([]);
    setChecked([]);
    setAgreed(new Set());
  }, [id]);

  const canPages = !!ext?.id && ext.connected && ext.policy.read;
  const choose = (what: "think" | "see", model: string) => {
    if (CLOUD.has(model) && !agreed.has(`${what}:${model}`)) return setAsk({ what, model });
    if (what === "think") setThink(model);
    else setSee(model);
  };

  async function describe() {
    if (!think) return say("Choose a model that thinks: a local vision model (Ollama), or Claude or Gemini in Settings.", true);
    setDescribing(true);
    try {
      const d = await api.describePicture(id, { think, kind, words, send: CLOUD.has(think) });
      setDescribed(d);
      setSearches(d.searches);
      if (kind === "auto" && d.kind) setKind(d.kind);
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setDescribing(false);
    }
  }

  async function run() {
    if (!searches.length) return say("Add at least one search.", true);
    stop.current = false;
    setRunning(true);
    setChecked([]);
    setNotice("");
    const done: Card[] = [];
    try {
      const found = await api.pictureCandidates(searches, Math.min(60, tries * 2));
      const todo = found.slice(0, tries);
      setTotal(todo.length);
      if (!todo.length) setNotice("Your search engine found nothing for these searches: change them and try again.");
      for (let i = 0; i < todo.length && !stop.current; i += atOnce) {
        const batch: Card[] = todo
          .slice(i, i + atOnce)
          .map((c) => ({ ...c, state: pages && canPages ? "opening" : "comparing" }));
        setCards(batch);
        const read: Record<string, Record<string, string>> = {};
        if (pages && canPages && ext?.id) {
          try {
            const r = await toExtension<{ ok: boolean; pages?: Record<string, string>[]; needs?: string[]; error?: string }>(
              ext.id,
              { kind: "walaa-visit", urls: batch.map((c) => c.url) },
            );
            if (r?.needs?.length) {
              await toExtension(ext.id, { kind: "walaa-allow", hosts: r.needs }).catch(() => {});
              setNotice(
                `Chrome asks you to allow ${r.needs.length} site(s) in the tab that opened. Until then, those cards use the search's picture.`,
              );
            } else if (r && !r.ok && r.error) setNotice(r.error);
            for (const p of r?.pages ?? []) if (p.url && !p.error) read[p.url] = p; // a page that failed: its card uses the search picture
          } catch (e) {
            setNotice(`Your Chrome couldn't open the pages (${messageOf(e)}): the cards use the search's pictures.`);
          }
          setCards((now) => now.map((c) => ({ ...c, state: "comparing" })));
        }
        await Promise.all(
          batch.map(async (c, k) => {
            let check: PictureChecked;
            try {
              check = await api.pictureCheck(id, { url: c.url, image: c.image, page: read[c.url], see, engine: "auto" });
            } catch (err) {
              check = { score: null, objects: [], image: "", why: friendlyError(messageOf(err)) };
            }
            const card: Card = { ...c, state: "done", check };
            done.push(card);
            setCards((now) => now.map((x, j) => (j === k ? card : x)));
            setChecked([...done]);
          }),
        );
        if (i + atOnce < todo.length && !stop.current) await new Promise((r) => setTimeout(r, 600)); // a moment to see them
      }
      const items = done.map((c) => ({
        title: c.check?.page?.title || c.title,
        url: c.url,
        image: c.check?.image || c.image,
        description: c.description,
        query: c.query,
        score: c.check?.score,
        objects: c.check?.objects,
        price: c.check?.page?.price,
        currency: c.check?.page?.currency,
        stock: c.check?.page?.stock,
        brand: c.check?.page?.brand,
        read: !!c.check?.page,
      }));
      const f = await api.pictureFinish(
        id,
        { words, kind, think, see, atOnce, tries, close, searches, pages, summary: described?.summary ?? "" },
        items,
      );
      onDone(f.id);
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setRunning(false);
    }
  }

  const sorted = [...checked].sort((a, b) => (b.check?.score ?? -1) - (a.check?.score ?? -1));
  const closeN = checked.filter((c) => (c.check?.score ?? 0) >= close / 100).length;

  return (
    <Stack spacing={2.5}>
      <Step n={1} title="Understand the picture" done={!!described}>
        <Stack spacing={1.5}>
          <ToggleButtonGroup size="small" exclusive value={kind} onChange={(_, v) => v && setKind(v)} aria-label="What it is">
            {(models?.kinds ?? Object.keys(KIND_LABEL)).map((k) => (
              <ToggleButton key={k} value={k} sx={{ px: 1.5, textTransform: "none" }}>
                {KIND_LABEL[k] ?? k}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Stack direction="row" sx={{ gap: 1.5, flexWrap: "wrap", alignItems: "center" }}>
            <TextField
              select
              size="small"
              label="Model that thinks"
              value={think}
              onChange={(e) => choose("think", e.target.value)}
              sx={{ minWidth: 240 }}
              helperText={
                models && !models.think.length ? "Get a vision model in Ollama, or a Claude or Gemini key in Settings" : " "
              }
            >
              {(models?.think ?? []).map((m) => (
                <MenuItem key={m} value={m}>
                  {THINK[m] ?? m}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="Words that help (optional)"
              placeholder="brand, colour, under 500 DH…"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              sx={{ flex: 1, minWidth: 200 }}
              helperText=" "
              slotProps={{ htmlInput: { maxLength: 300, dir: "auto" } }}
            />
            <Button
              variant={described ? "outlined" : "contained"}
              startIcon={describing ? <CircularProgress size={16} /> : <AutoAwesomeOutlined />}
              disabled={describing || running || !think}
              onClick={() => void describe()}
              sx={{ mb: 2.75 }}
            >
              {described ? "Describe again" : "Describe it"}
            </Button>
          </Stack>
          {described && (
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: "action.hover", borderStyle: "dashed" }}>
              <Typography variant="body2" dir="auto" sx={{ mb: 1 }}>
                <b>{KIND_LABEL[described.kind] ?? described.kind}:</b> {described.summary}
              </Typography>
              <Stack direction="row" sx={{ gap: 0.75, flexWrap: "wrap", alignItems: "center" }}>
                {searches.map((s) => (
                  <Chip
                    key={s}
                    label={<bdi>{s}</bdi>}
                    onDelete={running ? undefined : () => setSearches(searches.filter((x) => x !== s))}
                    color="primary"
                    variant="outlined"
                  />
                ))}
                <Box
                  component="form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = more.trim();
                    if (t && !searches.includes(t)) setSearches([...searches, t].slice(0, 6));
                    setMore("");
                  }}
                  sx={{ display: "flex", alignItems: "center" }}
                >
                  <TextField
                    size="small"
                    variant="standard"
                    placeholder="add a search"
                    value={more}
                    onChange={(e) => setMore(e.target.value)}
                    slotProps={{ htmlInput: { maxLength: 120, dir: "auto" } }}
                    sx={{ width: 160 }}
                  />
                  <Button type="submit" size="small" sx={{ minWidth: 0 }} aria-label="Add the search">
                    <AddOutlined fontSize="small" />
                  </Button>
                </Box>
              </Stack>
            </Paper>
          )}
        </Stack>
      </Step>

      <Step n={2} title="Look at the results, a few at a time">
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
          <TextField select size="small" label="Model that sees" value={see} onChange={(e) => choose("see", e.target.value)}>
            <MenuItem value="">{SEE[""]}</MenuItem>
            {(models?.see ?? []).map((m) => (
              <MenuItem key={m} value={m}>
                {SEE[m] ?? m}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Typography variant="caption" color="text.secondary">
              Close match from <b>{close}%</b>
            </Typography>
            <Slider
              size="small"
              min={60}
              max={99}
              value={close}
              onChange={(_, v) => setClose(v as number)}
              aria-label="Close match from"
            />
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              Cards at once (what your PC handles well)
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={atOnce}
              onChange={(_, v) => v && setAtOnce(v)}
              aria-label="Cards at once"
            >
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <ToggleButton key={n} value={n} sx={{ px: 1.5 }}>
                  {n}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              Tries (results to check)
            </Typography>
            <Stack direction="row" sx={{ gap: 1, alignItems: "center" }}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={[3, 7, 12, 20].includes(tries) ? tries : null}
                onChange={(_, v) => v && setTries(v)}
                aria-label="Tries"
              >
                {[3, 7, 12, 20].map((n) => (
                  <ToggleButton key={n} value={n} sx={{ px: 1.5 }}>
                    {n}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <TextField
                size="small"
                type="number"
                value={tries}
                onChange={(e) => setTries(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                slotProps={{ htmlInput: { min: 1, max: 60, "aria-label": "Any number of tries" } }}
                sx={{ width: 80 }}
              />
            </Stack>
          </Box>
        </Box>
        <FormControlLabel
          sx={{ mt: 1 }}
          control={<Switch checked={pages && canPages} disabled={!canPages} onChange={(e) => setPages(e.target.checked)} />}
          label={
            <Typography variant="body2">
              Open each page in my Chrome{" "}
              <Typography component="span" variant="caption" color="text.secondary">
                {canPages
                  ? "· the extension reads the real photo and price in a small minimized window, then closes it"
                  : ext?.policy && !ext.policy.read
                    ? "· reading pages is off in Tools → Sites & extension"
                    : "· needs the Walaa extension (0.8.0) connected in this Chrome"}
              </Typography>
            </Typography>
          }
        />
        <Stack direction="row" sx={{ gap: 1.5, mt: 1.5, alignItems: "center" }}>
          {!running ? (
            <Button
              variant="contained"
              size="large"
              startIcon={<PlayArrowRounded />}
              disabled={!searches.length || !models?.webSearch}
              onClick={() => void run()}
              sx={{ px: 4, borderRadius: 6 }}
            >
              Start
            </Button>
          ) : (
            <Button variant="outlined" color="inherit" startIcon={<StopRounded />} onClick={() => (stop.current = true)}>
              Stop and show what's checked
            </Button>
          )}
          <Typography variant="caption" color="text.secondary">
            {!models?.webSearch
              ? "Choose a search engine in Settings → AI first."
              : !searches.length
                ? "Describe the picture first, or add a search."
                : `${tries} results, ${atOnce} at a time, closest first at the end.`}
          </Typography>
        </Stack>
      </Step>

      {(running || checked.length > 0) && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1 }}>
            <TravelExploreOutlined color="primary" fontSize="small" />
            <Typography sx={{ fontWeight: 650 }}>
              {running ? "Checking" : "Checked"} {checked.length} of {total}
            </Typography>
            <Chip size="small" color={closeN ? "success" : "default"} label={`${closeN} close`} />
            {total > 0 && (
              <Typography variant="caption" color="text.secondary">
                · batch {Math.min(Math.ceil((checked.length + 1) / atOnce), Math.ceil(total / atOnce))} of{" "}
                {Math.ceil(total / atOnce)}
              </Typography>
            )}
          </Stack>
          <LinearProgress
            variant="determinate"
            value={total ? (checked.length / total) * 100 : 0}
            sx={{ mb: 2, borderRadius: 1 }}
          />
          {notice && (
            <Alert severity="info" sx={{ mb: 2 }} onClose={() => setNotice("")}>
              {notice}
            </Alert>
          )}
          <Box
            sx={{
              display: "grid",
              gap: 1.5,
              gridTemplateColumns: `repeat(auto-fill, minmax(${atOnce <= 2 ? 280 : 200}px, 1fr))`,
            }}
          >
            {cards.map((c) => (
              <LiveCard key={c.url} c={c} close={close / 100} />
            ))}
          </Box>
          {sorted.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="overline" color="text.secondary">
                Closest so far
              </Typography>
              <Stack direction="row" sx={{ gap: 1, overflowX: "auto", pb: 0.5 }}>
                {sorted.slice(0, 24).map((c) => {
                  const img = c.check?.image || c.image || "";
                  const s = c.check?.score;
                  return (
                    <Tooltip key={c.url} title={`${c.check?.page?.title || c.title || host(c.url)}`}>
                      <Box
                        component="a"
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        sx={{
                          position: "relative",
                          width: 64,
                          height: 64,
                          flex: "none",
                          borderRadius: 1.5,
                          overflow: "hidden",
                          bgcolor: "action.hover",
                          outline: typeof s === "number" && s >= close / 100 ? "2px solid" : "none",
                          outlineColor: "success.main",
                        }}
                      >
                        {img.startsWith("https://") && (
                          <Box
                            component="img"
                            src={img}
                            alt=""
                            referrerPolicy="no-referrer"
                            sx={{ width: 1, height: 1, objectFit: "cover" }}
                          />
                        )}
                        {typeof s === "number" && (
                          <Box
                            component="span"
                            sx={{
                              position: "absolute",
                              bottom: 0,
                              right: 0,
                              px: 0.5,
                              fontSize: 10,
                              fontWeight: 700,
                              bgcolor: "background.paper",
                            }}
                          >
                            {Math.round(s * 100)}%
                          </Box>
                        )}
                      </Box>
                    </Tooltip>
                  );
                })}
              </Stack>
            </Box>
          )}
        </Paper>
      )}

      <Dialog open={!!ask} onClose={() => setAsk(null)}>
        <DialogTitle>
          {ask?.what === "think" ? "Send your picture" : "Send the pages' photos"} to{" "}
          {ask?.model === "claude" ? "Claude" : "Gemini"}?
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {ask?.what === "think"
              ? `To describe it, ${ask?.model === "claude" ? "Anthropic" : "Google"} gets this picture with your key, each time you press Describe.`
              : `To find the things in each result's photo, ${ask?.model === "claude" ? "Anthropic" : "Google"} gets those photos (pictures already on the web; never yours).`}{" "}
            Everything else stays on this PC.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAsk(null)}>Keep it on this PC</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (!ask) return;
              setAgreed(new Set([...agreed, `${ask.what}:${ask.model}`]));
              if (ask.what === "think") setThink(ask.model);
              else setSee(ask.model);
              setAsk(null);
            }}
          >
            Yes, send it
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
