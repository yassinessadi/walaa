import ArrowDropDownRounded from "@mui/icons-material/ArrowDropDownRounded";
import { IconButton, ListSubheader, Menu, MenuItem, Tooltip } from "@mui/material";
import { useState } from "react";
import { api, type Pair, type ToolChoices } from "../api";

/** A bloc value as text: "quoted" stays quoted, a bare name (a value of an earlier step) can't be looked up. */
const plain = (v: string) => (/^".*"$/.test(v.trim()) ? v.trim().slice(1, -1) : "");

/** ▾ beside a value: pick it from a list (the apps you allowed, the buttons of the open window…) instead of guessing. */
export default function ChoiceButton(props: {
  tool?: string;
  action?: string;
  param: string;
  values: Pair[];
  onPick: (v: string) => void;
  /** Where the list comes from, when it isn't a tool's value (a bloc's input). */
  fetch?: (values: Record<string, string>) => Promise<ToolChoices>;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [got, setGot] = useState<ToolChoices | null>(null);
  const [busy, setBusy] = useState(false);
  const values = () => Object.fromEntries(props.values.filter(([k]) => k && k !== props.param).map(([k, v]) => [k, plain(v)]));
  const load = async () => {
    setBusy(true);
    try {
      setGot(
        await (props.fetch
          ? props.fetch(values())
          : api.toolChoices(props.tool ?? "", props.action ?? "", props.param, values())),
      );
    } catch {
      setGot({ choices: [], hint: "couldn't get the list" });
    } finally {
      setBusy(false);
    }
  };
  const openApp = async (app: string) => {
    setBusy(true);
    try {
      await api.tryTool("desktop", "open", { app });
      await new Promise((r) => setTimeout(r, 1500)); // its window takes a moment
    } catch {
      /* the list below says what's wrong */
    }
    await load();
  };
  return (
    <>
      <Tooltip title={`Pick ${props.param} from a list`}>
        <IconButton
          size="small"
          aria-label={`Pick ${props.param}`}
          onClick={(e) => {
            setAnchor(e.currentTarget);
            load();
          }}
        >
          <ArrowDropDownRounded fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 360 } } }}>
        {busy && <MenuItem disabled>Looking…</MenuItem>}
        {!busy && got?.hint && <ListSubheader sx={{ lineHeight: 1.6, py: 1 }}>{got.hint}</ListSubheader>}
        {!busy && got?.open && <MenuItem onClick={() => openApp(got.open!)}>Open {got.open} now</MenuItem>}
        {!busy &&
          got?.choices.map((c) => (
            <MenuItem
              key={c.value}
              onClick={() => {
                props.onPick(`"${c.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
                setAnchor(null);
              }}
              sx={c.risky ? { color: "warning.main" } : undefined}
            >
              {c.label ?? c.value}
              {c.risky ? " · asks you first" : ""}
            </MenuItem>
          ))}
      </Menu>
    </>
  );
}
