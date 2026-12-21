import AddCircleOutlineOutlined from "@mui/icons-material/AddCircleOutlineOutlined";
import PublicOutlined from "@mui/icons-material/PublicOutlined";
import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import DarkModeOutlined from "@mui/icons-material/DarkModeOutlined";
import HistoryOutlined from "@mui/icons-material/HistoryOutlined";
import HomeOutlined from "@mui/icons-material/HomeOutlined";
import LightModeOutlined from "@mui/icons-material/LightModeOutlined";
import MenuOutlined from "@mui/icons-material/MenuOutlined";
import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import PendingActionsOutlined from "@mui/icons-material/PendingActionsOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import SettingsBrightnessOutlined from "@mui/icons-material/SettingsBrightnessOutlined";
import SettingsOutlined from "@mui/icons-material/SettingsOutlined";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import {
  AppBar,
  Badge,
  Box,
  CircularProgress,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Toolbar,
  Tooltip,
  Typography,
  useColorScheme,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { Suspense, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useOutletContext } from "react-router";
import { usePending } from "./usePending";
import WatchOverlay from "./WatchOverlay";

const WIDTH = 220;

type Pending = ReturnType<typeof usePending>;

/** The pages' shared state: the questions waiting for you (one poller for the badge and the page). */
export function usePendingContext() {
  return useOutletContext<Pending>();
}

interface Item {
  to: string;
  label: string;
  icon: ReactNode;
}

const PAGES: Item[] = [
  { to: "/", label: "Home", icon: <HomeOutlined /> },
  { to: "/waiting", label: "Needs you", icon: <PendingActionsOutlined /> },
  { to: "/editor", label: "Blocs editor", icon: <AccountTreeOutlined /> },
  { to: "/skills", label: "Skills", icon: <SchoolOutlined /> },
  { to: "/teach", label: "Teach a task", icon: <AddCircleOutlineOutlined /> },
  { to: "/find", label: "Find for me", icon: <TravelExploreOutlined /> },
  { to: "/history", label: "History", icon: <HistoryOutlined /> },
  { to: "/sites", label: "Connected sites", icon: <PublicOutlined /> },
  { to: "/settings", label: "Settings", icon: <SettingsOutlined /> },
];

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
    <Tooltip title={`Colors: ${now} (click to change)`}>
      <IconButton color="inherit" onClick={() => setMode(NEXT_MODE[now])} aria-label="Change colors">
        {MODE_ICON[now]}
      </IconButton>
    </Tooltip>
  );
}

export default function Shell() {
  const pending = usePending();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const full = pathname === "/editor"; // the editor uses the whole area, edge to edge

  const nav = (
    <Box sx={{ width: WIDTH }}>
      <Toolbar variant="dense" />
      <List dense>
        {PAGES.map((p) => (
          <ListItemButton
            key={p.to}
            component={NavLink}
            to={p.to}
            end={p.to === "/"}
            onClick={() => setOpen(false)}
            sx={{ mx: 1, borderRadius: 1, "&.active": { bgcolor: "action.selected", color: "primary.main" } }}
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
            <ListItemText primary={p.label} />
          </ListItemButton>
        ))}
        <ListItemButton component="a" href="/classic" sx={{ mx: 1, borderRadius: 1 }}>
          <ListItemIcon sx={{ minWidth: 36 }}>
            <OpenInNewOutlined />
          </ListItemIcon>
          <ListItemText primary="Classic dashboard" />
        </ListItemButton>
      </List>
    </Box>
  );

  return (
    <Box sx={{ display: "flex", height: "100vh" }}>
      <WatchOverlay />
      <AppBar
        position="fixed"
        color="default"
        elevation={0}
        sx={{ zIndex: (t) => t.zIndex.drawer + 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          {!wide && (
            <IconButton edge="start" color="inherit" onClick={() => setOpen(true)} aria-label="Menu">
              <MenuOutlined />
            </IconButton>
          )}
          <Typography
            variant="h6"
            component={NavLink}
            to="/"
            sx={{ color: "primary.main", fontWeight: 700, textDecoration: "none" }}
          >
            Walaa
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Tooltip title="Questions waiting for you">
            <IconButton color="inherit" component={NavLink} to="/waiting" aria-label="Needs you">
              <Badge color="error" badgeContent={pending.items.length}>
                <PendingActionsOutlined />
              </Badge>
            </IconButton>
          </Tooltip>
          <ModeButton />
        </Toolbar>
      </AppBar>
      <Drawer
        variant={wide ? "permanent" : "temporary"}
        open={wide || open}
        onClose={() => setOpen(false)}
        sx={{ width: wide ? WIDTH : 0, flexShrink: 0, "& .MuiDrawer-paper": { width: WIDTH, boxSizing: "border-box" } }}
      >
        {nav}
      </Drawer>
      <Box component="main" sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <Toolbar variant="dense" />
        <Box sx={{ flex: 1, minHeight: 0, overflow: full ? "hidden" : "auto", p: full ? 0 : 3 }}>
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
