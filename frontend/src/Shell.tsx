import AddCircleOutlineOutlined from "@mui/icons-material/AddCircleOutlineOutlined";
import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import DarkModeOutlined from "@mui/icons-material/DarkModeOutlined";
import HistoryOutlined from "@mui/icons-material/HistoryOutlined";
import HomeOutlined from "@mui/icons-material/HomeOutlined";
import LightModeOutlined from "@mui/icons-material/LightModeOutlined";
import MenuOutlined from "@mui/icons-material/MenuOutlined";
import AutoModeOutlined from "@mui/icons-material/AutoModeOutlined";
import ChecklistOutlined from "@mui/icons-material/ChecklistOutlined";
import ExtensionOutlined from "@mui/icons-material/ExtensionOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import PendingActionsOutlined from "@mui/icons-material/PendingActionsOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import SettingsBrightnessOutlined from "@mui/icons-material/SettingsBrightnessOutlined";
import SettingsOutlined from "@mui/icons-material/SettingsOutlined";
import GroupOutlined from "@mui/icons-material/GroupOutlined";
import DnsOutlined from "@mui/icons-material/DnsOutlined";
import SearchOutlined from "@mui/icons-material/SearchOutlined";
import {
  AppBar,
  Badge,
  Box,
  Chip,
  CircularProgress,
  Drawer,
  FormControlLabel,
  IconButton,
  List,
  ListItemButton,
  ListSubheader,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Divider,
  Avatar,
  Switch,
  Toolbar,
  Tooltip,
  Typography,
  useColorScheme,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import RunTray from "./components/RunTray";
import { api, type Health } from "./api";
import { NavLink, Outlet, useLocation, useOutletContext } from "react-router";
import { usePending } from "./usePending";
import { useMe, useRole } from "./auth";
import WatchOverlay from "./WatchOverlay";
import { useMode } from "./mode";
import LanguageSwitch from "./components/LanguageSwitch";
import { lang, setLang, t } from "./i18n";

const WIDTH = 248;

type Pending = ReturnType<typeof usePending>;

/** The pages' shared state: the questions waiting for you (one poller for the badge and the page). */
export function usePendingContext() {
  return useOutletContext<Pending>();
}

interface Item {
  to: string;
  label: string;
  icon: ReactNode;
  advanced?: boolean; // only in advanced mode (mode.ts)
}

/** The menu, in groups: your day, what you build, what runs, and how Walaa connects. */
const GROUPS: [string, Item[]][] = [
  [
    "",
    [
      { to: "/", label: "Home", icon: <HomeOutlined /> },
      { to: "/waiting", label: "Needs you", icon: <PendingActionsOutlined /> },
      { to: "/lists", label: "Lists & notes", icon: <ChecklistOutlined /> },
    ],
  ],
  [
    "Build",
    [
      { to: "/skills", label: "Skills", icon: <SchoolOutlined /> },
      { to: "/teach", label: "Teach a task", icon: <AddCircleOutlineOutlined /> },
      { to: "/editor", label: "Blocs editor", icon: <AccountTreeOutlined />, advanced: true },
      { to: "/agents", label: "Agents", icon: <SmartToyOutlined />, advanced: true },
      { to: "/tools", label: "Tools & store", icon: <ExtensionOutlined /> },
    ],
  ],
  [
    "Run",
    [
      { to: "/automations", label: "Automations", icon: <AutoModeOutlined /> },
      { to: "/search", label: "Search", icon: <SearchOutlined /> },
      { to: "/history", label: "History", icon: <HistoryOutlined /> },
    ],
  ],
  [
    "Connect",
    [
      { to: "/servers", label: "Servers (SSH)", icon: <DnsOutlined />, advanced: true },
      { to: "/people", label: "People & access", icon: <GroupOutlined />, advanced: true },
      { to: "/settings", label: "Settings", icon: <SettingsOutlined /> },
    ],
  ],
];
const PAGES = GROUPS.flatMap(([, items]) => items);
const OWNER_PAGES = ["/people", "/servers", "/setup"]; // only an owner may change these
/** On a server the caption says so: "this computer" would be wrong there. */
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

/** Walaa's mark: a "W" in a rounded square. */
function Brand() {
  return (
    <Box
      component={NavLink}
      to="/"
      sx={{ display: "flex", alignItems: "center", gap: 1.25, textDecoration: "none", color: "text.primary" }}
    >
      <Box
        sx={{
          width: 30,
          height: 30,
          borderRadius: 2,
          display: "grid",
          placeItems: "center",
          color: "#fff",
          fontWeight: 800,
          fontFamily: "'Space Grotesk', Inter, sans-serif",
          background: "linear-gradient(135deg, #6366f1, #8b5cf6 55%, #ec4899)",
          boxShadow: "0 4px 14px rgba(99, 102, 241, .35)",
        }}
      >
        W
      </Box>
      <Typography
        sx={{ fontWeight: 700, fontSize: 19, fontFamily: "'Space Grotesk', Inter, sans-serif", letterSpacing: "-0.01em" }}
      >
        Walaa
      </Typography>
    </Box>
  );
}

/** Which AI Walaa uses now, in the top bar (a link to Settings). */
function AiChip() {
  const [h, setH] = useState<Health | null>(null);
  useEffect(() => {
    api
      .health()
      .then((got) => {
        setH(got);
        if (got.language && got.language !== lang()) setLang(got.language); // Walaa's language, from Settings
      })
      .catch(() => setH(null));
  }, []);
  if (!h) return null;
  return (
    <Chip
      size="small"
      component={NavLink}
      to="/settings"
      clickable
      variant="outlined"
      color={h.aiReady ? "success" : "default"}
      label={h.aiReady ? t("AI: {name}", { name: h.providerLabel }) : t("No AI yet")}
      sx={{ display: { xs: "none", sm: "inline-flex" } }}
    />
  );
}

const NEXT_MODE = { system: "light", light: "dark", dark: "system" } as const;
const MODE_ICON = {
  system: <SettingsBrightnessOutlined />,
  light: <LightModeOutlined />,
  dark: <DarkModeOutlined />,
};

function ModeButton() {
  const { mode, setMode } = useColorScheme();
  const now = mode ?? "system";
  return (
    <Tooltip title={t("Colors: {mode} (click to change)", { mode: t(now) })}>
      <IconButton color="inherit" onClick={() => setMode(NEXT_MODE[now])} aria-label={t("Change colors")}>
        {MODE_ICON[now]}
      </IconButton>
    </Tooltip>
  );
}

/** English or العربية: Walaa's language (a setting: the server's messages and Telegram follow it too). */

/** The person signed in: their account, People & access (owners) and sign out. */
function UserMenu() {
  const { me, refresh } = useMe();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const user = me.user;
  if (!me.accounts || !user) return null;
  return (
    <>
      <Tooltip title={`${user.name} (${user.role})`}>
        <IconButton color="inherit" onClick={(e) => setAnchor(e.currentTarget)} aria-label={t("Your account")}>
          <Avatar sx={{ width: 28, height: 28, fontSize: 14, bgcolor: "primary.main" }}>
            {(user.name || user.username).slice(0, 1).toUpperCase()}
          </Avatar>
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} onClick={() => setAnchor(null)}>
        <Box sx={{ px: 2, py: 1 }}>
          <Typography sx={{ fontWeight: 600 }}>{user.name}</Typography>
          <Typography variant="caption" color="text.secondary">
            {user.username} · {t(user.role)}
            {user.token ? ` · ${t("token “{name}”", { name: user.token })}` : ""}
          </Typography>
        </Box>
        <Divider />
        <MenuItem component={NavLink} to="/account">
          {t("Your account")}
        </MenuItem>
        {user.role === "owner" && (
          <MenuItem component={NavLink} to="/people">
            {t("People & access")}
          </MenuItem>
        )}
        {user.id !== "local" && !user.token && (
          <MenuItem
            onClick={async () => {
              await api.signOut().catch(() => undefined);
              await refresh();
            }}
          >
            {t("Sign out")}
          </MenuItem>
        )}
      </Menu>
    </>
  );
}

