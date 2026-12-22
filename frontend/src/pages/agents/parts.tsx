import AddRounded from "@mui/icons-material/AddRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import { Alert, Autocomplete, Box, Button, Chip, IconButton, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { useState, type ReactNode } from "react";
import type { Models } from "../../api";
import { hueOf } from "../tools/parts";

/** The round mark of an agent: the same color for the same name. */
export function AgentAvatar({ name, size = 44 }: { name: string; size?: number }) {
  const c = hueOf(name || "agent");
  return (
    <Box
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        display: "grid",
        placeItems: "center",
        color: c,
        bgcolor: `color-mix(in srgb, ${c} 14%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 30%, transparent)`,
      }}
    >
      <SmartToyOutlined sx={{ fontSize: size * 0.55 }} />
    </Box>
  );
}

/** One part of the agent's page: a numbered title, a line on what it is for, then the fields. */
export function Section(props: { n: number; title: string; about: string; id?: string; children: ReactNode; end?: ReactNode }) {
  return (
    <Paper variant="outlined" id={props.id} sx={{ p: { xs: 2, md: 2.5 }, scrollMarginTop: 80 }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start", mb: 2 }}>
        <Box
          sx={{
            width: 26,
            height: 26,
            flexShrink: 0,
            borderRadius: "50%",
            display: "grid",
            placeItems: "center",
            fontSize: 13,
            fontWeight: 700,
            color: "primary.contrastText",
            bgcolor: "primary.main",
          }}
        >
          {props.n}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" sx={{ lineHeight: 1.3 }}>
            {props.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {props.about}
          </Typography>
        </Box>
        {props.end}
      </Stack>
      {props.children}
    </Paper>
  );
}

/** Which AI the agent thinks with: the one in Settings, or its own (a cloud AI or a model on this computer). */
export function ModelSelect(props: {
  value: [string, string] | null;
  models: Models | null;
  onChange: (m: [string, string] | null) => void;
}) {
  const { value, models, onChange } = props;
  const provider = value?.[0] ?? "";
  const info = models?.providers.find((p) => p.id === provider);
  const settingsLabel = models?.providers.find((p) => p.id === models.default)?.label;
  const choices = provider === "local" ? (models?.local ?? []) : info?.model ? [info.model] : [];
  return (
    <Stack spacing={1}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
        <TextField
          select
          size="small"
          label="AI"
          value={provider}
          onChange={(e) => onChange(e.target.value ? [e.target.value, ""] : null)}
          sx={{ minWidth: 220 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        >
          <MenuItem value="">{`As in Settings${settingsLabel ? ` (${settingsLabel})` : ""}`}</MenuItem>
          {(models?.providers ?? []).map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.label}
              {p.ready || p.id === "local" ? "" : " (not connected)"}
            </MenuItem>
          ))}
        </TextField>
        {value && (
          <Autocomplete
            freeSolo
            size="small"
            options={choices}
            inputValue={value[1]}
            onInputChange={(_, v) => onChange([provider, v.trim()])}
            sx={{ flex: 1 }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Model"
                placeholder={info?.model || (provider === "local" ? "qwen2.5:7b" : "its model in Settings")}
              />
            )}
          />
        )}
      </Stack>
      {value && info && !info.ready && provider !== "local" && (
        <Alert severity="warning" variant="outlined" sx={{ py: 0 }}>
          Connect {info.label} in Settings → AI first.
        </Alert>
      )}
    </Stack>
  );
}

/** Rules people often give their agents: one click adds one. */
export const RULE_IDEAS = [
  "Answer in the language of the task",
  "Say where each fact comes from",
  "Never guess: say when you don't know",
  "Keep the answer under 10 lines",
  "Check with another agent before you answer",
  "Ask me before anything that costs money",
];

/** A short list of lines you add, change and remove (what an agent only does, its sources…). */
export function LineList(props: {
  label: string;
  items: string[];
  max: number;
  placeholder: string;
  onChange: (items: string[]) => void;
  ideas?: string[];
  mono?: boolean;
  maxLength?: number;
}) {
  const [line, setLine] = useState("");
  const add = (v: string) => {
    const x = v.trim();
    if (!x || props.items.includes(x) || props.items.length >= props.max) return;
    props.onChange([...props.items, x]);
    setLine("");
  };
  const font = props.mono ? { fontFamily: "'JetBrains Mono', monospace", fontSize: 13 } : undefined;
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        {props.label} ({props.items.length}/{props.max})
      </Typography>
      <Stack spacing={1}>
        {props.items.map((item, i) => (
          <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <TextField
              size="small"
              fullWidth
              value={item}
              onChange={(e) => props.onChange(props.items.map((x, j) => (j === i ? e.target.value : x)))}
              slotProps={{ htmlInput: { dir: "auto", maxLength: props.maxLength ?? 300, style: font } }}
            />
            <IconButton size="small" aria-label="Remove" onClick={() => props.onChange(props.items.filter((_, j) => j !== i))}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        ))}
        {props.items.length < props.max && (
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              fullWidth
              placeholder={props.placeholder}
              value={line}
              onChange={(e) => setLine(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add(line)}
              slotProps={{ htmlInput: { dir: "auto", maxLength: props.maxLength ?? 300, style: font } }}
            />
            <Button startIcon={<AddRounded />} onClick={() => add(line)} disabled={!line.trim()}>
              Add
            </Button>
          </Stack>
        )}
        {!!props.ideas?.length && (
          <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", rowGap: 0.75 }}>
            {props.ideas
              .filter((x) => !props.items.includes(x))
              .map((x) => (
                <Chip key={x} size="small" variant="outlined" icon={<AddRounded />} label={x} onClick={() => add(x)} />
              ))}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
