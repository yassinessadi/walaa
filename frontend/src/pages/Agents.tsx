import AddRounded from "@mui/icons-material/AddRounded";
import BuildOutlined from "@mui/icons-material/BuildOutlined";
import MemoryOutlined from "@mui/icons-material/MemoryOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import { Alert, Box, Button, Card, CardActionArea, Chip, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, type BlocInfo, type Models, type SavedAgent, type Tool } from "../api";
import AgentsDialog from "../editor/AgentsDialog";
import "../editor/styles.css";
import { messageOf } from "../notify";
import { hueOf } from "./tools/parts";

/** A bloc that asks one agent, to start from in the editor. */
const blocFor = (a: SavedAgent) => `bloc "Ask ${a.title || a.name}"
about "Gives ${a.title || a.name} a task and tells me the answer"
input task = "…"

ask agent ${a.name} "{task}" -> answer
tell me "{answer}"
`;

/** Saved agents: helpers with a job, their own model and the tools they may use. Blocs (and other agents) ask them. */
export default function Agents() {
  const navigate = useNavigate();
  const [agents, setAgents] = useState<SavedAgent[] | null>(null);
  const [tools, setTools] = useState<Tool[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);
  const [models, setModels] = useState<Models | null>(null);
  const [open, setOpen] = useState<string | null | undefined>(undefined); // undefined: closed, null: a new one
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api
      .agents()
      .then(setAgents)
      .catch((err) => setError(messageOf(err)));
  }, []);
  useEffect(() => {
    load();
    api
      .tools()
      .then((t) => setTools(t.tools))
      .catch(() => {});
    api
      .skillList()
      .then((s) => setSkills(s.map((x) => x.name)))
      .catch(() => {});
    api
      .blocs()
      .then((b) => setBlocs(Array.isArray(b) ? b : b.blocs))
      .catch(() => {});
    api
      .models()
      .then(setModels)
      .catch(() => {});
  }, [load]);

  if (error) return <Alert severity="error">{error}</Alert>;
  return (
    <Stack spacing={3} sx={{ maxWidth: 1280 }}>
      <Paper
        variant="outlined"
        sx={{
          p: { xs: 2.5, md: 3.5 },
          background: "linear-gradient(135deg, color-mix(in srgb, #8b5cf6 14%, transparent), transparent 60%)",
        }}
      >
        <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ alignItems: { md: "center" } }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              Agents
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 760 }}>
              Helpers you make once and use everywhere: each has a job, its own model (a cloud AI or one on this computer) and the
              tools it may use. Blocs ask them, and they can ask each other. They never send, pay or delete: those steps ask you.
            </Typography>
          </Box>
          <Button variant="contained" disableElevation startIcon={<AddRounded />} onClick={() => setOpen(null)}>
            New agent
          </Button>
        </Stack>
      </Paper>

      {!agents ? (
        <CircularProgress />
      ) : agents.length ? (
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", xl: "1fr 1fr 1fr" } }}>
          {agents.map((a) => {
            const c = hueOf(a.name);
            return (
              <Card
                key={a.name}
                variant="outlined"
                sx={{ display: "flex", flexDirection: "column", "&:hover": { borderColor: "primary.main" } }}
              >
                <CardActionArea
                  onClick={() => setOpen(a.name)}
                  sx={{
                    p: 2,
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "stretch",
                    justifyContent: "flex-start",
                  }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 1 }}>
                    <Box
                      sx={{
                        width: 44,
                        height: 44,
                        borderRadius: "50%",
                        display: "grid",
                        placeItems: "center",
                        color: c,
                        bgcolor: `color-mix(in srgb, ${c} 14%, transparent)`,
                      }}
                    >
                      <SmartToyOutlined />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }} noWrap>
                        {a.title || a.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                        {a.name}
                      </Typography>
                    </Box>
                  </Stack>
                  {!a.ok && (
                    <Alert severity="error" sx={{ mb: 1 }}>
                      Line {a.errors[0]?.line}: {a.errors[0]?.message}
                    </Alert>
                  )}
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                    {a.about || a.role || "No job written yet."}
                  </Typography>
                  <Stack direction="row" spacing={0.75} sx={{ mt: 1.5, flexWrap: "wrap", rowGap: 0.75 }}>
                    <Chip
                      size="small"
                      icon={<MemoryOutlined />}
                      label={a.model ? `${a.model[0]} · ${a.model[1]}` : "the AI in Settings"}
                      variant="outlined"
                    />
                    {(a.tools ?? []).slice(0, 4).map((t) => (
                      <Chip key={t} size="small" icon={<BuildOutlined />} label={t} variant="outlined" />
                    ))}
                    {(a.tools?.length ?? 0) > 4 && <Chip size="small" label={`+${(a.tools?.length ?? 0) - 4}`} />}
                  </Stack>
                </CardActionArea>
                <Box sx={{ px: 2, pb: 1.5 }}>
                  <Button
                    size="small"
                    startIcon={<PlayArrowRounded />}
                    disabled={!a.ok}
                    onClick={() => navigate("/editor", { state: { draft: blocFor(a) } })}
                  >
                    Use in a bloc
                  </Button>
                </Box>
              </Card>
            );
          })}
        </Box>
      ) : (
        <Paper variant="outlined" sx={{ p: 5, textAlign: "center", borderStyle: "dashed" }}>
          <SmartToyOutlined sx={{ fontSize: 44, color: "text.disabled" }} />
          <Typography sx={{ fontWeight: 600, mt: 1 }}>No agent yet</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            Make a researcher that finds and reads pages, a writer that summarizes, a price checker…
          </Typography>
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => setOpen(null)}>
            Make your first agent
          </Button>
        </Paper>
      )}

      {open !== undefined && (
        <div className="editor" style={{ display: "contents" }}>
          <AgentsDialog
            agents={agents ?? []}
            tools={tools}
            skills={skills}
            blocs={blocs}
            models={models}
            start={open}
            onClose={() => setOpen(undefined)}
            onChanged={load}
            onUse={(name) => {
              const a = (agents ?? []).find((x) => x.name === name);
              if (a) navigate("/editor", { state: { draft: blocFor(a) } });
            }}
          />
        </div>
      )}
    </Stack>
  );
}