export default function Shell() {
  const pending = usePending();
  const role = useRole();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const [mode, setMode] = useMode();
  const advanced = mode === "advanced";
  const full = pathname === "/editor"; // the editor uses the whole area, edge to edge

  // a note shows in Lists & notes, Find for me in Search (its second tab)
  const here = pathname.startsWith("/notes/") ? "/lists" : pathname.startsWith("/find") ? "/search" : pathname;
  const page = PAGES.filter((p) => (p.to === "/" ? here === "/" : here.startsWith(p.to))).pop();
  const nav = (
    <Box sx={{ width: WIDTH, display: "flex", flexDirection: "column", height: "100%" }}>
      <Toolbar variant="dense" />
      <List
        dense
        sx={{
          flex: 1,
          minHeight: 0, // may shrink below its items: then only the menu scrolls, not the whole sidebar
          overflowY: "auto",
          pt: 1.5,
          scrollbarWidth: "thin",
          scrollbarColor: "transparent transparent",
          "&:hover": { scrollbarColor: (t) => `${t.palette.divider} transparent` },
        }}
      >
        {GROUPS.map(([title, all]) => [title, all.filter((p) => advanced || !p.advanced)] as const)
          .filter(([, items]) => items.length > 0)
          .map(([title, items]) => (
            <Box key={title || "day"} sx={{ mb: 1 }}>
              {title && (
                <ListSubheader
                  disableSticky
                  sx={{
                    bgcolor: "transparent",
                    lineHeight: "28px",
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                  }}
                >
                  {t(title)}
                </ListSubheader>
              )}
              {items
                .filter((p) => !OWNER_PAGES.includes(p.to) || role === "owner")
                .map((p) => (
                  <ListItemButton
                    key={p.to}
                    component={NavLink}
                    to={p.to}
                    end={p.to === "/"}
                    className={page?.to === p.to ? "active" : undefined}
                    onClick={() => setOpen(false)}
                    sx={{
                      mx: 1.25,
                      my: 0.25,
                      borderRadius: 2,
                      color: "text.secondary",
                      "&:hover": { color: "text.primary" },
                      "&.active": {
                        bgcolor: (t) => `color-mix(in srgb, ${t.palette.primary.main} 12%, transparent)`,
                        color: "primary.main",
                        fontWeight: 600,
                      },
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 36, color: "inherit" }}>
                      {p.to === "/waiting" ? (
                        <Badge color="error" badgeContent={pending.items.length}>
                          {p.icon}
                        </Badge>
                      ) : (
                        p.icon
                      )}
                    </ListItemIcon>
                    <ListItemText primary={t(p.label)} slotProps={{ primary: { sx: { fontWeight: "inherit", fontSize: 14 } } }} />
                  </ListItemButton>
                ))}
            </Box>
          ))}
      </List>
      <Box sx={{ px: 2.5, py: 1, flexShrink: 0, borderTop: 1, borderColor: "divider" }}>
        <Tooltip
          placement="right"
          title={
            advanced
              ? t("Also shows the Blocs editor, agents, servers, people, plugins and making connectors")
              : t("Shows only what you need every week. Turn on for the Blocs editor, agents, servers and more")
          }
        >
          <FormControlLabel
            sx={{ m: 0 }}
            control={
              <Switch size="small" checked={advanced} onChange={(e) => setMode(e.target.checked ? "advanced" : "simple")} />
            }
            label={<Typography variant="body2">{t("Advanced mode")}</Typography>}
          />
        </Tooltip>
        {role === "owner" && <LanguageSwitch sx={{ mt: 0.75 }} />}
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
          {LOCAL ? t("Runs on this computer.") : t("Runs on your server.")} {t("Risky steps always ask you.")}
        </Typography>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: "flex", height: "100vh" }}>
      <WatchOverlay />
      <AppBar
        position="fixed"
        color="default"
        elevation={0}
        sx={{
          zIndex: (t) => t.zIndex.drawer + 1,
          borderBottom: 1,
          borderColor: "divider",
          bgcolor: (t) => `color-mix(in srgb, ${t.palette.background.paper} 82%, transparent)`,
          backdropFilter: "blur(10px)",
        }}
      >
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          {!wide && (
            <IconButton edge="start" color="inherit" onClick={() => setOpen(true)} aria-label={t("Menu")}>
              <MenuOutlined />
            </IconButton>
          )}
          <Brand />
          {page && page.to !== "/" && (
            <Typography
              color="text.secondary"
              sx={{ display: { xs: "none", sm: "block" }, ml: 1, pl: 2, borderLeft: 1, borderColor: "divider" }}
            >
              {t(page.label)}
            </Typography>
          )}
          <Box sx={{ flex: 1 }} />
          <RunTray />
          <AiChip />
          <Tooltip title={t("Questions waiting for you")}>
            <IconButton color="inherit" component={NavLink} to="/waiting" aria-label={t("Needs you")}>
              <Badge color="error" badgeContent={pending.items.length}>
                <PendingActionsOutlined />
              </Badge>
            </IconButton>
          </Tooltip>
          <ModeButton />
          <UserMenu />
        </Toolbar>
      </AppBar>
      <Drawer
        variant={wide ? "permanent" : "temporary"}
        open={wide || open}
        onClose={() => setOpen(false)}
        sx={{
          width: wide ? WIDTH : 0,
          flexShrink: 0,
          "& .MuiDrawer-paper": {
            width: WIDTH,
            boxSizing: "border-box",
            borderRight: 1,
            borderColor: "divider",
            bgcolor: "background.paper",
            overflow: "hidden", // the menu inside scrolls by itself when needed
          },
        }}
      >
        {nav}
      </Drawer>
      <Box component="main" sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <Toolbar variant="dense" />
        <Box sx={{ flex: 1, minHeight: 0, overflow: full ? "hidden" : "auto", p: full ? 0 : { xs: 2, md: 4 } }}>
          <Suspense
            fallback={
              <Box sx={{ display: "grid", placeItems: "center", height: "100%" }}>
                <CircularProgress />
              </Box>
            }
          >
            <Outlet context={pending} />
          </Suspense>
        </Box>
      </Box>
    </Box>
  );
}
