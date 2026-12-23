import CheckRounded from "@mui/icons-material/CheckRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import { Box, Chip, InputAdornment, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useState } from "react";
import type { BlocInfo, Tool } from "../../api";
import { ToolIcon } from "../tools/parts";

const BASICS: [string, string, string][] = [
  ["find", "Search the web", "find"],
  ["read page", "Read a web page", "read page"],
  ["tell me", "Send you a message", "tell me"],
  ["ask me", "Ask you a yes/no question", "ask me"],
];

/** A chip that is on (filled, with a tick) or off; the line it adds is in its tooltip. */
function Pick(props: { on: boolean; label: string; hint: string; onClick: () => void }) {
  return (
    <Tooltip title={props.hint} arrow>
      <Chip
        size="small"
        label={props.label}
        color={props.on ? "primary" : "default"}
        variant={props.on ? "filled" : "outlined"}
        icon={props.on ? <CheckRounded /> : undefined}
        onClick={props.onClick}
        sx={{ maxWidth: "100%", fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}
      />
    </Tooltip>
  );
}

function Title({ text, n }: { text: string; n: number }) {
  return (
    <Typography variant="overline" color="text.secondary" sx={{ display: "block", lineHeight: 2 }}>
      {text}
      {n > 0 && ` · ${n} on`}
    </Typography>
  );
}

/** What an agent may use: the basics, each tool with its actions, your skills and blocs. Risky actions are never offered. */
export default function Abilities(props: {
  tools: Tool[];
  skills: string[];
  blocs: BlocInfo[];
  value: string[];
  onToggle: (t: string) => void;
}) {
  const { value, onToggle } = props;
  const [q, setQ] = useState("");
  const has = (text: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
  const tools = props.tools
    .map((t) => ({ ...t, actions: t.actions.filter((a) => !a.risky && has(`${t.title} ${t.name} ${a.name} ${a.about}`)) }))
    .filter((t) => t.actions.length);
  const skills = props.skills.filter(has);
  const blocs = props.blocs.filter((b) => has(`${b.name} ${b.title ?? ""}`));
  const count = (prefix: string) => value.filter((t) => t.startsWith(prefix)).length;

  return (
    <Stack spacing={2}>
      <TextField
        size="small"
        placeholder="Search tools, skills and blocs"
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

      <Box>
        <Title text="Basics" n={BASICS.filter(([t]) => value.includes(t)).length} />
        <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" } }}>
          {BASICS.filter(([t, label]) => has(`${t} ${label}`)).map(([t, label, code]) => {
            const on = value.includes(t);
            return (
              <Paper
                key={t}
                variant="outlined"
                onClick={() => onToggle(t)}
                sx={{
                  px: 1.5,
                  py: 1,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  minWidth: 0,
                  borderColor: on ? "primary.main" : undefined,
                  bgcolor: on ? "color-mix(in srgb, var(--mui-palette-primary-main) 8%, transparent)" : undefined,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                    {label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                    {code}
                  </Typography>
                </Box>
                {on && <CheckRounded color="primary" fontSize="small" />}
              </Paper>
            );
          })}
        </Box>
      </Box>

      {tools.length > 0 && (
        <Box>
          <Title text="Tools" n={count("use tool ")} />
          <Stack spacing={1}>
            {tools.map((t) => (
              <Stack key={t.name} direction="row" spacing={1.25} sx={{ alignItems: "flex-start", minWidth: 0 }}>
                <ToolIcon name={t.name} icon={t.icon} size={32} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t.title}
                    {!t.ready && (
                      <Typography component="span" variant="caption" color="warning.main" sx={{ ml: 1 }}>
                        needs setup in Tools
                      </Typography>
                    )}
                  </Typography>
                  <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75, mt: 0.5 }}>
                    {t.actions.map((a) => {
                      const line = `use tool ${t.name}.${a.name}`;
                      return (
                        <Pick
                          key={a.name}
                          on={value.includes(line)}
                          label={a.name}
                          hint={`${a.about} · ${line}`}
                          onClick={() => onToggle(line)}
                        />
                      );
                    })}
                  </Stack>
                </Box>
              </Stack>
            ))}
          </Stack>
        </Box>
      )}

      {skills.length > 0 && (
        <Box>
          <Title text="Skills you taught" n={count("run skill ")} />
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75 }}>
            {skills.map((s) => (
              <Pick
                key={s}
                on={value.includes(`run skill ${s}`)}
                label={s}
                hint={`run skill ${s}`}
                onClick={() => onToggle(`run skill ${s}`)}
              />
            ))}
          </Stack>
        </Box>
      )}

      {blocs.length > 0 && (
        <Box>
          <Title text="Blocs" n={count("use bloc ")} />
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75 }}>
            {blocs.map((b) => (
              <Pick
                key={b.name}
                on={value.includes(`use bloc ${b.name}`)}
                label={b.title || b.name}
                hint={`use bloc ${b.name}`}
                onClick={() => onToggle(`use bloc ${b.name}`)}
              />
            ))}
          </Stack>
        </Box>
      )}

      {q.trim() && !tools.length && !skills.length && !blocs.length && (
        <Typography variant="body2" color="text.secondary">
          Nothing matches “{q}”.
        </Typography>
      )}
    </Stack>
  );
}
