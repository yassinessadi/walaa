import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import AddRounded from "@mui/icons-material/AddRounded";
import BuildOutlined from "@mui/icons-material/BuildOutlined";
import DescriptionOutlined from "@mui/icons-material/DescriptionOutlined";
import GavelOutlined from "@mui/icons-material/GavelOutlined";
import GridViewOutlined from "@mui/icons-material/GridViewOutlined";
import MemoryOutlined from "@mui/icons-material/MemoryOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, type SavedAgent } from "../api";
import { messageOf } from "../notify";
import Builder, { blocFor } from "./agents/Builder";
import { AgentAvatar } from "./agents/parts";

const TeamMap = lazy(() => import("./agents/TeamMap"));

/** Agents: helpers with a role, rules, their own notes, their own model, the tools they may use and a team. */
export default function Agents() {
  const { name } = useParams();
  if (name) return <Builder key={name} name={name === "new" ? null : name} />;
  return <AgentList />;
}

function AgentList() {
  const navigate = useNavigate();
  const [agents, setAgents] = useState<SavedAgent[] | null>(null);
  const [view, setView] = useState<"cards" | "map">("cards");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .agents()
      .then(setAgents)
      .catch((err) => setError(messageOf(err)));
  }, []);

  if (error) return <Alert severity="error">{error}</Alert>;
  const links = (agents ?? []).reduce((n, a) => n + (a.tools ?? []).filter((t) => t.startsWith("ask agent ")).length, 0);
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
            <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 780 }}>
              Helpers you make once and use everywhere. Each has a role and rules, notes it looks things up in, its own model, the
              tools and skills it may use, and a team it works with. They never send, pay or delete: those steps ask you.
            </Typography>
            {!!agents?.length && (
              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <Chip size="small" label={`${agents.length} agent${agents.length > 1 ? "s" : ""}`} />
                {links > 0 && <Chip size="small" variant="outlined" label={`${links} team link${links > 1 ? "s" : ""}`} />}
              </Stack>
            )}
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            {!!agents?.length && (
              <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
                <ToggleButton value="cards" aria-label="Cards">
                  <GridViewOutlined fontSize="small" />
                </ToggleButton>
                <ToggleButton value="map" aria-label="Team map">
                  <AccountTreeOutlined fontSize="small" />
                </ToggleButton>
              </ToggleButtonGroup>
            )}
            <Button variant="contained" disableElevation startIcon={<AddRounded />} onClick={() => navigate("/agents/new")}>
              New agent
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {!agents ? (
        <CircularProgress />
      ) : !agents.length ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: "center", borderStyle: "dashed" }}>
          <SmartToyOutlined sx={{ fontSize: 44, color: "text.disabled" }} />
          <Typography sx={{ fontWeight: 600, mt: 1 }}>No agent yet</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            Make a researcher that finds and reads pages, a checker that looks for mistakes, a shop helper that knows your prices…
          </Typography>
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => navigate("/agents/new")}>
            Make your first agent
          </Button>
        </Paper>
      ) : view === "map" ? (
        <Paper variant="outlined">
          <Suspense fallback={<CircularProgress sx={{ m: 3 }} />}>
            <TeamMap agents={agents} />
          </Suspense>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", p: 1.5 }}>
            An arrow goes from the agent that asks to the one it asks. Click an agent to open it.
          </Typography>
        </Paper>
      ) : (
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: "minmax(0, 1fr) minmax(0, 1fr)",
              xl: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)",
            },
          }}
        >
          {agents.map((a) => {
            const team = (a.tools ?? []).filter((t) => t.startsWith("ask agent ")).map((t) => t.slice(10));
            const tools = (a.tools ?? []).filter((t) => !t.startsWith("ask agent ") && t !== "team notes");
            return (
              <Card
                key={a.name}
                variant="outlined"
                sx={{ display: "flex", flexDirection: "column", "&:hover": { borderColor: "primary.main" } }}
              >
                <CardActionArea
                  onClick={() => navigate(`/agents/${a.name}`)}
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
                    <AgentAvatar name={a.name} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }} noWrap dir="auto">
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
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }} dir="auto">
                    {a.about || a.role || "No job written yet."}
                  </Typography>
                  <Stack direction="row" spacing={0.75} sx={{ mt: 1.5, flexWrap: "wrap", rowGap: 0.75 }}>
                    <Chip
                      size="small"
                      icon={<MemoryOutlined />}
                      label={a.model ? `${a.model[0]}${a.model[1] ? ` · ${a.model[1]}` : ""}` : "the AI in Settings"}
                      variant="outlined"
                    />
                    {!!a.rules?.length && (
                      <Chip size="small" icon={<GavelOutlined />} label={`${a.rules.length} rules`} variant="outlined" />
                    )}
                    {!!a.notes && (
                      <Chip size="small" icon={<DescriptionOutlined />} label={`${a.notes} notes`} variant="outlined" />
                    )}
                    <Chip size="small" icon={<BuildOutlined />} label={`${tools.length} tools`} variant="outlined" />
                  </Stack>
                  {team.length > 0 && (
                    <Stack direction="row" spacing={0.75} sx={{ mt: 1, alignItems: "center" }}>
                      <Typography variant="caption" color="text.secondary">
                        Asks
                      </Typography>
                      {team.map((t) => (
                        <AgentAvatar key={t} name={t} size={22} />
                      ))}
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {team.join(", ")}
                      </Typography>
                    </Stack>
                  )}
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
      )}
    </Stack>
  );
}
