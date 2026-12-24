import AddRounded from "@mui/icons-material/AddRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import EditOutlined from "@mui/icons-material/EditOutlined";
import ExtensionOutlined from "@mui/icons-material/ExtensionOutlined";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import KeyOutlined from "@mui/icons-material/KeyOutlined";
import ManageAccountsOutlined from "@mui/icons-material/ManageAccountsOutlined";
import LinkRounded from "@mui/icons-material/LinkRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import ShieldOutlined from "@mui/icons-material/ShieldOutlined";
import StorefrontOutlined from "@mui/icons-material/StorefrontOutlined";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CardActionArea,
  Chip,
  CircularProgress,
  Divider,
  Drawer,
  IconButton,
  InputAdornment,
  Link,
  Paper,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import PublicOutlined from "@mui/icons-material/PublicOutlined";
import Sites from "./Sites";
import ExtensionCard from "./tools/ExtensionCard";
import { api, type Connector, type ConnectorFile, type GalleryConnector, type Tool } from "../api";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { KeyForm } from "./settings/AiCard";
import Builder, { blankConnector } from "./tools/Builder";
import IconPicker from "./tools/IconPicker";
import Plugins from "./tools/Plugins";
import { CopyLine, Empty, MethodChip, ToolIcon, TryAction } from "./tools/parts";
import DesktopAppsPanel from "./tools/DesktopApps";
import PictureEnginesPanel from "./tools/PictureEngines";
import Addresses from "./tools/Addresses";
import Folders from "./tools/Folders";
import OpenWithPanel from "./tools/OpenWith";
import Accounts, { AccountNeed } from "./tools/Accounts";
import WebAddresses from "./tools/WebAddresses";
import { useAdvanced } from "../mode";
import { t as tr } from "../i18n";
import { plural } from "../words";

type Show = "all" | "built-in" | "connector" | "setup";

function Status({ t }: { t: Tool }) {
  if (t.ready && t.partly)
    return (
      <Tooltip title={t.partly.why}>
        <Chip size="small" color="info" variant="outlined" label={tr("Partly ready")} />
      </Tooltip>
    );
  if (t.ready) return <Chip size="small" color="success" variant="outlined" icon={<CheckRounded />} label={tr("Ready")} />;
  if (t.why.includes("turned off")) return <Chip size="small" variant="outlined" label={tr("Off")} />;
  return <Chip size="small" color="warning" variant="outlined" label={tr("Needs setup")} />;
}

/** One installed tool, as a card in the grid. */
function ToolCard({ t, onOpen }: { t: Tool; onOpen: () => void }) {
  const risky = t.actions.filter((a) => a.risky).length;
  return (
    <Card
      variant="outlined"
      sx={{
        height: "100%",
        transition: "box-shadow .15s, border-color .15s",
        "&:hover": { borderColor: "primary.main", boxShadow: 3 },
      }}
    >
      <CardActionArea
        onClick={onOpen}
        sx={{
          p: 2,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          justifyContent: "flex-start",
        }}
      >
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 1.25 }}>
          <ToolIcon name={t.name} icon={t.icon} />
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography sx={{ fontWeight: 700 }} noWrap>
              {t.title}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
              {t.name}
            </Typography>
          </Box>
          <Status t={t} />
        </Stack>
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ flex: 1, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
        >
          {t.about}
        </Typography>
        <Stack direction="row" spacing={0.75} sx={{ mt: 1.5, flexWrap: "wrap", rowGap: 0.75 }}>
          <Chip
            size="small"
            label={t.kind === "connector" ? tr("Connector") : t.kind === "plugin" ? tr("Plugin") : tr("Built in")}
            variant={t.kind === "connector" ? "filled" : "outlined"}
            color={t.kind === "connector" ? "primary" : "default"}
          />
          <Chip size="small" variant="outlined" label={`${t.actions.length} action${t.actions.length === 1 ? "" : "s"}`} />
          {risky > 0 && (
            <Chip
              size="small"
              variant="outlined"
              color="warning"
              icon={<ShieldOutlined />}
              label={`${risky} ask${risky === 1 ? "s" : ""} first`}
            />
          )}
          {t.key && (
            <Chip
              size="small"
              variant="outlined"
              icon={<KeyOutlined />}
              label={t.key.set ? tr("Key saved") : tr("Needs a key")}
              color={t.key.set ? "default" : "warning"}
            />
          )}
        </Stack>
      </CardActionArea>
    </Card>
  );
}

