import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type DesktopApps } from "../../api";
import { messageOf, useNotify } from "../../notify";

const NAMES: Record<string, string> = {
  notepad: "Notepad",
  word: "Word",
  excel: "Excel",
  powerpoint: "PowerPoint",
  paint: "Paint",
  calculator: "Calculator",
};

/** Which desktop apps Walaa may open, read and press buttons in. None until you tick one. */
export default function DesktopAppsPanel({ onChanged }: { onChanged: () => void }) {
  const say = useNotify();
  const [state, setState] = useState<DesktopApps | null>(null);
  const [exe, setExe] = useState("");
  useEffect(() => {
    api
      .desktopApps()
      .then(setState)
      .catch(() => setState(null));
  }, []);
  if (!state) return null;
  const save = async (apps: string[]) => {
    try {
      setState(await api.setDesktopApps(apps));
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const toggle = (a: string, on: boolean) => save(on ? [...state.apps, a] : state.apps.filter((x) => x !== a));
  const custom = state.apps.filter((a) => !state.known.includes(a));
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Apps Walaa may use
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Walaa finds buttons and fields by their names, like a screen reader, never by where they are on the screen. It never types
        in password fields; buttons that send, delete, pay, buy or post, and unusual keys, ask you first. It doesn't close apps.
      </Typography>
      {!state.works && <Alert severity="info">This works when Walaa runs on your Windows computer, not on a server.</Alert>}
      <Stack direction="row" sx={{ flexWrap: "wrap" }}>
        {state.known.map((a) => (
          <FormControlLabel
            key={a}
            control={<Checkbox size="small" checked={state.apps.includes(a)} onChange={(e) => toggle(a, e.target.checked)} />}
            label={NAMES[a] ?? a}
          />
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
        {custom.map((a) => (
          <Chip key={a} label={a} className="mono" size="small" onDelete={() => toggle(a, false)} />
        ))}
        <TextField
          size="small"
          label="Another app (its .exe)"
          placeholder="photoshop.exe"
          value={exe}
          onChange={(e) => setExe(e.target.value)}
          slotProps={{ htmlInput: { className: "mono", dir: "ltr" } }}
        />
        <Button
          size="small"
          disabled={!/\.exe$/i.test(exe.trim())}
          onClick={() => save([...state.apps, exe.trim().toLowerCase()]).then(() => setExe(""))}
        >
          Allow
        </Button>
      </Stack>
    </Box>
  );
}
