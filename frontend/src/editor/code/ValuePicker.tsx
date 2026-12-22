// "Insert a value": the names set by earlier steps, their parts, and what they held in the last
// run. Picking one puts it where the cursor was: {name.part} inside "text", a bare name elsewhere.
import DataObjectRounded from "@mui/icons-material/DataObjectRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import { Box, Button, Divider, ListItemText, ListSubheader, Menu, MenuItem, Tooltip, Typography } from "@mui/material";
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