/** Everything about one tool: its key, its actions (to copy into a bloc or try), and for a connector, on/off, change, delete. */
/** The colour of an action's kind: reading is calm, deleting and sending stand out. */
const KIND_COLOR = { read: "default", create: "primary", update: "info", delete: "error", send: "warning" } as const;

function Details(props: { t: Tool; spec?: Connector; onClose: () => void; onChanged: () => void }) {
  const { t, spec } = props;
  const say = useNotify();
  const navigate = useNavigate();
  const [ask, dialog] = useConfirm();
  const [open, setOpen] = useState<string | null>(t.actions[0]?.name ?? null);
  const [picking, setPicking] = useState(false);
  const run = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job();
      if (ok) say(ok);
      props.onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const switchAction = (action: string, on: boolean) =>
    run(
      () => api.switchAction(t.name, action, on),
      on
        ? tr("{name}.{action} is on", { name: t.name, action: action })
        : tr("{name}.{action} is off: nothing can use it", { name: t.name, action: action }),
    );
  const download = () => {
    const blob = new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${t.name}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <Box sx={{ width: { xs: "100vw", sm: 560 }, display: "flex", flexDirection: "column", height: "100%" }}>
      {dialog}
      <Stack direction="row" spacing={1.5} sx={{ p: 2.5, alignItems: "center", borderBottom: 1, borderColor: "divider" }}>
        <Tooltip title={tr("Change its icon")}>
          <ButtonBase onClick={() => setPicking(true)} sx={{ borderRadius: 2.5 }} aria-label={tr("Change its icon")}>
            <ToolIcon name={t.name} icon={t.icon} size={52} />
          </ButtonBase>
        </Tooltip>
        {picking && (
          <IconPicker
            name={t.name}
            current={t.icon}
            onClose={() => setPicking(false)}
            onPicked={() => {
              setPicking(false);
              say(tr("Icon changed."));
              props.onChanged();
            }}
          />
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" noWrap>
            {t.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t.about}
          </Typography>
        </Box>
        <IconButton onClick={props.onClose} aria-label={tr("Close")}>
          <CloseRounded />
        </IconButton>
      </Stack>
      <Box sx={{ p: 2.5, overflowY: "auto", flex: 1 }}>
        <Stack spacing={2.5}>
          {!t.ready && <Alert severity={t.why.includes("turned off") ? "info" : "warning"}>{t.why}</Alert>}
          {t.ready && t.partly && <Alert severity="info">{t.partly.why}</Alert>}
          {spec && (
            <Paper variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <Switch
                  checked={spec.on !== false}
                  onChange={(e) =>
                    run(
                      () => api.turnConnector(t.name, e.target.checked),
                      e.target.checked ? tr("Turned on.") : tr("Turned off: blocs and agents can't use it."),
                    )
                  }
                />
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {spec.on !== false
                    ? tr("On: blocs, agents, Telegram and Claude Desktop can use it")
                    : tr("Off: nothing can use it")}
                </Typography>
                <Tooltip title={tr("Change")}>
                  <IconButton onClick={() => navigate(`/tools/edit/${t.name}`)}>
                    <EditOutlined />
                  </IconButton>
                </Tooltip>
                <Tooltip title={tr("Download the file (to share it)")}>
                  <IconButton onClick={download}>
                    <DownloadOutlined />
                  </IconButton>
                </Tooltip>
                <Tooltip title={tr("Delete")}>
                  <IconButton
                    color="error"
                    onClick={() =>
                      ask({
                        title: `Delete “${t.title}”?`,
                        text: tr(
                          "It goes to the trash (Settings → Trash can bring it back). Blocs that use it will stop at that step.",
                        ),
                        label: tr("Delete"),
                        onYes: () => run(async () => (await api.deleteConnector(t.name), props.onClose()), tr("In the trash.")),
                      })
                    }
                  >
                    <DeleteOutlineOutlined />
                  </IconButton>
                </Tooltip>
              </Stack>
              <Typography
                variant="caption"
                color="text.secondary"
                component="div"
                sx={{ mt: 0.5, fontFamily: "'JetBrains Mono', monospace" }}
              >
                {spec.base}
              </Typography>
            </Paper>
          )}
          {t.name === "webhook" && <WebAddresses onChanged={props.onChanged} />}
          {t.account && <AccountNeed tool={t.name} need={t.account} onChanged={props.onChanged} />}
          {t.name === "files" && <Folders onChanged={props.onChanged} />}
          {t.name === "files" && <OpenWithPanel />}
          {t.name === "desktop" && <DesktopAppsPanel onChanged={props.onChanged} />}
          {t.name === "pictures" && <PictureEnginesPanel onChanged={props.onChanged} />}
          {t.key && (
            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t.key.label}
              </Typography>
              {t.key.set && t.key.fromEnv ? (
                <Chip
                  color="success"
                  variant="outlined"
                  icon={<KeyOutlined />}
                  label={`From .env: ${t.key.env}${t.key.hint ? ` (…${t.key.hint})` : ""}`}
                />
              ) : t.key.set ? (
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <Chip
                    color="success"
                    variant="outlined"
                    icon={<KeyOutlined />}
                    label={`Saved, encrypted${t.key.hint ? ` (…${t.key.hint})` : ""}`}
                  />
                  <Button size="small" color="error" onClick={() => run(() => api.removeToolKey(t.name), tr("Key removed."))}>
                    {tr("Remove")}
                  </Button>
                </Stack>
              ) : (
                <>
                  <KeyForm
                    placeholder={t.key.label}
                    label={t.key.label}
                    button={tr("Save key")}
                    onSave={(v) => run(() => api.saveToolKey(t.name, v.trim()), tr("Saved and encrypted."))}
                  />
                  {t.key.help && (
                    <Typography variant="body2" sx={{ mt: 0.75 }}>
                      {/^https?:/.test(t.key.help) ? (
                        <Link href={t.key.help} target="_blank" rel="noopener">
                          {tr("Get a key")}
                        </Link>
                      ) : (
                        t.key.help
                      )}
                    </Typography>
                  )}
                  {t.key.env && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                      {tr("Or put it in the .env file as")} <code>{t.key.env}=…</code>{" "}
                      {tr("(handy with Docker; the app's encrypted vault is safer on a shared computer).")}
                    </Typography>
                  )}
                </>
              )}
            </Box>
          )}
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              {tr("What it can do")}
            </Typography>
            <Stack spacing={1}>
              {t.actions.map((a) => {
                const action = spec?.actions.find((x) => x.name === a.name);
                const on = open === a.name;
                return (
                  <Paper
                    key={a.name}
                    variant="outlined"
                    sx={{ overflow: "hidden", borderColor: on ? "primary.main" : undefined }}
                  >
                    <Stack direction="row" sx={{ alignItems: "center", opacity: a.on ? 1 : 0.6 }}>
                      <CardActionArea onClick={() => setOpen(on ? null : a.name)} sx={{ p: 1.5, flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                          {action && <MethodChip method={action.method} />}
                          <Chip size="small" variant="outlined" label={a.kind} color={KIND_COLOR[a.kind]} />
                          <Typography sx={{ fontWeight: 600, fontFamily: "'JetBrains Mono', monospace", fontSize: 13 }}>
                            {a.name}
                          </Typography>
                          <Typography variant="body2" color="text.secondary" noWrap sx={{ flex: 1 }}>
                            {a.about}
                          </Typography>
                          {a.risky && <Chip size="small" color="warning" variant="outlined" label={tr("asks you first")} />}
                        </Stack>
                      </CardActionArea>
                      <Switch
                        size="small"
                        checked={a.on}
                        sx={{ mr: 1 }}
                        slotProps={{ input: { "aria-label": `Allow ${t.name}.${a.name}` } }}
                        onChange={(e) => switchAction(a.name, e.target.checked)}
                      />
                    </Stack>
                    {on && (
                      <Stack spacing={1.5} sx={{ p: 1.5, pt: 0 }}>
                        {t.ready ? (
                          <TryAction tool={t.name} action={a} />
                        ) : (
                          <>
                            <CopyLine text={a.example} />
                            {Object.keys(a.params).length > 0 && (
                              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                                {Object.entries(a.params).map(([k, v]) => (
                                  <Typography component="li" variant="body2" key={k}>
                                    <b>{k}</b>
                                    {a.required.includes(k) ? " (needed)" : ""}
                                    {v ? `: ${v}` : ""}
                                  </Typography>
                                ))}
                              </Box>
                            )}
                          </>
                        )}
                      </Stack>
                    )}
                  </Paper>
                );
              })}
            </Stack>
          </Box>
        </Stack>
      </Box>
    </Box>
  );
}

/** The order of the store's shelves; a connector names its own (anything else goes last, under "More"). */
const SHELVES = ["Everyday", "Maps & places", "Shops & products", "Posting", "Media server", "Home & devices", "Developers"];

/** The tool store: ready connectors to install with one click, or remove; and a way to make your own. */
function Gallery(props: { items: GalleryConnector[] | null; onInstalled: (name: string) => void; onRemoved: () => void }) {
  const { items, onInstalled, onRemoved } = props;
  const say = useNotify();
  const navigate = useNavigate();
  const [ask, dialog] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState<string>("All");
  if (!items) return <CircularProgress />;
  const shelfOf = (g: GalleryConnector) => (SHELVES.includes(g.category ?? "") ? (g.category as string) : tr("More"));
  const shelves = [
    "All",
    ...SHELVES.filter((s) => items.some((g) => shelfOf(g) === s)),
    ...(items.some((g) => shelfOf(g) === "More") ? ["More"] : []),
  ];
  const words = query.trim().toLowerCase();
  const shown = items.filter(
    (g) =>
      (shelf === "All" || shelfOf(g) === shelf) &&
      (!words || `${g.name} ${g.title} ${g.about} ${g.category ?? ""}`.toLowerCase().includes(words)),
  );

  const install = async (g: GalleryConnector) => {
    setBusy(g.name);
    try {
      await api.install(g.name);
      say(
        tr("{title} installed: use it in blocs as {name}.{name2}.", { title: g.title, name: g.name, name2: g.actions[0].name }),
      );
      onInstalled(g.name);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(null);
    }
  };
  const remove = (g: GalleryConnector) =>
    ask({
      title: `Remove ${g.title}?`,
      text: tr(
        "It goes to the trash (you can put it back). Blocs and agents that use it stop at that step. Its key stays saved until you remove it.",
      ),
      label: tr("Remove"),
      danger: true,
      onYes: async () => {
        setBusy(g.name);
        try {
          await api.deleteConnector(g.name);
          say(`${g.title} removed.`);
          onRemoved();
        } catch (err) {
          say(messageOf(err), true);
        } finally {
          setBusy(null);
        }
      },
    });

  return (
    <Stack spacing={2}>
      {dialog}
      <Alert severity="info" icon={<ShieldOutlined />}>
        {tr(
          "Each tool talks to one official API, only when a bloc, an agent or Try it uses it: nothing is called when you install. Keys go where you chose in Setup. Anything that sends, posts, buys or changes something always asks you first.",
        )}
      </Alert>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "center" } }}>
        <TextField
          size="small"
          placeholder={tr("Search the store")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          sx={{ minWidth: 240 }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75 }}>
          {shelves.map((s) => (
            <Chip
              key={s}
              label={s}
              color={shelf === s ? "primary" : "default"}
              variant={shelf === s ? "filled" : "outlined"}
              onClick={() => setShelf(s)}
            />
          ))}
        </Stack>
      </Stack>
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            sm: "minmax(0, 1fr) minmax(0, 1fr)",
            xl: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)",
          },
        }}
      >
        {shown.map((g) => (
          <Card key={g.name} variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column" }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 1 }}>
              <ToolIcon name={g.name} icon={g.logo} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }}>{g.title}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                  {new URL(g.base).hostname}
                </Typography>
              </Box>
              <Chip size="small" variant="outlined" label={shelfOf(g)} />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              {g.about}
            </Typography>
            <Stack direction="row" spacing={0.75} sx={{ my: 1.5, flexWrap: "wrap", rowGap: 0.75 }}>
              {g.actions.map((a) => (
                <Chip key={a.name} size="small" variant="outlined" label={a.name} color={a.risky ? "warning" : "default"} />
              ))}
              {g.account ? (
                <Chip
                  size="small"
                  icon={<ManageAccountsOutlined />}
                  label={`your ${g.account[0].toUpperCase()}${g.account.slice(1)} account`}
                />
              ) : g.needsKey ? (
                <Chip size="small" icon={<KeyOutlined />} label={g.auth.label || "needs a key"} />
              ) : (
                <Chip size="small" color="success" variant="outlined" label={tr("no key")} />
              )}
            </Stack>
            {g.installed ? (
              <Stack direction="row" spacing={1}>
                <Button
                  variant="outlined"
                  sx={{ flex: 1 }}
                  startIcon={<CheckRounded />}
                  onClick={() => navigate(`/tools?open=${g.name}`)}
                >
                  {tr("Installed: open")}
                </Button>
                <Tooltip title={tr("Remove")}>
                  <span>
                    <IconButton aria-label={`Remove ${g.title}`} disabled={busy === g.name} onClick={() => remove(g)}>
                      <DeleteOutlineOutlined />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            ) : (
              <Button
                variant="contained"
                disableElevation
                disabled={busy === g.name}
                startIcon={busy === g.name ? <CircularProgress size={14} /> : <AddRounded />}
                onClick={() => void install(g)}
              >
                {tr("Install")}
              </Button>
            )}
          </Card>
        ))}
        <Card variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column", borderStyle: "dashed" }}>
          <Typography sx={{ fontWeight: 700, mb: 1 }}>{tr("Not here? Make your own")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            {tr(
              "Any web API with a key (your shop, a price list, a search service, a company tool): give its address, its key and its actions, without code. Walaa checks it as you type.",
            )}
          </Typography>
          <Button sx={{ mt: 1.5 }} variant="outlined" startIcon={<AddRounded />} onClick={() => navigate("/tools/new")}>
            {tr("Make a connector")}
          </Button>
        </Card>
      </Box>
      {!shown.length && (
        <Typography color="text.secondary">{tr("Nothing in the store matches “{query}”.", { query: query })}</Typography>
      )}
    </Stack>
  );
}

