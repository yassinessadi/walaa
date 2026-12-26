import AddRounded from "@mui/icons-material/AddRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { api, type Service, type ServiceField } from "../api";
import { KINDS as ALL_KINDS, KIND_HELP, type Kind } from "./inputSpec";

const KINDS = ALL_KINDS.filter((k) => k !== "one of"); // a service value has no list of its own words
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const EMPTY: Service = { name: "", title: "", about: "", fields: [{ key: "folder", kind: "folder", value: "", about: "" }] };

interface Props {
  services: Service[];
  onClose: () => void;
  onChanged: () => void;
  /** Add "use service <name>" to the bloc open now. */
  onUse?: (name: string) => void;
  start?: string | null;
}

/** Services, like NiFi's: values you set once (a folder, a model…) that many blocs read as shop.folder. */
export default function ServicesDialog(props: Props) {
  const [picked, setPicked] = useState<string | null>(props.start ?? props.services[0]?.name ?? null);
  const [form, setForm] = useState<Service>(EMPTY);
  const [status, setStatus] = useState("");
  const [sure, setSure] = useState(false);
  const isNew = picked === null;

  useEffect(() => {
    const s = props.services.find((x) => x.name === picked);
    setForm(s ? structuredClone(s) : EMPTY);
    setStatus("");
    setSure(false);
  }, [picked, props.services]);

  const setField = (i: number, patch: Partial<ServiceField>) =>
    setForm((f) => ({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));

  const save = async () => {
    const name = form.name.trim();
    if (!NAME.test(name)) return setStatus("The name is small letters, digits and _, like shop or pictures");
    try {
      await api.saveService(name, { title: form.title, about: form.about, fields: form.fields.filter((f) => f.key.trim()) });
      setStatus(`Saved. Blocs read it as ${name}.${form.fields[0]?.key || "folder"}`);
      props.onChanged();
      setPicked(name);
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const remove = async () => {
    if (!sure) return setSure(true);
    try {
      await api.deleteService(form.name);
      setPicked(null);
      props.onChanged();
      setStatus("Moved to the trash");
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="md" slotProps={{ paper: { className: "glass-dialog" } }}>
      <Stack direction="row" sx={{ alignItems: "flex-start", px: 2.5, pt: 2, pb: 1.5, gap: 1 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Services
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Values you set once, like a folder or a model, that many blocs use. Change it here and every bloc follows. Never
            passwords or keys: Settings keeps those.
          </Typography>
        </Box>
        <IconButton onClick={props.onClose} aria-label="Close">
          <CloseRounded />
        </IconButton>
      </Stack>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", sm: "210px 1fr" },
          minHeight: 420,
          borderTop: 1,
          borderColor: "divider",
        }}
      >
        <Box sx={{ borderRight: { sm: 1 }, borderColor: "divider", p: 1 }}>
          <Button
            fullWidth
            startIcon={<AddRounded />}
            onClick={() => setPicked(null)}
            sx={{ justifyContent: "flex-start", mb: 0.5 }}
          >
            New service
          </Button>
          <List dense disablePadding>
            {props.services.map((s) => (
              <ListItemButton
                key={s.name}
                selected={s.name === picked}
                onClick={() => setPicked(s.name)}
                sx={{ borderRadius: 2 }}
              >
                <ListItemText
                  primary={s.title || s.name}
                  secondary={`${s.name}${s.plugin ? ` · from ${s.plugin}` : ""}`}
                  slotProps={{ secondary: { className: "mono" } }}
                />
              </ListItemButton>
            ))}
          </List>
          {!props.services.length && (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
              None yet. Make one, like shop with the folder of your photos.
            </Typography>
          )}
        </Box>
        <Stack spacing={1.5} sx={{ p: 2, minWidth: 0 }}>
          {form.plugin && (
            <Alert severity="info" variant="outlined">
              The plugin {form.plugin} brings it. Saving makes a copy of your own, which wins.
            </Alert>
          )}
          <Stack direction="row" spacing={1}>
            <TextField
              label="Name (blocs use it)"
              value={form.name}
              disabled={!isNew}
              onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })}
              helperText={isNew ? "Like shop: a bloc says use service shop" : `use service ${form.name}`}
              slotProps={{ htmlInput: { className: "mono" } }}
              sx={{ width: 220 }}
            />
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth />
          </Stack>
          <TextField label="What it is for" value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} />
          <Typography variant="overline" color="text.secondary">
            Its values
          </Typography>
          {form.fields.map((f, i) => (
            <Box key={i} className="service-field">
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <TextField
                  size="small"
                  label="Key"
                  value={f.key}
                  onChange={(e) => setField(i, { key: e.target.value.replace(/\W/g, "_") })}
                  slotProps={{ htmlInput: { className: "mono" } }}
                  sx={{ width: 140, flexShrink: 0 }}
                />
                <TextField
                  size="small"
                  select
                  label="Kind"
                  value={f.kind}
                  onChange={(e) => setField(i, { kind: e.target.value })}
                  sx={{ width: 130, flexShrink: 0 }}
                >
                  {KINDS.map((k) => (
                    <MenuItem key={k} value={k}>
                      <Tooltip title={KIND_HELP[k as Kind]} placement="right">
                        <span>{k}</span>
                      </Tooltip>
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  size="small"
                  label="Value"
                  value={f.value}
                  onChange={(e) => setField(i, { value: e.target.value })}
                  placeholder={KIND_HELP[f.kind as Kind]}
                  slotProps={{ htmlInput: { dir: "auto" } }}
                  fullWidth
                />
                <IconButton
                  size="small"
                  aria-label="Remove"
                  onClick={() => setForm({ ...form, fields: form.fields.filter((_, j) => j !== i) })}
                >
                  <CloseRounded fontSize="small" />
                </IconButton>
              </Stack>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 0.75 }}>
                <Chip size="small" className="mono" label={`${form.name || "name"}.${f.key || "key"}`} />
                <TextField
                  size="small"
                  variant="standard"
                  placeholder="What it is for (its ⓘ)"
                  value={f.about}
                  onChange={(e) => setField(i, { about: e.target.value })}
                  fullWidth
                />
              </Stack>
            </Box>
          ))}
          <Box>
            <Button
              size="small"
              startIcon={<AddRounded />}
              onClick={() => setForm({ ...form, fields: [...form.fields, { key: "", kind: "text", value: "", about: "" }] })}
            >
              Add a value
            </Button>
          </Box>
          {!!form.usedBy?.length && (
            <Typography variant="body2" color="text.secondary">
              Used by: {form.usedBy.join(", ")}
            </Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", pt: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              {status}
            </Typography>
            {!isNew && !form.plugin && (
              <Button color="error" startIcon={<DeleteOutlineOutlined />} onClick={remove}>
                {sure ? "Sure? Move to the trash" : "Delete"}
              </Button>
            )}
            {!isNew && props.onUse && <Button onClick={() => props.onUse?.(form.name)}>Use in this bloc</Button>}
            <Button variant="contained" disableElevation onClick={save}>
              Save
            </Button>
          </Stack>
        </Stack>
      </Box>
    </Dialog>
  );
}
