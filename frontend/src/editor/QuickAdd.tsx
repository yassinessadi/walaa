import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Box,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Popover,
  TextField,
  Typography,
} from "@mui/material";
import { useMemo, useState } from "react";
import { StepIcon } from "./icons";
import { colorOf } from "./steps";
import { grouped, search, type Item } from "./templates";
import { ToolIcon } from "../pages/tools/parts";

/** The square with a step's icon, in its color. */
export function IconTile({ kind, size = 32 }: { kind: string; size?: number }) {
  const c = colorOf(kind);
  return (
    <Box
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: 1.5,
        display: "grid",
        placeItems: "center",
        color: c,
        bgcolor: `color-mix(in srgb, ${c} 14%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 35%, transparent)`,
      }}
    >
      <StepIcon kind={kind} sx={{ fontSize: size * 0.56 }} />
    </Box>
  );
}

/** One thing you can add, in a list: icon, name, what it does. Drag it to the canvas or click it. */
export function ItemRow({ item, onPick, draggable }: { item: Item; onPick: (i: Item) => void; draggable?: boolean }) {
  return (
    <ListItemButton
      dense
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/walaa", JSON.stringify(item.template));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onPick(item)}
      title={item.off ? `${item.hint}\nNot ready: ${item.off}` : item.hint}
      sx={{ borderRadius: 1.5, gap: 1.25, py: 0.5, opacity: item.off ? 0.6 : 1, cursor: draggable ? "grab" : "pointer" }}
    >
      <ListItemIcon sx={{ minWidth: 0 }}>
        {item.tool ? <ToolIcon name={item.tool} icon={item.icon} size={32} /> : <IconTile kind={item.kind} />}
      </ListItemIcon>
      <ListItemText
        primary={item.label}
        secondary={item.off ? `Not ready: ${item.off}` : item.hint}
        slotProps={{
          primary: { variant: "body2", noWrap: true, sx: { fontWeight: 600 } },
          secondary: { variant: "caption", noWrap: true, sx: { display: "block" } },
        }}
        sx={{ my: 0, minWidth: 0 }}
      />
    </ListItemButton>
  );
}

/** The "+" menu: find a step by name and it is added where you pressed. */
export default function QuickAdd(props: {
  anchor: HTMLElement | null;
  items: Item[];
  onPick: (i: Item) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const found = useMemo(() => grouped(search(props.items, query)), [props.items, query]);
  const first = found[0]?.[1][0];
  return (
    <Popover
      open={!!props.anchor}
      anchorEl={props.anchor}
      onClose={props.onClose}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      transformOrigin={{ vertical: "top", horizontal: "center" }}
      slotProps={{
        paper: { sx: { width: 340, maxHeight: 440, display: "flex", flexDirection: "column" } },
        transition: { onExited: () => setQuery("") },
      }}
    >
      <Box sx={{ p: 1.25, borderBottom: 1, borderColor: "divider" }}>
        <TextField
          autoFocus
          fullWidth
          size="small"
          placeholder="Search steps and tools…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && first) props.onPick(first);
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
      </Box>
      <List dense sx={{ overflowY: "auto", px: 0.75, py: 0 }}>
        {found.map(([group, items]) => (
          <li key={group}>
            <ul style={{ padding: 0 }}>
              <ListSubheader sx={{ lineHeight: "30px", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {group}
              </ListSubheader>
              {items.map((i) => (
                <ItemRow key={i.key} item={i} onPick={props.onPick} />
              ))}
            </ul>
          </li>
        ))}
        {!found.length && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            Nothing called “{query}”.
          </Typography>
        )}
      </List>
    </Popover>
  );
}
