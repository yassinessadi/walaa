import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import KeyOutlined from "@mui/icons-material/KeyOutlined";
import LinkRounded from "@mui/icons-material/LinkRounded";
import { Alert, Box, Button, Chip, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type WebAddress } from "../../api";
import { messageOf, useNotify } from "../../notify";

/** Your web addresses (webhooks), by name: a bloc or the Output panel can only send to these. */
export default function WebAddresses({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [list, setList] = useState<WebAddress[] | null>(null);
  const [form, setForm] = useState({ name: "", url: "", secret: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .webhooks()
      .then((r) => setList(r.webhooks))
      .catch(() => setList([]));
  }, []);
  const act = async (job: () => Promise<{ webhooks?: WebAddress[] } | unknown>, ok: string) => {
    setBusy(true);
    try {
      const r = (await job()) as { webhooks?: WebAddress[] };
      if (r?.webhooks) setList(r.webhooks);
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
    const name = form.name.trim().toLowerCase() || "default";
    if (await act(() => api.saveWebhook(name, form.url.trim(), form.secret.trim() || null), `Saved “${name}”, encrypted.`))
      setForm({ name: "", url: "", secret: "" });
  };
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Web addresses
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Where a run's data may be sent (n8n, Make, Zapier or your own server). A bloc picks one by its name, like{" "}
        <code>use tool webhook.send with hook = "crm", data = offers</code>. Every send asks you first.
      </Typography>
      <Stack spacing={1}>
        {list?.map((w) => (
          <Paper key={w.name} variant="outlined" sx={{ p: 1.25 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <LinkRounded color="primary" fontSize="small" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" className="mono" sx={{ fontWeight: 600 }}>
                  {w.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap component="div">
                  {w.host}
                  {w.fromEnv && w.env ? ` · from .env (${w.env})` : " · encrypted"}
                </Typography>
              </Box>
              {w.secret && <Chip size="small" variant="outlined" icon={<KeyOutlined />} label="secret" />}
              <Button
                size="small"
                disabled={busy}
                onClick={() => act(() => api.testWebhook(w.name), `Sent a test to “${w.name}”.`)}
              >
                Test
              </Button>
              {!w.fromEnv && (
                <Tooltip title="Remove">
                  <IconButton
                    size="small"
                    color="error"
                    disabled={busy}
                    onClick={() => act(() => api.deleteWebhook(w.name), `Removed “${w.name}”.`)}
                  >
                    <DeleteOutlineOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          </Paper>
        ))}
        {list?.length === 0 && <Alert severity="info">None yet: add one below.</Alert>}
        <Paper variant="outlined" sx={{ p: 1.5, borderStyle: "dashed" }}>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                label="Name"
                placeholder="default"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                sx={{ width: 140 }}
                slotProps={{ htmlInput: { className: "mono", maxLength: 30 } }}
              />
              <TextField
                size="small"
                label="Web address"
                placeholder="https://…"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField
              size="small"
              type="password"
              label="Secret (optional)"
              helperText="Sent as the X-Walaa-Secret header, so your server knows it's Walaa."
              value={form.secret}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
              autoComplete="new-password"
            />
            <Box>
              <Button
                variant="contained"
                size="small"
                startIcon={<AddRounded />}
                disabled={busy || form.url.trim().length < 8}
                onClick={add}
              >
                Add web address
              </Button>
            </Box>
          </Stack>
        </Paper>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
        https:// only (http:// for this computer or your home network). Or put it in the .env file as{" "}
        <code>WEBHOOK_CRM_URL=…</code> and <code>WEBHOOK_CRM_SECRET=…</code>.
      </Typography>
    </Box>
  );
}
