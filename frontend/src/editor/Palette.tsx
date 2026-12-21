import AddRounded from "@mui/icons-material/AddRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import {
  Box,
  Button,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  ListSubheader,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { forwardRef, useMemo, useState } from "react";
import type { BlocInfo } from "../api";
import { nextText, when } from "../words";
import { EXAMPLES } from "./examples";
import { ItemRow } from "./QuickAdd";
import { grouped, search, type Item } from "./templates";

interface Props {
  items: Item[];
  blocs: BlocInfo[];
  current: string | null;
  onAdd: (i: Item) => void;
  onOpen: (bloc: string) => void;
  onExample: (label: string, text: string) => void;
  onNew: () => void;
  onAgents: () => void;
}

const head = {
  lineHeight: "30px",
  fontSize: 11,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  bgcolor: "background.paper",
};

function dotColor(b: BlocInfo): string {
  if (!b.ok) return "error.main";
  if (b.lastRun?.status === "failed") return "warning.main";
  return b.cron ? "success.main" : "text.disabled";
}

function blocLine(b: BlocInfo): string {
  if (!b.ok) return "needs a fix";
  if (b.cron) return b.nextRun ? `next ${nextText(b.nextRun)}` : (b.when ?? "");
  if (b.lastRun) return `${b.lastRun.status} ${when(b.lastRun.startedAt)}`;
  return b.about || b.name;
}

/** The left side: the steps to drag in, and your blocs and the examples to open. */
const Palette = forwardRef<HTMLInputElement, Props>(function Palette(props, searchRef) {
  const [tab, setTab] = useState<"steps" | "blocs">("steps");
  const [query, setQuery] = useState("");
  const found = useMemo(() => grouped(search(props.items, query)), [props.items, query]);
  return (
    <Box
      component="nav"
      sx={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        borderRight: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="fullWidth"
        sx={{ minHeight: 40, borderBottom: 1, borderColor: "divider" }}
      >
        <Tab value="steps" label="Steps" sx={{ minHeight: 40 }} />
        <Tab value="blocs" label={`Blocs${props.blocs.length ? ` · ${props.blocs.length}` : ""}`} sx={{ minHeight: 40 }} />
      </Tabs>

      {tab === "steps" && (
        <>
          <Box sx={{ p: 1.25 }}>
            <TextField
              inputRef={searchRef}
              fullWidth
              size="small"
              placeholder="Search…  (Tab)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                const first = found[0]?.[1][0];
                if (e.key === "Enter" && first) props.onAdd(first);
                if (e.key === "Escape") setQuery("");
              }}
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
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75, px: 0.5 }}>
              Drag a step onto the canvas, or click it to add it after the selected step.
            </Typography>
          </Box>
          <List dense sx={{ overflowY: "auto", px: 0.75, pt: 0, flex: 1 }}>
            {found.map(([group, items]) => (
              <li key={group}>
                <ul style={{ padding: 0 }}>
                  <ListSubheader sx={head}>{group}</ListSubheader>
                  {items.map((i) => (
                    <ItemRow key={i.key} item={i} onPick={props.onAdd} draggable />
                  ))}
                  {group === "Saved agents" && (
                    <Button size="small" startIcon={<SmartToyOutlined />} onClick={props.onAgents} sx={{ ml: 1, mb: 0.5 }}>
                      Manage agents
                    </Button>
                  )}
                </ul>
              </li>
            ))}
            {!query && !props.items.some((i) => i.group === "Saved agents") && (
              <Button size="small" startIcon={<SmartToyOutlined />} onClick={props.onAgents} sx={{ m: 1 }}>
                Make a saved agent
              </Button>
            )}
            {!found.length && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                Nothing called “{query}”.
              </Typography>
            )}
          </List>
        </>
      )}

      {tab === "blocs" && (
        <List dense sx={{ overflowY: "auto", px: 0.75, pt: 0, flex: 1 }}>
          <Box sx={{ p: 0.75 }}>
            <Button fullWidth variant="outlined" startIcon={<AddRounded />} onClick={props.onNew}>
              New bloc
            </Button>
          </Box>
          <ListSubheader sx={head}>Your blocs</ListSubheader>
          {props.blocs.map((b) => (
            <ListItemButton
              key={b.name}
              selected={b.name === props.current}
              onClick={() => props.onOpen(b.name)}
              sx={{ borderRadius: 1.5, gap: 1.25 }}
            >
              <Box sx={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0, bgcolor: dotColor(b) }} />
              <ListItemText
                primary={b.title || b.name}
                secondary={blocLine(b)}
                slotProps={{
                  primary: { variant: "body2", noWrap: true, sx: { fontWeight: 600 } },
                  secondary: { variant: "caption", noWrap: true, sx: { display: "block" } },
                }}
                sx={{ my: 0.25, minWidth: 0 }}
              />
            </ListItemButton>
          ))}
          {!props.blocs.length && (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
              None yet. Start from an example below.
            </Typography>
          )}
          <ListSubheader sx={head}>Start from an example</ListSubheader>
          {EXAMPLES.map(([label, about, text]) => (
            <ListItemButton key={label} onClick={() => props.onExample(label, text)} sx={{ borderRadius: 1.5 }}>
              <ListItemText
                primary={label}
                secondary={about}
                slotProps={{ primary: { variant: "body2", sx: { fontWeight: 600 } }, secondary: { variant: "caption" } }}
                sx={{ my: 0.25 }}
              />
            </ListItemButton>
          ))}
        </List>
      )}
    </Box>
  );
});

export default Palette;
