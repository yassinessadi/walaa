import AddOutlined from "@mui/icons-material/AddOutlined";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import StopRounded from "@mui/icons-material/StopRounded";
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
  MenuItem,
  Paper,
  Slider,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  api,
  type ExtensionState,
  type PictureChecked,
  type PictureDescribed,
  type PictureImage,
  type PictureImageGroup,
  type PictureFind,
  type PictureModels,
} from "../../api";
import { messageOf, useNotify } from "../../notify";
import { friendlyError } from "../../words";
import ImageFinder, { tileKey, type Tile } from "./ImageFinder";

const THINK: Record<string, string> = {
  local: "Local model (on this PC)",
  claude: "Claude (the picture goes to Anthropic)",
  gemini: "Gemini (the picture goes to Google)",
};
const SEE: Record<string, string> = {
  "": "Nobody: compare the whole picture only",
  onnx: "ONNX (fast, on this PC)",
  ultralytics: "YOLO (on this PC)",
  local: "Local model (slower, names each thing)",
  claude: "Claude (the found pictures go to Anthropic)",
  gemini: "Gemini (the found pictures go to Google)",
};
const KIND_LABEL: Record<string, string> = {
  auto: "Let the AI decide",
  product: "Product",
  place: "Place",
  "plant or animal": "Plant or animal",
  thing: "Something else",
};
const SOURCE_LABEL: Record<string, string> = {
  walaa: "Walaa search",
  google: "Google Cloud Vision",
};
const CLOUD = new Set(["claude", "gemini"]);
const PAUSE_MS = 350;
// From how alike a picture is kept, by kind, until you move the slider: the same product looks
// almost the same; two cats of a kind, or two views of a place, look alike but less.
const CLOSE_BY_KIND: Record<string, number> = { place: 75, "plant or animal": 75 };
const closeFor = (kind: string) => CLOSE_BY_KIND[kind] ?? 83; // a moment to see each batch before the next

type Ask = { what: "think" | "see" | "google"; model: string };
type Visit = { ok: boolean; pages?: Record<string, string>[]; needs?: string[]; error?: string };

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

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
        {label}
      </Typography>
      {children}
    </Box>
  );
}

/**
 * Find by picture, live: 1. the model that thinks describes your picture and writes searches (you
 * can change them); 2. you choose where to look for pictures, the model that sees, how many at
 * once, how many in all and from what score one is kept; 3. Walaa Images shows the pictures of
 * each search like a small browser and looks at them in turn: segmented, compared (each thing
 * too), kept or dimmed; your Chrome can then read the kept pages; then the list and the map.
 */
