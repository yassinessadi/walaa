import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { api, type Address } from "../../api";
import { messageOf, useNotify } from "../../notify";

/** One address: change it, or put the default back. */
function Row({ a, onSaved }: { a: Address; onSaved: (rows: Address[]) => void }) {
  const say = useNotify();
  const [value, setValue] = useState(a.url);
  useEffect(() => setValue(a.url), [a.url]);
  const run = async (job: () => Promise<{ addresses: Address[] }>, ok: string) => {
    try {
      onSaved((await job()).addresses);
      say(ok);
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5, mb: 1 }}>
        <Typography sx={{ fontWeight: 600 }}>{a.about}</Typography>
        <Chip size="small" variant="outlined" className="mono" label={a.name} />
        {a.changed && <Chip size="small" color="primary" label="changed" />}
        {a.sendsKey && <Chip size="small" color="warning" variant="outlined" label="gets your key" />}
      </Stack>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
        <TextField
          size="small"
          fullWidth
          value={value}
          onChange={(e) => setValue(e.target.value)}
          slotProps={{ htmlInput: { className: "mono", spellCheck: false, "aria-label": a.about } }}
        />
        <Stack direction="row" spacing={1}>
          <Button
            variant="outlined"
            disabled={value.trim() === a.url}
            onClick={() => run(() => api.changeAddress(a.name, value.trim()), `${a.name} changed`)}
          >
            Save
          </Button>
          {a.changed && (
            <Button color="inherit" onClick={() => run(() => api.resetAddress(a.name), `${a.name} is back to the default`)}>
              Reset
            </Button>
          )}
        </Stack>
      </Stack>
      {a.changed && (
        <Typography variant="caption" color="text.secondary" className="mono" sx={{ display: "block", mt: 0.5 }}>
          Default: {a.default}
        </Typography>
      )}
    </Paper>
  );
}

/** Every web address and model file the built-in tools use: change one when an API moves, no code. */
export default function Addresses() {
  const [rows, setRows] = useState<Address[] | null>(null);
  useEffect(() => {
    api
      .addresses()
      .then((r) => setRows(r.addresses))
      .catch(() => setRows([]));
  }, []);
  if (!rows) return null;
  const groups = [...new Set(rows.map((r) => r.group))];
  return (
    <Stack spacing={2.5}>
      <Alert severity="info">
        When an API moves or a newer model comes out, change its address here: no code. Yours are kept in data/addresses.json and
        an update of Walaa never overwrites them; Reset puts the default back. Only https:// (or http://localhost). Addresses
        marked “gets your key” receive your key or Google sign-in: change them only to a place you trust. A new model file must
        work like the old one (same kind of model).
      </Alert>
      {groups.map((g) => (
        <Box key={g}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
            {g}
          </Typography>
          <Stack spacing={1}>
            {rows
              .filter((r) => r.group === g)
              .map((a) => (
                <Row key={a.name} a={a} onSaved={setRows} />
              ))}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}
