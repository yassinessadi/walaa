import FileUploadOutlined from "@mui/icons-material/FileUploadOutlined";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import SearchRounded from "@mui/icons-material/SearchRounded";
import { useEffect, useRef, useState } from "react";
import { api, type BrandIcon, type Icon } from "../../api";
import { messageOf } from "../../notify";
import { ToolIcon } from "./parts";

const MAX_BYTES = 256 * 1024;

/** The file as base64 (what the server wants), or an error to show. */
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_BYTES) return reject(new Error("That picture is too big: at most 256 KB (64 KB for an SVG)."));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(new Error("Couldn't read that file."));
    r.readAsDataURL(file);
  });
}

/**
 * Pick an icon. With `name` it is saved for that tool (or "account:<name>") at once: a logo, your own
 * SVG or PNG, or back to its own. Without `name` it only gives back the logo chosen (for a connector's file).
 */
export default function IconPicker({
  name,
  current,
  onPicked,
  onClose,
}: {
  name?: string;
  current?: Icon | null;
  onPicked: (icon: Icon | null, slug: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<BrandIcon[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      api
        .brandIcons(q, 120)
        .then(setList)
        .catch((e) => setError(messageOf(e)));
    }, 150);
    return () => window.clearTimeout(t);
  }, [q]);

  const save = async (job: () => Promise<{ icon: Icon | null }>, slug: string) => {
    setBusy(true);
    setError("");
    try {
      onPicked((await job()).icon, slug);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = (b: BrandIcon) =>
    name ? save(() => api.setToolIcon(name, { brand: b.slug }), b.slug) : onPicked({ kind: "brand", ...b }, b.slug);
  const upload = async (f: File | undefined) => {
    if (!f || !name) return;
    try {
      const data = await readFile(f);
      await save(() => api.setToolIcon(name, { file: data }), "");
    } catch (e) {
      setError(messageOf(e));
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Choose an icon</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            size="small"
            autoFocus
            placeholder="Search logos: github, google, shopify…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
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
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(64px, 1fr))",
              gap: 1,
              maxHeight: 320,
              overflowY: "auto",
              p: 0.5,
            }}
          >
            {list.map((b) => (
              <Tooltip key={b.slug} title={b.title}>
                <ButtonBase
                  disabled={busy}
                  onClick={() => pick(b)}
                  sx={{
                    borderRadius: 2,
                    p: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: 0.5,
                    outline: current?.kind === "brand" && current.slug === b.slug ? 2 : 0,
                    outlineColor: "primary.main",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                >
                  <ToolIcon name={b.slug} icon={{ kind: "brand", ...b }} size={36} />
                  <Typography variant="caption" noWrap sx={{ maxWidth: 64 }}>
                    {b.title}
                  </Typography>
                </ButtonBase>
              </Tooltip>
            ))}
            {list.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ gridColumn: "1 / -1", p: 1 }}>
                No logo with that name{name ? ": give your own picture instead." : "."}
              </Typography>
            )}
          </Box>
          <Typography variant="caption" color="text.secondary">
            Logos from Simple Icons (CC0). Brand names and logos belong to their owners. Walaa never downloads icons from the
            internet.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>
        {name && (
          <>
            <input
              ref={file}
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              hidden
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button startIcon={<FileUploadOutlined />} disabled={busy} onClick={() => file.current?.click()}>
              Your own (SVG or PNG)
            </Button>
            <Button disabled={busy || !current?.mine} onClick={() => save(() => api.resetToolIcon(name), "")}>
              Back to its own
            </Button>
          </>
        )}
        {!name && <Button onClick={() => onPicked(null, "")}>No logo</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
