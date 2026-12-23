import AddPhotoAlternateOutlined from "@mui/icons-material/AddPhotoAlternateOutlined";
import BubbleChartOutlined from "@mui/icons-material/BubbleChartOutlined";
import CenterFocusStrongOutlined from "@mui/icons-material/CenterFocusStrongOutlined";
import CloseOutlined from "@mui/icons-material/CloseOutlined";
import DeleteOutlined from "@mui/icons-material/DeleteOutlined";
import GridViewOutlined from "@mui/icons-material/GridViewOutlined";
import VerifiedOutlined from "@mui/icons-material/VerifiedOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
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
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router";
import {
  api,
  type FindJob,
  type GivenPicture,
  type FindPictureReady,
  type PictureFind,
  type PictureHit,
  type PictureObject,
} from "../../api";
import { messageOf, useNotify } from "../../notify";
import { friendlyError, plural, when } from "../../words";
import LiveSearch from "./LiveSearch";
import Rounds from "./Rounds";
import Screens from "./Screens";
import SimilarityMap from "./SimilarityMap";
import Things from "./Things";

const MAX_BYTES = 10_000_000;
const MATCH: Record<string, string> = {
  same: "the same picture",
  part: "part of it",
  page: "a page with it",
  like: "looks like it",
  web: "web",
  "web picture": "web picture",
};
type Box4 = [number, number, number, number];
const FINDERS: Record<string, string> = {
  onnx: "ONNX (fast, exact boxes)",
  ultralytics: "YOLO (Ultralytics)",
  ollama: "Local model (Ollama: names each thing)",
  claude: "Claude (the picture goes to Anthropic)",
};

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const shown = (img: string) => (img.startsWith("https://") || img.startsWith("/") ? img : "");
const linkOf = (h: PictureHit) => (h.url?.startsWith("http") ? h.url : h.where === "folder" ? h.image : "");

function readFile(f: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error("That file couldn't be read."));
    r.readAsDataURL(f);
  });
}