/** Tools: what blocs, agents, Telegram and Claude Desktop can use; more from the gallery, or your own connectors. */
export default function Tools() {
  const { view = "installed", name } = useParams();
  const advanced = useAdvanced(); // simple mode hides Plugins, Addresses and Make a connector
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [tools, setTools] = useState<Tool[] | null>(null);
  const [files, setFiles] = useState<ConnectorFile[]>([]);
  const [gallery, setGallery] = useState<GalleryConnector[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");

  const load = useCallback(async () => {
    try {
      const [t, f, g] = await Promise.all([api.tools(), api.connectors(), api.gallery()]);
      setTools(t.tools);
      setFiles(f);
      setGallery(g);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const specs = useMemo(() => new Map(files.flatMap((f) => (f.ok ? [[f.name, f] as const] : []))), [files]);
  const broken = files.filter((f) => !f.ok);
  const shown = (tools ?? []).filter((t) => {
    if (show === "built-in" && t.kind !== "built-in" && t.kind !== undefined) return false;
    if (show === "connector" && t.kind !== "connector" && t.kind !== "plugin") return false;
    if (show === "setup" && t.ready) return false;
    const hay = `${t.title} ${t.name} ${t.about} ${t.actions.map((a) => `${a.name} ${a.about}`).join(" ")}`.toLowerCase();
    return query
      .toLowerCase()
      .split(/\s+/)
      .every((w) => hay.includes(w));
  });
  const openName = params.get("open");
  const opened = tools?.find((t) => t.name === openName);
  const openTool = (n: string | null) => setParams(n ? { open: n } : {}, { replace: true });

  if (error) return <Alert severity="error">{error}</Alert>;
  const actions = (tools ?? []).reduce((n, t) => n + t.actions.length, 0);
  const asking = (tools ?? []).reduce((n, t) => n + t.actions.filter((a) => a.risky).length, 0);
  const editing = view === "edit" ? specs.get(name ?? "") : undefined;

  return (
    <Stack spacing={3} sx={{ maxWidth: 1280 }}>
      <Paper
        variant="outlined"
        sx={{
          p: { xs: 2.5, md: 3.5 },
          background: (t) =>
            `linear-gradient(135deg, color-mix(in srgb, ${t.palette.primary.main} 12%, transparent), transparent 60%)`,
        }}
      >
        <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ alignItems: { md: "center" } }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              {tr("Tools & connectors")}
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 720 }}>
              {tr(
                "What your blocs, agents, Telegram and Claude Desktop can use. Install more from the gallery, or connect any web API in a few fields: no code.",
              )}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: "wrap", rowGap: 1 }}>
              <Chip label={tools ? plural(tools.length, "tool") : "…"} />
              <Chip label={plural(actions, "action")} variant="outlined" />
              {asking > 0 && (
                <Chip
                  label={tr("{asking} ask you first", { asking: asking })}
                  variant="outlined"
                  color="warning"
                  icon={<ShieldOutlined />}
                />
              )}
            </Stack>
          </Box>
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<StorefrontOutlined />} onClick={() => navigate("/tools/gallery")}>
              {tr("Gallery")}
            </Button>
            <Button variant="contained" disableElevation startIcon={<AddRounded />} onClick={() => navigate("/tools/new")}>
              {tr("New connector")}
            </Button>
          </Stack>
        </Stack>
      </Paper>

      <Tabs
        value={view === "edit" ? "new" : view}
        onChange={(_, v) => navigate(v === "installed" ? "/tools" : `/tools/${v}`)}
        variant="scrollable"
        scrollButtons="auto"
        sx={{ borderBottom: 1, borderColor: "divider" }}
      >
        <Tab
          value="installed"
          icon={<ExtensionOutlined />}
          iconPosition="start"
          label={`${tr("Installed")}${tools ? ` · ${tools.length}` : ""}`}
        />
        <Tab value="gallery" icon={<StorefrontOutlined />} iconPosition="start" label={tr("Store")} />
        {(advanced || view === "plugins") && (
          <Tab value="plugins" icon={<Inventory2Outlined />} iconPosition="start" label={tr("Plugins")} />
        )}
        <Tab value="sites" icon={<PublicOutlined />} iconPosition="start" label={tr("Sites & extension")} />
        <Tab value="accounts" icon={<ManageAccountsOutlined />} iconPosition="start" label={tr("Accounts")} />
        {(advanced || view === "addresses") && (
          <Tab value="addresses" icon={<LinkRounded />} iconPosition="start" label={tr("Addresses")} />
        )}
        {(advanced || view === "new" || view === "edit") && (
          <Tab
            value="new"
            icon={<AddRounded />}
            iconPosition="start"
            label={view === "edit" ? tr("Change a connector") : tr("Make a connector")}
          />
        )}
      </Tabs>

      {view === "installed" && (
        <Stack spacing={2}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "center" } }}>
            <TextField
              size="small"
              placeholder={tr("Search tools and actions…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              sx={{ flex: 1, maxWidth: 420 }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRounded fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <ToggleButtonGroup size="small" exclusive value={show} onChange={(_, v) => v && setShow(v)}>
              <ToggleButton value="all">All</ToggleButton>
              <ToggleButton value="built-in">{tr("Built in")}</ToggleButton>
              <ToggleButton value="connector">{tr("Connectors")}</ToggleButton>
              <ToggleButton value="setup">{tr("Needs setup")}</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          {broken.map((b) => (
            <Alert key={b.name} severity="error">
              data/connectors/{b.name}
              {tr(".json can't be used:")} {!b.ok && b.error}
            </Alert>
          ))}
          {!tools ? (
            <CircularProgress />
          ) : shown.length ? (
            <Box
              sx={{
                display: "grid",
                gap: 2,
                gridTemplateColumns: {
                  xs: "minmax(0, 1fr)",
                  sm: "minmax(0, 1fr) minmax(0, 1fr)",
                  xl: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)",
                },
              }}
            >
              {shown.map((t) => (
                <ToolCard key={t.name} t={t} onOpen={() => openTool(t.name)} />
              ))}
            </Box>
          ) : (
            <Empty text={tr("No tool matches.")} />
          )}
          <Divider />
          <Typography variant="body2" color="text.secondary">
            {tr("In a bloc:")} <code>{tr("use tool <tool>.<action> with name = value -> result")}</code>
            {tr(". Open a tool to copy its lines or try it.")}
          </Typography>
        </Stack>
      )}

      {view === "sites" && (
        <Stack spacing={3}>
          <ExtensionCard />
          <Sites />
        </Stack>
      )}
      {view === "accounts" && <Accounts onChanged={() => void load()} />}

      {view === "plugins" && <Plugins onChanged={() => void load()} />}

      {view === "addresses" && <Addresses />}

      {view === "gallery" && (
        <Gallery
          items={gallery}
          onInstalled={async (n) => {
            await load();
            navigate(`/tools?open=${n}`);
          }}
          onRemoved={() => void load()}
        />
      )}

      {(view === "new" || view === "edit") &&
        (view === "edit" && !editing ? (
          tools ? (
            <Alert severity="warning">{tr("No connector called “{name}”.", { name: name })}</Alert>
          ) : (
            <CircularProgress />
          )
        ) : (
          <Builder
            key={editing?.name ?? "new"}
            start={editing ?? blankConnector()}
            editing={!!editing}
            onSaved={async (c) => {
              await load();
              navigate(`/tools?open=${c.name}`);
            }}
            onCancel={() => navigate("/tools")}
          />
        ))}

      <Drawer
        anchor="right"
        open={!!opened}
        onClose={() => openTool(null)}
        sx={{ zIndex: (t) => t.zIndex.drawer + 2 }} /* above the top bar, below dialogs */
      >
        {opened && <Details t={opened} spec={specs.get(opened.name)} onClose={() => openTool(null)} onChanged={load} />}
      </Drawer>
    </Stack>
  );
}
