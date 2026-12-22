import { Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type OpenWith } from "../../api";
import { messageOf, useNotify } from "../../notify";

const COMMON = [".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".png", ".jpg", ".pdf"];

/** Which app opens each kind of file when a bloc opens one: Word, VS Code… or Windows' default. */
export default function OpenWithPanel() {
  const say = useNotify();
  const [state, setState] = useState<OpenWith | null>(null);
  const [ext, setExt] = useState("");
  useEffect(() => {
    api
      .openWith()
      .then(setState)
      .catch(() => setState(null));
  }, []);
  if (!state) return null;
  const choose = async (kind: string, app: string) => {
    try {
      setState(await api.setOpenWith(kind.replace(/^\./, ""), app));
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const kinds = [...new Set([...COMMON, ...Object.keys(state.choices)])];
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Open with
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        The app a bloc opens each kind of file in. One step can choose another: <code>app = "vscode"</code>. From Telegram:{" "}
        <code>/openwith txt vscode</code>.
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 1 }}>
        {kinds.map((k) => (
          <TextField
            key={k}
            select
            size="small"
            label={k}
            value={state.choices[k] ?? "default"}
            onChange={(e) => choose(k, e.target.value)}
          >
            {state.apps.map((a) => (
              <MenuItem key={a.name} value={a.name} disabled={!a.found}>
                {a.label}
                {a.found ? "" : " (not installed)"}
              </MenuItem>
            ))}
          </TextField>
        ))}
      </Box>
      <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "center" }}>
        <TextField
          size="small"
          label="Another kind (its ending)"
          placeholder="html"
          value={ext}
          onChange={(e) => setExt(e.target.value)}
          slotProps={{ htmlInput: { className: "mono", maxLength: 11 } }}
        />
        <Button
          size="small"
          disabled={!/^\.?[a-z0-9]{1,10}$/i.test(ext.trim())}
          onClick={() => choose(ext.trim().toLowerCase(), "notepad").then(() => setExt(""))}
        >
          Add
        </Button>
      </Stack>
    </Box>
  );
}