/** The picture, its things (boxes) and the part you draw or pick. */
function Picker({
  given,
  objects,
  box,
  onBox,
}: {
  given: GivenPicture;
  objects: PictureObject[];
  box: Box4 | null;
  onBox: (b: Box4 | null) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; to: [number, number] } | null>(null);
  const at = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ] as [number, number];
  };
  const shownBox: Box4 | null = drag
    ? [Math.min(drag.x, drag.to[0]), Math.min(drag.y, drag.to[1]), Math.max(drag.x, drag.to[0]), Math.max(drag.y, drag.to[1])]
    : box;
  const pct = (b: Box4) => ({
    left: `${b[0] * 100}%`,
    top: `${b[1] * 100}%`,
    width: `${(b[2] - b[0]) * 100}%`,
    height: `${(b[3] - b[1]) * 100}%`,
  });
  return (
    <Box
      sx={{
        position: "relative",
        display: "inline-block",
        maxWidth: "100%",
        lineHeight: 0,
        userSelect: "none",
        overflow: "hidden", // the shade around the box stays on the picture
        borderRadius: 1.5,
      }}
    >
      <Box
        component="img"
        src={given.image}
        alt="The picture to look for"
        draggable={false}
        sx={{ maxWidth: "100%", maxHeight: 380, borderRadius: 1.5, display: "block" }}
      />
      <Box
        ref={area}
        aria-label="Draw a box around the thing to look for"
        sx={{ position: "absolute", inset: 0, cursor: "crosshair", touchAction: "none" }}
        onPointerDown={(e) => {
          const [x, y] = at(e);
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          setDrag({ x, y, to: [x, y] });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, to: at(e) })}
        onPointerUp={() => {
          if (shownBox && shownBox[2] - shownBox[0] > 0.03 && shownBox[3] - shownBox[1] > 0.03) onBox(shownBox);
          setDrag(null);
        }}
      >
        {shownBox && (
          <Box
            sx={{
              position: "absolute",
              ...pct(shownBox),
              border: "2px solid",
              borderColor: "primary.main",
              boxShadow: "0 0 0 9999px rgba(0,0,0,.45)",
              borderRadius: 1,
              pointerEvents: "none",
            }}
          />
        )}
        {!drag &&
          objects.map((o, i) => {
            const on = box && box.every((v, k) => Math.abs(v - o.box[k]) < 1e-4);
            return (
              <Tooltip key={i} title={`Look for this ${o.label}`}>
                <Box
                  role="button"
                  aria-label={`Look for the ${o.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onBox(on ? null : o.box)}
                  sx={{
                    position: "absolute",
                    ...pct(o.box),
                    border: "2px dashed",
                    borderColor: on ? "primary.main" : "rgba(255,255,255,.9)",
                    borderRadius: 1,
                    cursor: "pointer",
                    "&:hover": { bgcolor: "rgba(109,93,252,.18)" },
                  }}
                >
                  <Box
                    component="span"
                    sx={{
                      position: "absolute",
                      top: -1,
                      left: -1,
                      px: 0.75,
                      lineHeight: 1.6,
                      fontSize: 12,
                      bgcolor: on ? "primary.main" : "rgba(0,0,0,.65)",
                      color: "#fff",
                      borderRadius: "4px 0 4px 0",
                    }}
                  >
                    {o.label}
                  </Box>
                </Box>
              </Tooltip>
            );
          })}
      </Box>
    </Box>
  );
}

const STOCK: Record<string, ["success" | "error" | "warning", string]> = {
  "in stock": ["success", "In stock"],
  "out of stock": ["error", "Out of stock"],
  preorder: ["warning", "Pre-order"],
};

const money = (h: PictureHit) =>
  typeof h.price === "number"
    ? `${h.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}${h.currency ? ` ${h.currency}` : ""}`
    : "";

function Hit({ h, close = 0.83 }: { h: PictureHit; close?: number }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [h.image]); // the page's real photo replaced the thumbnail
  const pic = !broken && shown(h.image);
  const link = linkOf(h);
  const source = h.where === "folder" ? "your folder" : (MATCH[h.match ?? ""] ?? h.where);
  return (
    <Paper
      variant="outlined"
      component={link ? "a" : "div"}
      {...(link ? { href: link, target: "_blank", rel: "noopener noreferrer" } : {})}
      sx={{
        overflow: "hidden",
        animation: "walaaIn .35s ease-out",
        "@keyframes walaaIn": { from: { opacity: 0, transform: "scale(.96)" }, to: { opacity: 1, transform: "none" } },
        textDecoration: "none",
        color: "inherit",
        display: "flex",
        flexDirection: "column",
        transition: "transform .15s, box-shadow .15s",
        "&:hover": { transform: "translateY(-2px)", boxShadow: 3 },
      }}
    >
      <Box sx={{ position: "relative", height: 150, bgcolor: "action.hover", display: "grid", placeItems: "center" }}>
        {pic ? (
          <Box
            component="img"
            src={pic}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            sx={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <Typography color="text.secondary" variant="body2">
            no picture
          </Typography>
        )}
        {typeof h.score === "number" && (
          <Chip
            size="small"
            label={`${Math.round(Math.max(0, Math.min(1, h.score)) * 100)}% alike`}
            color={h.score >= close ? "success" : h.score >= close - 0.12 ? "primary" : "default"}
            sx={{ position: "absolute", top: 8, right: 8, fontWeight: 600, backdropFilter: "blur(4px)" }}
          />
        )}
      </Box>
      <Box sx={{ p: 1.25, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap dir="auto" title={h.title}>
          {h.title || host(h.url) || "Picture"}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="div">
          {source}
          {h.round ? ` · round ${h.round}` : ""}
          {h.url ? ` · ${host(h.url)}` : h.path ? ` · ${h.path}` : ""}
        </Typography>
        {(h.read || h.brand) && (
          <Stack direction="row" sx={{ gap: 0.5, alignItems: "center", flexWrap: "wrap", mt: 0.75 }}>
            {money(h) && (
              <Tooltip title={h.priceByAI ? "The page had no product data, so the AI read this from its text" : ""}>
                <Typography variant="body2" sx={{ fontWeight: 700, mr: 0.5 }}>
                  {money(h)}
                  {h.priceByAI && (
                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                      (AI)
                    </Typography>
                  )}
                </Typography>
              </Tooltip>
            )}
            {h.stock && STOCK[h.stock] && (
              <Chip size="small" variant="outlined" color={STOCK[h.stock][0]} label={STOCK[h.stock][1]} />
            )}
            {h.brand && <Chip size="small" variant="outlined" label={h.brand} dir="auto" />}
            {h.photoChecked && (
              <Tooltip title="Walaa opened the page and compared its real photo with yours">
                <VerifiedOutlined fontSize="small" color="primary" aria-label="Photo checked on the page" />
              </Tooltip>
            )}
          </Stack>
        )}
      </Box>
    </Paper>
  );
}

export default function ByPicture() {
  const say = useNotify();
  const [params, setParams] = useSearchParams();
  const openId = params.get("picture");
  const [eng, setEng] = useState<FindPictureReady | null>(null);
  const [given, setGiven] = useState<GivenPicture | null>(null);
  const [taking, setTaking] = useState(false);
  const [url, setUrl] = useState("");
  const [path, setPath] = useState("");
  const [objects, setObjects] = useState<PictureObject[]>([]);
  const [finding, setFinding] = useState(false);
  const [box, setBox] = useState<Box4 | null>(null);
  const [words, setWords] = useState("");
  const [folders, setFolders] = useState<string[]>([]);
  const [web, setWeb] = useState(true);
  const [google, setGoogle] = useState(false);
  const [deep, setDeep] = useState(true);
  const [rounds, setRounds] = useState(2);
  const [only, setOnly] = useState<string | null>(null);
  const [everything, setEverything] = useState(false);
  const [onlyThing, setOnlyThing] = useState<number | null>(null);
  const [read, setRead] = useState(true);
  const [readCount, setReadCount] = useState(6);
  const [watch, setWatch] = useState(true);
  const [inWindow, setInWindow] = useState(false);
  const [order, setOrder] = useState<"alike" | "price">("alike");
  const [inStock, setInStock] = useState(false);
  const [engine, setEngine] = useState("auto");
  const [askGoogle, setAskGoogle] = useState(false);
  const [finder, setFinder] = useState("auto");
  const [askClaude, setAskClaude] = useState<"finder" | "see" | null>(null);
  const [seeWith, setSeeWith] = useState("auto");
  const [closeAt, setCloseAt] = useState(83);
  const [onlyClose, setOnlyClose] = useState(false);
  const [job, setJob] = useState<FindJob | null>(null);
  const [found, setFound] = useState<PictureFind | null>(null);
  const [view, setView] = useState<"grid" | "map">("grid");
  const [past, setPast] = useState<{ id: string; at: string; summary: string; count: number }[]>([]);
  const [drop, setDrop] = useState(false);
  const [mode, setMode] = useState<"live" | "classic">("live");
  const [liveOwn, setLiveOwn] = useState("");
  const [liveSlot, setLiveSlot] = useState<HTMLDivElement | null>(null); // the live card's full-width row // a live search shows its own pictures and map in its card
  const fileInput = useRef<HTMLInputElement>(null);

  const loadPast = useCallback(
    () =>
      api
        .pictureSearches()
        .then(setPast)
        .catch(() => {}),
    [],
  );

  useEffect(() => {
    api
      .findPictureReady()
      .then((e) => {
        setEng(e);
        setWeb(e.webSearch);
      })
      .catch(() => {});
    void loadPast();
    api
      .findJobs()
      .then((jobs) => {
        const running = jobs.find((j) => j.status === "running" && j.request.picture);
        if (running) setJob(running);
      })
      .catch(() => {});
  }, [loadPast]);

  // An opened search: its result, and its picture ready for another try.
  useEffect(() => {
    if (!openId) return setFound(null);
    api
      .pictureFind(openId)
      .then((f) => {
        setFound(f);
        setOnly(null);
        setOnlyThing(null);
        setEverything(!!f.request.everything);
        setGiven({
          id: f.id,
          width: f.picture.width,
          height: f.picture.height,
          image: `/finds/picture/${f.id}/image`,
          name: f.picture.name ?? "",
          from: "upload",
        });
        setBox((f.request.box as Box4 | null) ?? null);
        setWords(f.request.words ?? "");
        setFinder("auto");
        setSeeWith("auto");
        setOnlyClose(false);
        if (f.request.close) setCloseAt(f.request.close);
      })
      .catch((err) => say(friendlyError(messageOf(err)), true));
  }, [openId, say]);

  // Follow the running search, then open what it found.
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const timer = window.setTimeout(() => {
      api
        .findJob(job.id)
        .then((j) => {
          if (j.status === "running") return setJob(j);
          setJob(null);
          if (j.status === "done" && j.findId) {
            void loadPast();
            setParams({ by: "picture", picture: j.findId });
          } else say(friendlyError(j.error ?? "The search didn't work."), true);
        })
        .catch(() => setJob(null));
    }, 600);
    return () => window.clearTimeout(timer);
  }, [job, loadPast, say, setParams]);

  async function take(body: Parameters<typeof api.takePicture>[0]) {
    setTaking(true);
    try {
      const g = await api.takePicture(body);
      setGiven(g);
      setObjects([]);
      setFinder("auto"); // Claude is asked again for each picture
      setBox(null);
      setFound(null);
      if (openId) setParams({ by: "picture" });
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setTaking(false);
    }
  }

  async function takeFile(f: File | undefined) {
    if (!f) return;
    if (!f.type.startsWith("image/")) return say("That isn't a picture.", true);
    if (f.size > MAX_BYTES) return say("That picture is bigger than 10 MB.", true);
    await take({ upload: await readFile(f), name: f.name });
  }

  // A picture from Walaa search ("Find look-alikes"): taken from its address.
  const fromUrl = params.get("url");
  useEffect(() => {
    if (!fromUrl?.startsWith("https://")) return;
    setParams({ by: "picture" }, { replace: true });
    void take({ url: fromUrl });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per address given
  }, [fromUrl]);

  // A picture pasted anywhere on the page (Ctrl+V) is taken too.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (f) {
        e.preventDefault();
        void takeFile(f);
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  });

  async function findThings() {
    if (!given) return;
    setFinding(true);
    try {
      const got = await api.pictureObjects(given.id, finder);
      setObjects(got);
      if (!got.length) say("Walaa didn't find separate things in it: draw a box around what you want.");
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    } finally {
      setFinding(false);
    }
  }

  async function search(sendToGoogle = google) {
    if (!given || job) return;
    if (sendToGoogle && !askGoogle) return setAskGoogle(true); // the picture leaves this PC: ask first
    setAskGoogle(false);
    if (!folders.length && !web && !sendToGoogle) return say("Choose where to look: your folders, the web or Google.", true);
    try {
      setFound(null);
      setJob(
        await api.startPictureSearch(given.id, {
          words,
          box,
          folders,
          web,
          deep: web && deep,
          rounds,
          read: (web || sendToGoogle) && read,
          readCount,
          watch: read && watch,
          window: read && watch && inWindow,
          everything: web && everything && !box,
          finder,
          seeWith,
          close: closeAt,
          google: sendToGoogle,
          engine,
          count: 16,
        }),
      );
    } catch (err) {
      say(friendlyError(messageOf(err)), true);
    }
  }

  const ready = !!eng?.vectors.length;
  // The price bar is for products: only when a page said a price or whether it is in stock.
  const products = !!found?.results.some((h) => typeof h.price === "number" || !!h.stock);
  const scored = !!found?.results.some((h) => typeof h.score === "number");
  const toggle = (name: string) => setFolders(folders.includes(name) ? folders.filter((f) => f !== name) : [...folders, name]);

  return (
    <Stack spacing={2.5}>
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        {!given ? (
          <Box
            onDragOver={(e) => {
              e.preventDefault();
              setDrop(true);
            }}
            onDragLeave={() => setDrop(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrop(false);
              void takeFile(e.dataTransfer.files[0]);
            }}
            onClick={() => fileInput.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileInput.current?.click()}
            sx={{
              border: "2px dashed",
              borderColor: drop ? "primary.main" : "divider",
              bgcolor: drop ? "action.selected" : "action.hover",
              borderRadius: 2,
              p: 4,
              textAlign: "center",
              cursor: "pointer",
              transition: "all .15s",
              "&:hover": { borderColor: "primary.main" },
            }}
          >
            {taking ? <CircularProgress size={36} /> : <AddPhotoAlternateOutlined sx={{ fontSize: 44, color: "primary.main" }} />}
            <Typography sx={{ fontWeight: 600, mt: 1 }}>Drop a picture here, paste it (Ctrl+V) or click to choose</Typography>
            <Typography variant="body2" color="text.secondary">
              A product, a plant, a place, a part… JPG, PNG, WEBP or GIF up to 10 MB.
            </Typography>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => void takeFile(e.target.files?.[0])}
            />
          </Box>
        ) : (
          <Box sx={{ display: "grid", gap: 2.5, gridTemplateColumns: { xs: "minmax(0,1fr)", md: "auto minmax(0,1fr)" } }}>
            <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
              <Picker given={given} objects={objects} box={box} onBox={setBox} />
              <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
                <TextField
                  select
                  size="small"
                  label="Find things with"
                  value={finder}
                  onChange={(e) => (e.target.value === "claude" ? setAskClaude("finder") : setFinder(e.target.value))}
                  sx={{ minWidth: 170 }}
                  disabled={!eng?.objects.length}
                >
                  <MenuItem value="auto">auto (on this PC)</MenuItem>
                  {(eng?.objects ?? []).map((n) => (
                    <MenuItem key={n} value={n}>
                      {FINDERS[n] ?? n}
                    </MenuItem>
                  ))}
                </TextField>
                <Button
                  size="small"
                  startIcon={finding ? <CircularProgress size={14} /> : <CenterFocusStrongOutlined />}
                  disabled={finding || !eng?.objects.length}
                  onClick={() => void findThings()}
                >
                  Find things in it
                </Button>
                {box && (
                  <Button size="small" onClick={() => setBox(null)}>
                    Use the whole picture
                  </Button>
                )}
                <Button
                  size="small"
                  color="inherit"
                  startIcon={<CloseOutlined />}
                  onClick={() => {
                    setGiven(null);
                    setFound(null);
                    setParams({ by: "picture" });
                  }}
                >
                  Another picture
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 380 }}>
                {box
                  ? "Walaa looks for the part in the box."
                  : everything && web
                    ? "Walaa finds each thing in it and searches for each, side by side."
                    : "Draw a box to look for one thing in it, or press “Find things in it”."}
              </Typography>
            </Stack>
            <Stack spacing={1.75} sx={{ minWidth: 0 }}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={mode}
                onChange={(_, v) => v && setMode(v)}
                aria-label="How to search"
                sx={{ alignSelf: "flex-start" }}
              >
                <ToggleButton value="live" sx={{ px: 2, textTransform: "none" }}>
                  Live search
                </ToggleButton>
                <ToggleButton value="classic" sx={{ px: 2, textTransform: "none" }}>
                  Classic (folders, Google, deep)
                </ToggleButton>
              </ToggleButtonGroup>
              {mode === "live" ? (
                <LiveSearch
                  id={given.id}
                  box={box}
                  slot={liveSlot}
                  onDone={(findId) => {
                    setLiveOwn(findId);
                    void loadPast();
                    setParams({ by: "picture", picture: findId });
                  }}
                />
              ) : (
                <>
                  <TextField
                    size="small"
                    label="Add words (optional)"
                    placeholder="e.g. but in red, under 500 DH, the same brand…"
                    value={words}
                    onChange={(e) => setWords(e.target.value)}
                    slotProps={{ htmlInput: { maxLength: 300, dir: "auto" } }}
                  />
                  <Box>
                    <Typography variant="overline" color="text.secondary">
                      Where to look
                    </Typography>
                    <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mt: 0.5 }}>
                      {(eng?.folders ?? []).map((name) => (
                        <Chip
                          key={name}
                          label={`📁 ${name}`}
                          color={folders.includes(name) ? "primary" : "default"}
                          variant={folders.includes(name) ? "filled" : "outlined"}
                          onClick={() => toggle(name)}
                          disabled={!ready}
                        />
                      ))}
                      {eng && !eng.folders.length && (
                        <Typography variant="body2" color="text.secondary">
                          No folders yet (
                          <Link component={RouterLink} to="/tools">
                            Tools → Files
                          </Link>
                          ).
                        </Typography>
                      )}
                    </Stack>
                    <Stack sx={{ mt: 0.5 }}>
                      <FormControlLabel
                        control={<Checkbox checked={web} disabled={!eng?.webSearch} onChange={(e) => setWeb(e.target.checked)} />}
                        label={
                          <Typography variant="body2">
                            The web, privately{" "}
                            <Typography component="span" variant="caption" color="text.secondary">
                              {eng?.webSearch
                                ? eng.naming
                                  ? "· your local model names it, your search engine finds it"
                                  : "· your words are searched (a local vision model can name it for you)"
                                : "· choose a search engine in Settings → AI"}
                            </Typography>
                          </Typography>
                        }
                      />
                      {web && eng?.webSearch && (
                        <Stack direction="row" sx={{ alignItems: "center", gap: 1, pl: 4, flexWrap: "wrap" }}>
                          <FormControlLabel
                            control={<Switch size="small" checked={deep} onChange={(e) => setDeep(e.target.checked)} />}
                            label={
                              <Typography variant="body2">
                                Think deeper{" "}
                                <Typography component="span" variant="caption" color="text.secondary">
                                  {eng.naming
                                    ? "· plans several searches, then learns from the closest look-alikes"
                                    : "· searches again with the words the closest results share"}
                                </Typography>
                              </Typography>
                            }
                          />
                          {deep && (
                            <ToggleButtonGroup
                              size="small"
                              exclusive
                              value={rounds}
                              onChange={(_, v) => v && setRounds(v)}
                              aria-label="Rounds"
                            >
                              {[2, 3].map((n) => (
                                <ToggleButton key={n} value={n} sx={{ py: 0.25, px: 1.25 }}>
                                  {n} rounds
                                </ToggleButton>
                              ))}
                            </ToggleButtonGroup>
                          )}
                        </Stack>
                      )}
                      {web && eng?.webSearch && (
                        <Stack direction="row" sx={{ alignItems: "center", gap: 1, pl: 4, flexWrap: "wrap" }}>
                          <FormControlLabel
                            control={
                              <Switch
                                size="small"
                                checked={everything && !box}
                                disabled={!!box || !eng.objects.length}
                                onChange={(e) => setEverything(e.target.checked)}
                              />
                            }
                            label={
                              <Typography variant="body2">
                                Every thing at once{" "}
                                <Typography component="span" variant="caption" color="text.secondary">
                                  {!eng.objects.length
                                    ? "· needs a local vision model (Ollama) or ONNX in Tools → Pictures on this PC"
                                    : box
                                      ? "· for the whole picture (you drew a box)"
                                      : "· finds each thing in the picture and searches for each, side by side"}
                                </Typography>
                              </Typography>
                            }
                          />
                        </Stack>
                      )}
                      {(web || google) && (
                        <Stack direction="row" sx={{ alignItems: "center", gap: 1, pl: 4, flexWrap: "wrap" }}>
                          <FormControlLabel
                            control={<Switch size="small" checked={read} onChange={(e) => setRead(e.target.checked)} />}
                            label={
                              <Typography variant="body2">
                                Read the best pages{" "}
                                <Typography component="span" variant="caption" color="text.secondary">
                                  · the real photo, price and stock, in a hidden browser with no cookies
                                </Typography>
                              </Typography>
                            }
                          />
                          {read && (
                            <ToggleButtonGroup
                              size="small"
                              exclusive
                              value={readCount}
                              onChange={(_, v) => v && setReadCount(v)}
                              aria-label="Pages to read"
                            >
                              {[4, 6, 8].map((n) => (
                                <ToggleButton key={n} value={n} sx={{ py: 0.25, px: 1.25 }}>
                                  {n} pages
                                </ToggleButton>
                              ))}
                            </ToggleButtonGroup>
                          )}
                          {read && (
                            <FormControlLabel
                              control={<Switch size="small" checked={watch} onChange={(e) => setWatch(e.target.checked)} />}
                              label={
                                <Tooltip title="Shows here what the browser sees on each page: the product photo, the things in it and how alike it is">
                                  <Typography variant="body2">Watch it work</Typography>
                                </Tooltip>
                              }
                            />
                          )}
                          {read && watch && (
                            <TextField
                              select
                              size="small"
                              label="See the things with"
                              value={seeWith}
                              onChange={(e) => (e.target.value === "claude" ? setAskClaude("see") : setSeeWith(e.target.value))}
                              sx={{ minWidth: 190 }}
                            >
                              <MenuItem value="auto">auto (ONNX or YOLO: fast)</MenuItem>
                              {(eng?.objects ?? []).map((n) => (
                                <MenuItem key={n} value={n}>
                                  {FINDERS[n] ?? n}
                                </MenuItem>
                              ))}
                            </TextField>
                          )}
                          {read && watch && (
                            <FormControlLabel
                              control={
                                <Checkbox size="small" checked={inWindow} onChange={(e) => setInWindow(e.target.checked)} />
                              }
                              label={<Typography variant="body2">also in a window</Typography>}
                            />
                          )}
                        </Stack>
                      )}
                      <FormControlLabel
                        control={
                          <Checkbox checked={google} disabled={!eng?.google} onChange={(e) => setGoogle(e.target.checked)} />
                        }
                        label={
                          <Typography variant="body2">
                            Google Cloud Vision{" "}
                            <Typography component="span" variant="caption" color="text.secondary">
                              {eng?.google
                                ? "· the same picture, parts of it, pages with it (the picture goes to Google)"
                                : "· add your key in Tools → Image search"}
                            </Typography>
                          </Typography>
                        }
                      />
                    </Stack>
                  </Box>
                  <Stack direction="row" sx={{ gap: 2, alignItems: "center", flexWrap: "wrap" }}>
                    <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
                      Close match from <b>{closeAt}%</b>
                    </Typography>
                    <Slider
                      size="small"
                      min={60}
                      max={99}
                      value={closeAt}
                      onChange={(_, v) => setCloseAt(v as number)}
                      aria-label="Close match from, in % alike"
                      sx={{ maxWidth: 220, flex: 1 }}
                    />
                    <Typography variant="caption" color="text.secondary" sx={{ flexBasis: "100%", mt: -1.5 }}>
                      From here a result is close: shown green, kept by “Only close matches”, and what Think deeper learns from.
                    </Typography>
                  </Stack>
                  <Stack direction="row" sx={{ gap: 1.5, alignItems: "center", flexWrap: "wrap" }}>
                    <TextField
                      select
                      size="small"
                      label="Compare pictures with"
                      value={engine}
                      onChange={(e) => setEngine(e.target.value)}
                      sx={{ minWidth: 220 }}
                      disabled={!ready}
                    >
                      <MenuItem value="auto">auto (the best ready one)</MenuItem>
                      {(eng?.vectors ?? []).map((v) => (
                        <MenuItem key={v} value={v}>
                          {v === "onnx" ? "CLIP (ONNX, light)" : "YOLO (Ultralytics)"}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Button variant="contained" size="large" disabled={!!job} onClick={() => void search()} sx={{ px: 4 }}>
                      {job ? "Searching…" : "Search"}
                    </Button>
                  </Stack>
                  {eng && !ready && (
                    <Alert severity="info">
                      {Object.values(eng.whyNot ?? {})[0] ? (
                        <>ONNX isn&apos;t working yet: {Object.values(eng.whyNot ?? {})[0]}. </>
                      ) : null}
                      To find look-alikes and sort by how they look, get ONNX or Ultralytics ready in{" "}
                      <Link component={RouterLink} to="/tools">
                        Tools → Pictures on this PC
                      </Link>
                      . The web and Google still work without it.
                    </Alert>
                  )}
                </>
              )}
            </Stack>
          </Box>
        )}
        {!given && (
          <Box sx={{ display: "grid", gap: 1.5, mt: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
            <Box
              component="form"
              sx={{ display: "flex", gap: 1 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (url.trim()) void take({ url: url.trim() });
              }}
            >
              <TextField
                size="small"
                fullWidth
                label="Or a picture's web address"
                placeholder="https://…/photo.jpg"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <Button type="submit" disabled={taking || !url.trim()}>
                Use
              </Button>
            </Box>
            <Box
              component="form"
              sx={{ display: "flex", gap: 1 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (path.trim()) void take({ path: path.trim() });
              }}
            >
              <TextField
                size="small"
                fullWidth
                label="Or one of your folders' pictures"
                placeholder="pictures/2026/bag.jpg"
                value={path}
                onChange={(e) => setPath(e.target.value)}
              />
              <Button type="submit" disabled={taking || !path.trim()}>
                Use
              </Button>
            </Box>
          </Box>
        )}
      </Paper>

      {given && mode === "live" && <Box ref={setLiveSlot} sx={{ "&:empty": { display: "none" } }} />}

      {job && (
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "minmax(0,1fr)",
              md: job.live?.rounds?.length || job.live?.things?.length ? "minmax(0,1fr) minmax(0,1fr)" : "1fr",
            },
            alignItems: "start",
          }}
        >
          <Paper variant="outlined" sx={{ p: 3, display: "flex", gap: 2, alignItems: "flex-start" }}>
            <CircularProgress size={32} />
            <Box>
              <Typography sx={{ fontWeight: 600 }} dir="auto">
                {job.live?.reading
                  ? "Reading the closest pages: real photos, prices and stock…"
                  : job.live?.comparing
                    ? "Comparing pictures with yours: the closest move up…"
                    : job.live?.query
                      ? `Looking for “${job.live.query}”…`
                      : "Looking for your picture…"}
                {job.live ? ` ${plural(job.live.count, "result")} so far` : ""}
              </Typography>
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
            </Box>
          </Paper>
          {job.live?.rounds && <Rounds rounds={job.live.rounds} running />}
          {job.live?.things && <Things things={job.live.things} results={job.live.results} />}
        </Box>
      )}

      {job?.live?.screens && <Screens screens={job.live.screens} close={closeAt / 100} />}

      {job?.live && job.live.results.length > 0 && (
        <Box aria-live="polite" sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }}>
          {job.live.results.map((h) => (
            <Hit key={h.url || h.image} h={h} close={closeAt / 100} />
          ))}
        </Box>
      )}

      {found && !job && !(mode === "live" && liveOwn === found.id) && (
        <Stack spacing={1.5}>
          <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h6" dir="auto">
                {found.summary || (found.query ? `“${found.query}”` : "Pictures like yours")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {plural(found.results.length, "result")} · {when(found.at)}
                {found.query ? ` · searched for “${found.query}”` : ""}
              </Typography>
            </Box>
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
              <ToggleButton value="grid" aria-label="Pictures">
                <GridViewOutlined fontSize="small" sx={{ mr: 0.5 }} /> Pictures
              </ToggleButton>
              <ToggleButton value="map" aria-label="Similarity map">
                <BubbleChartOutlined fontSize="small" sx={{ mr: 0.5 }} /> Map
              </ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          {found.rounds && found.rounds.length > 0 && <Rounds rounds={found.rounds} only={only} onPick={setOnly} />}
          {found.things && found.things.length > 0 && (
            <Things things={found.things} results={found.results} only={onlyThing} onPick={setOnlyThing} />
          )}
          {view === "grid" && (products || scored) && (
            <Stack direction="row" sx={{ gap: 2, alignItems: "center", flexWrap: "wrap" }}>
              {scored && (
                <FormControlLabel
                  control={<Switch size="small" checked={onlyClose} onChange={(e) => setOnlyClose(e.target.checked)} />}
                  label={
                    <Typography variant="body2">
                      Only close matches (≥ {closeAt}%) · {found.results.filter((h) => (h.score ?? 0) >= closeAt / 100).length}
                    </Typography>
                  }
                />
              )}
              {products && (
                <>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={order}
                    onChange={(_, v) => v && setOrder(v)}
                    aria-label="Order"
                  >
                    <ToggleButton value="alike">Most alike</ToggleButton>
                    <ToggleButton value="price">Lowest price</ToggleButton>
                  </ToggleButtonGroup>
                  <FormControlLabel
                    control={<Switch size="small" checked={inStock} onChange={(e) => setInStock(e.target.checked)} />}
                    label={<Typography variant="body2">In stock only</Typography>}
                  />
                  <Typography variant="caption" color="text.secondary">
                    {plural(found.results.filter((h) => h.read).length, "page")} read ·{" "}
                    {plural(found.results.filter((h) => typeof h.price === "number").length, "price")} found
                  </Typography>
                </>
              )}
            </Stack>
          )}
          {!found.results.length ? (
            <Alert severity="info">Nothing found. Try adding words, another folder, or drawing a box around one thing.</Alert>
          ) : view === "map" ? (
            <SimilarityMap found={found} />
          ) : (
            <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }}>
              {found.results
                .filter(
                  (h) =>
                    (!only || h.query === only) &&
                    (onlyThing == null || h.thing === onlyThing) &&
                    (!onlyClose || (h.score ?? 0) >= closeAt / 100) &&
                    (!inStock || !products || h.stock === "in stock"),
                )
                .sort((a, b) => (order === "price" ? (a.price ?? Infinity) - (b.price ?? Infinity) : 0))
                .map((h, i) => (
                  <Hit key={`${h.url || h.image}-${i}`} h={h} close={closeAt / 100} />
                ))}
            </Box>
          )}
        </Stack>
      )}

      {past.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="overline" color="text.secondary">
            Your picture searches
          </Typography>
          <Stack direction="row" sx={{ gap: 1.25, flexWrap: "wrap", mt: 1 }}>
            {past.slice(0, 16).map((p) => (
              <Paper
                key={p.id}
                variant="outlined"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  pr: 0.5,
                  overflow: "hidden",
                  cursor: "pointer",
                  outline: p.id === openId ? "2px solid" : "none",
                  outlineColor: "primary.main",
                }}
                onClick={() => {
                  setLiveOwn("");
                  setParams({ by: "picture", picture: p.id });
                }}
              >
                <Box
                  component="img"
                  src={`/finds/picture/${p.id}/image`}
                  alt=""
                  sx={{ width: 48, height: 48, objectFit: "cover" }}
                />
                <Box sx={{ maxWidth: 160 }}>
                  <Typography variant="body2" noWrap dir="auto">
                    {p.summary}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {plural(p.count, "result")} · {when(p.at)}
                  </Typography>
                </Box>
                <IconButton
                  size="small"
                  aria-label="Delete this picture search"
                  onClick={(e) => {
                    e.stopPropagation();
                    api
                      .deletePictureFind(p.id)
                      .then(() => {
                        if (p.id === openId) setParams({ by: "picture" });
                        say("Moved to the trash.");
                        return loadPast();
                      })
                      .catch((err) => say(friendlyError(messageOf(err)), true));
                  }}
                >
                  <DeleteOutlined fontSize="small" />
                </IconButton>
              </Paper>
            ))}
          </Stack>
        </Paper>
      )}

      <Dialog open={!!askClaude} onClose={() => setAskClaude(null)}>
        <DialogTitle>{askClaude === "see" ? "Send the pages' photos to Claude?" : "Send this picture to Claude?"}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {askClaude === "see"
              ? "To find the things in each page's product photo, Claude (Anthropic) gets those photos with your key, while the pages are read. They are pictures already on the web; your own picture isn't sent."
              : "To find the things in it, Claude (Anthropic) gets this picture with your key, each time you press “Find things in it” or search with “Every thing at once”."}{" "}
            The search itself and everything else stay on this PC.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAskClaude(null)}>Keep it on this PC</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (askClaude === "see") setSeeWith("claude");
              else setFinder("claude");
              setAskClaude(null);
            }}
          >
            Use Claude
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={askGoogle} onClose={() => setAskGoogle(false)}>
        <DialogTitle>Send this picture to Google?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Google Cloud Vision gets {box ? "the part you picked" : "the whole picture"} with your key, to find the same picture,
            parts of it and pages that show it. Everything else stays on this PC.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => void search(false)}>Search without Google</Button>
          <Button variant="contained" onClick={() => void search(true)}>
            Send it to Google
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