export default function LiveSearch({
  id,
  box = null,
  slot = null,
  onDone,
}: {
  id: string;
  /** where the live card goes (a full-width row of the page); else under the settings */
  slot?: HTMLElement | null;
  /** the part of the picture you picked: what is described, searched for and compared */
  box?: number[] | null;
  onDone: (findId: string) => void;
}) {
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
  const [sources, setSources] = useState<string[]>(["walaa"]);
  const [atOnce, setAtOnce] = useState(3);
  const [tries, setTries] = useState(24);
  const [close, setClose] = useState(83);
  const closeMoved = useRef(false); // you moved the slider: the kind no longer changes it
  const [parts, setParts] = useState(true);
  const [pages, setPages] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [agreed, setAgreed] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [groups, setGroups] = useState<PictureImageGroup[]>([]);
  const [tiles, setTiles] = useState<Record<string, Tile>>({});
  const [tab, setTab] = useState(0);
  const [lens, setLens] = useState<PictureImage | null>(null);
  const [checked, setChecked] = useState(0);
  const [total, setTotal] = useState(0);
  const [notice, setNotice] = useState("");
  const [rounds, setRounds] = useState(2);
  const [learned, setLearned] = useState<string[]>([]);
  const [result, setResult] = useState<PictureFind | null>(null);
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
    setGroups([]);
    setTiles({});
    setLens(null);
    setAgreed(new Set());
    setSources(["walaa"]);
  }, [id]);
  useEffect(() => {
    if (!closeMoved.current) setClose(closeFor(kind));
  }, [kind]);
  const boxKey = box ? box.map((v) => v.toFixed(3)).join(",") : "";
  useEffect(() => {
    // another part picked: describe and look again for it
    setDescribed(null);
    setGroups([]);
    setTiles({});
    setLens(null);
    setResult(null);
    setLearned([]);
  }, [boxKey]);

  const canPages = !!ext?.id && ext.connected && ext.policy.read;
  const ready = models?.imageSources ?? [];
  const choose = (what: "think" | "see", model: string) => {
    if (CLOUD.has(model) && !agreed.has(`${what}:${model}`)) return setAsk({ what, model });
    if (what === "think") setThink(model);
    else setSee(model);
  };
  const toggleSource = (s: string) => {
    if (sources.includes(s)) return setSources(sources.filter((x) => x !== s));
    if (s === "google" && !agreed.has("google:google")) return setAsk({ what: "google", model: "google" });
    setSources([...sources, s]);
  };

  async function describe() {
    if (!think) return say("Choose a model that thinks: a local vision model (Ollama), or Claude or Gemini in Settings.", true);
    setDescribing(true);
    try {
      const d = await api.describePicture(id, { think, kind, words, send: CLOUD.has(think), box });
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
    const useWalaa = sources.includes("walaa");
    if (useWalaa && !searches.length && !think)
      return say("Choose a model that thinks (it looks at your picture and writes the searches), or add a search.", true);
    if (!sources.length) return say("Choose where to look for pictures.", true);
    stop.current = false;
    setRunning(true);
    setNotice("");
    setGroups([]);
    setLens(null);
    setTab(0);
    setChecked(0);
    setTotal(0);
    setResult(null);
    setLearned([]);
    const T: Record<string, Tile> = {};
    const G: PictureImageGroup[] = [];
    const put = (p: PictureImage, t: Tile) => {
      T[tileKey(p)] = t;
      setTiles({ ...T });
    };
    setTiles({});
    let done = 0;
    let keepAt = close / 100; // may follow the kind the model sees (until you move the slider)
    let all: PictureImage[] = [];

    // the pictures of some searches, at once: as many as you chose, spread over them, none twice
    async function fetchRound(qs: string[], from: string[]) {
      const n = (from.includes("walaa") ? qs.length : 0) + (from.includes("google") ? 1 : 0);
      const per = Math.max(1, Math.min(40, Math.ceil(tries / Math.max(1, n)) + 2));
      const found = await api.pictureImages(id, {
        searches: qs,
        sources: from,
        perSearch: per,
        send: from.includes("google"),
        box,
      });
      let left = tries;
      const fresh = found.map((g) => {
        const images = g.images.filter((p) => !T[tileKey(p)]).slice(0, Math.max(0, left));
        left -= images.length;
        return { ...g, images };
      });
      for (const p of fresh.flatMap((g) => g.images)) T[tileKey(p)] = { state: "queued" };
      setTiles({ ...T });
      const first = G.length;
      G.push(...fresh);
      setGroups([...G]);
      all = G.flatMap((g) => g.images);
      setTotal(all.length);
      return first;
    }

    // each search's pictures, a few at a time: segmented, compared, kept or dimmed
    async function scan(from: number) {
      for (let gi = from; gi < G.length && !stop.current; gi++) {
        const list = G[gi].images;
        if (!list.length) continue;
        setTab(gi);
        for (let i = 0; i < list.length && !stop.current; i += atOnce) {
          const batch = list.slice(i, i + atOnce);
          batch.forEach((p) => put(p, { state: "looking" }));
          setLens(batch[0]);
          await Promise.all(
            batch.map(async (p) => {
              let check: PictureChecked;
              try {
                check = await api.pictureCheck(id, {
                  url: p.url,
                  image: p.image,
                  thumb: p.thumb,
                  see,
                  engine: "auto",
                  parts,
                  box,
                });
              } catch (err) {
                check = { score: null, objects: [], image: "", why: friendlyError(messageOf(err)) };
              }
              const kept = typeof check.score === "number" && check.score >= keepAt;
              put(p, { state: check.score === null ? "failed" : kept ? "kept" : "dropped", check });
              setLens(p);
              setChecked(++done);
            }),
          );
          if (!stop.current) await new Promise((r) => setTimeout(r, PAUSE_MS));
        }
      }
    }
    const keptNow = () =>
      all
        .filter((p) => T[tileKey(p)]?.state === "kept")
        .sort((a, b) => (T[tileKey(b)].check?.score ?? 0) - (T[tileKey(a)].check?.score ?? 0));

    try {
      // round 1: your searches (and Google, with your yes)
      // your picture first: the model that thinks looks at it and writes searches, added to your words
      let qs = [...searches];
      if (useWalaa && think && !described) {
        setLearned(["Round 1: the model is looking at your picture to write the searches…"]);
        try {
          const d = await api.describePicture(id, { think, kind, words, send: CLOUD.has(think), box });
          setDescribed(d);
          if (kind === "auto" && d.kind) {
            setKind(d.kind);
            if (!closeMoved.current) keepAt = closeFor(d.kind) / 100;
          }
          qs = [...qs, ...d.searches.filter((x) => !qs.some((y) => y.toLowerCase() === x.toLowerCase()))].slice(0, 8);
          setSearches(qs);
          setLearned([`Round 1: it sees ${d.summary || "your picture"} → ${d.searches.map((x) => `“${x}”`).join(", ")}`]);
        } catch (err) {
          setLearned([]);
          if (!qs.length) throw err;
          setNotice(
            `The model couldn't look at your picture (${friendlyError(messageOf(err))}): searching with your words only.`,
          );
        }
      }
      await scan(await fetchRound(qs, sources));
      if (!all.length) setNotice("No pictures were found for these searches: change them, or look with another source.");

      // more rounds: learn from the kept pictures, search better, look again
      const tried = [...qs];
      for (let n = 2; n <= rounds && !stop.current && useWalaa; n++) {
        // the kept pictures; when none reached your score, the closest ones (as Classic does)
        let kept = keptNow();
        const fromClosest = !kept.length;
        if (fromClosest)
          kept = all
            .filter((p) => typeof T[tileKey(p)]?.check?.score === "number")
            .sort((a, b) => (T[tileKey(b)].check?.score ?? 0) - (T[tileKey(a)].check?.score ?? 0))
            .slice(0, 4);
        if (!kept.length) {
          setLearned((l) => [...l, `Round ${n}: no pictures to learn from, so it stopped.`]);
          break;
        }
        setLearned((l) => [...l, `Round ${n}: learning from the ${kept.length} ${fromClosest ? "closest" : "kept"} pictures…`]);
        const got = await api.pictureLearn(id, {
          think,
          titles: kept.slice(0, 8).map((p) => T[tileKey(p)].check?.page?.title || p.title),
          tried,
          words,
          send: CLOUD.has(think),
          box,
        });
        const line = got.searches.length
          ? `Round ${n}: ${got.learned || "new searches"} → ${got.searches.map((q) => `“${q}”`).join(", ")}`
          : `Round ${n}: nothing new to search for, so it stopped.`;
        setLearned((l) => [...l.slice(0, -1), line]);
        if (!got.searches.length) break;
        tried.push(...got.searches);
        await scan(await fetchRound(got.searches, ["walaa"]));
      }

      // the kept pictures' pages, read in your Chrome (real photo, price, stock)
      const kept = keptNow();
      if (pages && canPages && ext?.id && kept.length && !stop.current) {
        for (let i = 0; i < kept.length && !stop.current; i += atOnce) {
          const batch = kept.slice(i, i + atOnce);
          batch.forEach((p) => put(p, { ...T[tileKey(p)], reading: true }));
          let read: Record<string, Record<string, string>> = {};
          try {
            const r = await toExtension<Visit>(ext.id, { kind: "walaa-visit", urls: batch.map((p) => p.url) });
            if (r?.needs?.length) {
              await toExtension(ext.id, { kind: "walaa-allow", hosts: r.needs }).catch(() => {});
              setNotice(
                `Chrome asks you to allow ${r.needs.length} site(s) in the tab that opened. Those pages weren't read this time.`,
              );
            } else if (r && !r.ok && r.error) setNotice(r.error);
            read = Object.fromEntries((r?.pages ?? []).filter((x) => x.url && !x.error).map((x) => [x.url, x]));
          } catch (e) {
            setNotice(`Your Chrome couldn't open the pages (${messageOf(e)}).`);
          }
          await Promise.all(
            batch.map(async (p) => {
              const before = T[tileKey(p)];
              const page = read[p.url];
              if (!page) return put(p, { ...before, reading: false });
              try {
                const again = await api.pictureCheck(id, {
                  url: p.url,
                  image: p.image,
                  thumb: p.thumb,
                  page,
                  see,
                  engine: "auto",
                  parts,
                  box,
                });
                const better = (again.score ?? -1) >= (before.check?.score ?? -1);
                put(p, { state: "kept", reading: false, check: better ? again : { ...before.check!, page: again.page } });
              } catch {
                put(p, { ...before, reading: false });
              }
            }),
          );
        }
      }

      // the list, closest first, and the map: shown in the card, and saved
      const items = all
        .filter((p) => T[tileKey(p)]?.check && T[tileKey(p)].state !== "failed")
        .map((p) => {
          const c = T[tileKey(p)].check!;
          return {
            title: c.page?.title || p.title || p.host,
            url: p.url,
            image: c.image || p.image,
            description: p.source === "google" ? "found by Google Cloud Vision" : `${p.host} · ${p.query}`,
            query: p.query,
            score: c.score,
            objects: c.objects,
            price: c.page?.price,
            currency: c.page?.currency,
            stock: c.page?.stock,
            brand: c.page?.brand,
            read: !!c.page,
          };
        });
      if (!items.length) return;
      const f = await api.pictureFinish(
        id,
        {
          words,
          kind,
          think,
          see,
          atOnce,
          tries,
          close: Math.round(keepAt * 100),
          searches: tried,
          pages,
          sources,
          box,
          summary: described?.summary ?? "",
        },
        items,
      );
      setResult(f);
      setTab(G.length); // the "All pictures" tab
      onDone(f.id);
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setRunning(false);
    }
  }

  const cloudSee = CLOUD.has(see);
  const live = (
    <Stack spacing={1.5}>
      {learned.length > 0 && (
        <Stack spacing={0.5}>
          {learned.map((l, i) => (
            <Typography key={i} variant="body2" dir="auto" color="text.secondary">
              {l}
            </Typography>
          ))}
        </Stack>
      )}
      {notice && (
        <Alert severity="info" onClose={() => setNotice("")}>
          {notice}
        </Alert>
      )}
      {(running || groups.length > 0) && (
        <ImageFinder
          groups={groups}
          tiles={tiles}
          tab={tab}
          onTab={setTab}
          close={close / 100}
          running={running}
          checked={checked}
          total={total}
          lens={lens}
          onLens={setLens}
          found={result}
        />
      )}
    </Stack>
  );
  return (
    <Stack spacing={2.5}>
      <Step n={1} title={box ? "Understand the part you picked" : "Understand the picture"} done={!!described}>
        <Stack spacing={1.5}>
          <ToggleButtonGroup size="small" exclusive value={kind} onChange={(_, v) => v && setKind(v)} aria-label="What it is">
            {(models?.kinds ?? Object.keys(KIND_LABEL)).map((k) => (
              <ToggleButton key={k} value={k} sx={{ px: 1.5, textTransform: "none" }}>
                {KIND_LABEL[k] ?? k}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Stack direction="row" sx={{ gap: 1.5, flexWrap: "wrap", alignItems: "flex-start" }}>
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
              sx={{ mt: 0.25 }}
            >
              {described ? "Describe again" : "Describe it"}
            </Button>
          </Stack>
          {
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: "action.hover", borderStyle: "dashed" }}>
              {described && (
                <Typography variant="body2" dir="auto" sx={{ mb: 1 }}>
                  <b>{KIND_LABEL[described.kind] ?? described.kind}:</b> {described.summary}
                </Typography>
              )}
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.75 }}>
                {described || searches.length
                  ? "Each search gets its own tab of pictures:"
                  : "The model writes the searches, or type your own:"}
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
          }
        </Stack>
      </Step>

      <Step n={2} title="Find the pictures and look at each one">
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
          <Labelled label="Where to look for pictures">
            <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
              {["walaa", "google"].map((s) => (
                <Chip
                  key={s}
                  label={SOURCE_LABEL[s]}
                  color={sources.includes(s) ? "primary" : "default"}
                  variant={sources.includes(s) ? "filled" : "outlined"}
                  disabled={!ready.includes(s) || running}
                  onClick={() => toggleSource(s)}
                />
              ))}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {!ready.includes("walaa")
                ? "Walaa search needs a search engine in Settings → AI (SearXNG or Brave)."
                : !ready.includes("google")
                  ? "Google needs a Cloud Vision key in Tools → Image search."
                  : "Walaa search sends only words; Google gets your picture."}
            </Typography>
          </Labelled>
          <TextField
            select
            size="small"
            label="Model that sees (segments each picture)"
            value={see}
            onChange={(e) => choose("see", e.target.value)}
          >
            <MenuItem value="">{SEE[""]}</MenuItem>
            {(models?.see ?? []).map((m) => (
              <MenuItem key={m} value={m}>
                {SEE[m] ?? m}
              </MenuItem>
            ))}
          </TextField>
          <Labelled label="Pictures looked at together (what your PC handles in real time)">
            <ToggleButtonGroup
              size="small"
              exclusive
              value={atOnce}
              onChange={(_, v) => v && setAtOnce(v)}
              aria-label="Pictures at once"
            >
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <ToggleButton key={n} value={n} sx={{ px: 1.5 }}>
                  {n}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Labelled>
          <Labelled label="Pictures to look at, each round">
            <Stack direction="row" sx={{ gap: 1, alignItems: "center" }}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={[12, 24, 48, 96].includes(tries) ? tries : null}
                onChange={(_, v) => v && setTries(v)}
                aria-label="Pictures in all"
              >
                {[12, 24, 48, 96].map((n) => (
                  <ToggleButton key={n} value={n} sx={{ px: 1.5 }}>
                    {n}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <TextField
                size="small"
                type="number"
                value={tries}
                onChange={(e) => setTries(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                slotProps={{ htmlInput: { min: 1, max: 200, "aria-label": "Any number of pictures" } }}
                sx={{ width: 84 }}
              />
            </Stack>
          </Labelled>
          <Labelled label="Rounds (each round learns from the kept pictures and searches better)">
            <ToggleButtonGroup size="small" exclusive value={rounds} onChange={(_, v) => v && setRounds(v)} aria-label="Rounds">
              {[1, 2, 3].map((n) => (
                <ToggleButton key={n} value={n} sx={{ px: 1.75 }}>
                  {n}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Labelled>
          <Labelled label={`Keep a picture from ${close}% alike`}>
            <Slider
              size="small"
              min={60}
              max={99}
              value={close}
              onChange={(_, v) => {
                closeMoved.current = true;
                setClose(v as number);
              }}
              aria-label="Keep from"
            />
          </Labelled>
          <Stack>
            <FormControlLabel
              control={<Switch checked={parts && !!see} disabled={!see} onChange={(e) => setParts(e.target.checked)} />}
              label={<Typography variant="body2">Compare each thing in a picture too</Typography>}
            />
            <FormControlLabel
              control={<Switch checked={pages && canPages} disabled={!canPages} onChange={(e) => setPages(e.target.checked)} />}
              label={
                <Typography variant="body2">
                  Then read the kept pages in my Chrome{" "}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {canPages
                      ? "· price and stock"
                      : ext?.policy && !ext.policy.read
                        ? "· reading pages is off in Tools → Sites & extension"
                        : "· needs the Walaa extension 0.8.0 or later"}
                  </Typography>
                </Typography>
              }
            />
          </Stack>
        </Box>
        <Stack direction="row" sx={{ gap: 1.5, mt: 1.5, alignItems: "center", flexWrap: "wrap" }}>
          {!running ? (
            <Button
              variant="contained"
              size="large"
              startIcon={<PlayArrowRounded />}
              disabled={!sources.length || (sources.includes("walaa") && !searches.length && !think)}
              onClick={() => void run()}
              sx={{ px: 4, borderRadius: 6 }}
            >
              Start
            </Button>
          ) : (
            <Button variant="outlined" color="inherit" startIcon={<StopRounded />} onClick={() => (stop.current = true)}>
              Stop and show what's kept
            </Button>
          )}
          <Typography variant="caption" color="text.secondary">
            {sources.includes("walaa") && !searches.length && !think
              ? "Choose a model that thinks, or add a search."
              : `${!described && think && sources.includes("walaa") ? "The model looks at your picture first and writes the searches. " : ""}Every picture found is compared with yours by how it looks (CLIP), not by its words: ${tries} pictures, ${atOnce} at a time${see ? `, segmented by ${(SEE[see] ?? see).split(" (")[0]}` : ""}${cloudSee ? " (the found pictures are sent)" : ""}.`}
          </Typography>
        </Stack>
      </Step>

      {slot ? createPortal(live, slot) : live}

      <Dialog open={!!ask} onClose={() => setAsk(null)}>
        <DialogTitle>
          {ask?.what === "google"
            ? "Send your picture to Google?"
            : `${ask?.what === "think" ? "Send your picture" : "Send the found pictures"} to ${ask?.model === "claude" ? "Claude" : "Gemini"}?`}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {ask?.what === "google"
              ? "Google Cloud Vision gets this picture with your key and finds the same picture, parts of it and look-alikes on the web."
              : ask?.what === "think"
                ? `To describe it, ${ask?.model === "claude" ? "Anthropic" : "Google"} gets this picture with your key, each time you press Describe.`
                : `To find the things in each picture found, ${ask?.model === "claude" ? "Anthropic" : "Google"} gets those pictures (already on the web; never yours).`}{" "}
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
              else if (ask.what === "see") setSee(ask.model);
              else setSources([...sources, "google"]);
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
