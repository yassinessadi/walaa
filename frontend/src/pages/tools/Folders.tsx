import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import FolderOutlined from "@mui/icons-material/FolderOutlined";
import { Alert, Box, Button, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type AllowedFolder } from "../../api";
import { messageOf, useNotify } from "../../notify";

/** The folders Walaa may use: nothing outside them, and nothing at all until you add one. */
export default function Folders({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [list, setList] = useState<AllowedFolder[] | null>(null);
  const [form, setForm] = useState({ name: "", path: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .folders()
      .then((r) => setList(r.folders))
      .catch(() => setList([]));
  }, []);
  const act = async (job: () => Promise<{ folders: AllowedFolder[] }>, ok: string) => {
    setBusy(true);
    try {
      setList((await job()).folders);
      say(ok);
      onChanged();
      return true;
    } catch (err) {
      say(messageOf(err), true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async () => {
    const name = form.name.trim().toLowerCase();
    if (await act(() => api.addFolder(name, form.path.trim()), `Walaa may now use “${name}”.`)) setForm({ name: "", path: "" });
  };
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Your folders
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Walaa only sees the folders you add here, by their short name: <code>pictures/2026/cat.png</code>. Nothing is ever
        deleted; moving a file, replacing one and downloading ask you first.
      </Typography>
      <Stack spacing={1}>
        {list?.map((f) => (
          <Paper key={f.name} variant="outlined" sx={{ p: 1.25 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <FolderOutlined color={f.exists ? "primary" : "disabled"} fontSize="small" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" className="mono" sx={{ fontWeight: 600 }}>
                  {f.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap component="div" title={f.path}>
                  {f.path}
                  {f.fromEnv ? " · from WALAA_FOLDERS" : ""}
                  {f.exists ? "" : " · not found"}
                </Typography>
              </Box>
              {!f.fromEnv && (
                <Tooltip title="Stop using it (its files stay)">
                  <IconButton
                    size="small"
                    disabled={busy}
                    onClick={() => act(() => api.removeFolder(f.name), `Walaa won't use “${f.name}” any more.`)}
                  >
                    <DeleteOutlineOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          </Paper>
        ))}
        {list?.length === 0 && <Alert severity="info">No folder yet: add one below.</Alert>}
        <Paper variant="outlined" sx={{ p: 1.5, borderStyle: "dashed" }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
            <TextField
              size="small"
              label="Name"
              placeholder="pictures"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              sx={{ width: 130 }}
              slotProps={{ htmlInput: { className: "mono", maxLength: 30 } }}
            />
            <TextField
              size="small"
              label="Folder on this computer"
              placeholder="C:\Users\you\Pictures"
              value={form.path}
              onChange={(e) => setForm({ ...form, path: e.target.value })}
              sx={{ flex: 1 }}
              slotProps={{ htmlInput: { dir: "ltr" } }}
            />
            <Button
              variant="contained"
              size="small"
              startIcon={<AddRounded />}
              disabled={busy || !form.name.trim() || form.path.trim().length < 2}
              onClick={add}
              sx={{ mt: 0.25 }}
            >
              Add
            </Button>
          </Stack>
        </Paper>
      </Stack>
    </Box>
  );
}
