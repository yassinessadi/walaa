// "Insert a value": the names set by earlier steps, their parts, and what they held in the last
// run. Picking one puts it where the cursor was: {name.part} inside "text", a bare name elsewhere.
import DataObjectRounded from "@mui/icons-material/DataObjectRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import {
  Box,
  Button,
  Chip,
  Divider,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import type { DragEvent } from "react";
import { useState, type RefObject } from "react";
import { fieldsOf, inPlainText, namesBefore, type ValueShape } from "./blocLang";

type Box_ = HTMLInputElement | HTMLTextAreaElement;

/** Put `path` into the field at its cursor, as the bloc wants it there, and tell React. */
export function insertValue(el: Box_, path: string) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const before = el.value.slice(0, start);
  const asText = el.dataset.text === "1" || inPlainText(before);
  const piece = asText ? `{${path}}` : path;
  const next = before + piece + el.value.slice(end);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
  const at = start + piece.length;
  el.setSelectionRange(at, at);
}

interface Props {
  /** The whole bloc, and the line of this step in it (names set above it are offered). */
  code: string;
  line: number;
  values: Record<string, ValueShape>;
  /** The field the person was last in. */
  target: RefObject<Box_ | null>;
}

export default function ValuePicker({ code, line, values, target }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const all = namesBefore(code, line || Number.MAX_SAFE_INTEGER);
  const names = [...all.filter((n) => n.line), ...all.filter((n) => !n.line)]; // this bloc's names first
  const pick = (path: string) => {
    if (target.current) insertValue(target.current, path);
    setAnchor(null);
    setOpen(null);
  };
  return (
    <>
      <Tooltip title="A value from an earlier step, put where your cursor is">
        <Button
          size="small"
          variant="outlined"
          startIcon={<DataObjectRounded />}
          // keep the cursor in the field
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => setAnchor(e.currentTarget)}
        >
          Insert a value
        </Button>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => (setAnchor(null), setOpen(null))}
        slotProps={{ paper: { sx: { maxHeight: 420, minWidth: 280, maxWidth: 380 } } }}
      >
        {names.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
            No step before this one names a value yet. Give a step a name with “-&gt; name”.
          </Typography>
        )}
        {names.map((n) => {
          const shape = values[n.name];
          const fields = fieldsOf(n.name, code, line || Number.MAX_SAFE_INTEGER, values);
          const expanded = open === n.name;
          return (
            <Box key={n.name}>
              <MenuItem onClick={() => pick(n.name)} dense>
                <ListItemText
                  primary={<span className="mono">{n.name}</span>}
                  secondary={
                    <>
                      {n.line ? `${n.kind} · line ${n.line}` : n.kind}
                      {shape && (
                        <Typography component="span" variant="caption" sx={{ display: "block", opacity: 0.8 }} dir="auto" noWrap>
                          Last run: {shape.preview}
                        </Typography>
                      )}
                    </>
                  }
                />
                {fields.length > 0 && (
                  <Button
                    size="small"
                    sx={{ minWidth: 0, ml: 1 }}
                    endIcon={<ChevronRightRounded sx={{ transform: expanded ? "rotate(90deg)" : undefined }} />}
                    onClick={(e) => (e.stopPropagation(), setOpen(expanded ? null : n.name))}
                  >
                    parts
                  </Button>
                )}
              </MenuItem>
              {expanded && (
                <Box sx={{ pl: 2 }}>
                  <ListSubheader sx={{ lineHeight: "28px", bgcolor: "transparent" }}>{n.name}.…</ListSubheader>
                  {fields.map((f) => (
                    <MenuItem key={f} dense onClick={() => pick(`${n.name}.${f}`)}>
                      <span className="mono">{`${n.name}.${f}`}</span>
                    </MenuItem>
                  ))}
                  <Divider />
                </Box>
              )}
            </Box>
          );
        })}
      </Menu>
    </>
  );
}

/** What a dragged value carries (the path, like offers.cheapest.price). */
export const VALUE_TYPE = "application/x-walaa-value";

export function startDrag(e: DragEvent, path: string) {
  e.dataTransfer.setData(VALUE_TYPE, path);
  e.dataTransfer.setData("text/plain", path);
  e.dataTransfer.effectAllowed = "copy";
}

/** A value dropped on a field: put it where the bloc wants it ({…} in text, a bare name elsewhere). */
export function dropValue(e: DragEvent): boolean {
  const path = e.dataTransfer.getData(VALUE_TYPE);
  const el = e.target as HTMLElement;
  if (!path || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.dataset.value) return false;
  e.preventDefault();
  if (document.activeElement !== el) {
    // Not typing in it yet: drop at the end, or inside the closing quote of a line like tell me "hi".
    const end = el.value.length;
    const at = el.value.endsWith('"') && (el.value.match(/"/g) || []).length % 2 === 0 ? end - 1 : end;
    el.focus();
    el.setSelectionRange(at, at);
  }
  insertValue(el, path);
  return true;
}

/** The values set before this step, as chips to drag onto a field (click one for its parts). */
export function DragValues({ code, line, values }: { code: string; line: number; values: Record<string, ValueShape> }) {
  const [open, setOpen] = useState<string | null>(null);
  const set = namesBefore(code, line || Number.MAX_SAFE_INTEGER).filter((n) => n.line > 0);
  if (!set.length) return null;
  // it: whatever the step just above gave (once a step above gives a result)
  const names = set.some((n) => n.kind !== "input" && n.kind !== "set")
    ? [...set, { name: "it", line: 0, kind: "the last step's result" }]
    : set;
  const parts = open ? fieldsOf(open, code, line || Number.MAX_SAFE_INTEGER, values) : [];
  return (
    <Box className="drag-values">
      <Typography variant="caption" color="text.secondary">
        Drag a value onto a field:
      </Typography>
      <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5, mt: 0.5 }}>
        {names.map((n) => (
          <Chip
            key={n.name}
            size="small"
            label={n.name}
            className="mono"
            variant={open === n.name ? "filled" : "outlined"}
            color="primary"
            draggable
            onDragStart={(e) => startDrag(e, n.name)}
            onClick={() => setOpen(open === n.name ? null : n.name)}
            title={`${n.kind}, line ${n.line}${values[n.name] ? ` · last run: ${values[n.name].preview}` : ""}`}
          />
        ))}
      </Stack>
      {open && parts.length > 0 && (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5, mt: 0.5 }}>
          {parts.map((f) => (
            <Chip
              key={f}
              size="small"
              label={`${open}.${f}`}
              className="mono"
              variant="outlined"
              draggable
              onDragStart={(e) => startDrag(e, `${open}.${f}`)}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}
