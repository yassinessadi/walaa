import ErrorOutlineOutlined from "@mui/icons-material/ErrorOutlineOutlined";
import ExpandMoreOutlined from "@mui/icons-material/ExpandMoreOutlined";
import PsychologyOutlined from "@mui/icons-material/PsychologyOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import {
  Alert,
  Box,
  Card,
  CardActionArea,
  Chip,
  Collapse,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Skeleton,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Suspense, lazy, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, type InspectRun, type InspectSummary, type TraceEvent } from "../api";
import { StepIcon } from "../editor/icons";
import { messageOf } from "../notify";
import { useStored } from "../useStored";
import { RUN_STATUS, plural, sourceText, when } from "../words";
import { took } from "./traceLayout";

// The map uses React Flow (shared with the editor): it loads only when you open it.
const TraceGraph = lazy(() => import("./TraceGraph"));

const keyOf = (r: InspectSummary) => r.id ?? r.file ?? r.startedAt;

export { took };

const nameOf = (bloc: string) => (bloc.startsWith("agent-") ? `Agent ${bloc.slice(6)}` : bloc);

function StatusOf({ status }: { status: string }) {
  if (status === "running") return <Chip size="small" color="primary" label="running" />;
  const [label, color] = RUN_STATUS[status] ?? [status, "default"];
  return <Chip size="small" color={color} label={label} variant="outlined" />;
}

/** A result or input that may be long: a few lines, more on click. */
function Long({ text, mono }: { text?: string; mono?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 220 || text.split("\n").length > 4;
  return (
    <Box
      onClick={() => long && setOpen(!open)}
      sx={{
        mt: 0.5,
        p: 1,
        borderRadius: 1,
        bgcolor: "action.hover",
        fontFamily: mono ? "'JetBrains Mono', monospace" : undefined,
        fontSize: 13,
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        cursor: long ? "pointer" : undefined,
        maxHeight: open ? "none" : 96,
        overflow: "hidden",
        position: "relative",
      }}
      dir="auto"
    >
      {text}
      {long && !open && (
        <Typography
          variant="caption"
          color="primary"
          sx={{ position: "absolute", right: 8, bottom: 4, bgcolor: "background.paper", px: 0.5 }}
        >
          more
        </Typography>
      )}
    </Box>
  );
}

function Event({ e }: { e: TraceEvent }) {
  const pad = (e.depth ?? 0) > 1 ? ((e.depth ?? 1) - 1) * 3 : 0;
  if (e.type === "agent")
    return (
      <Card variant="outlined" sx={{ p: 1.5, ml: pad, borderColor: "secondary.main" }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <SmartToyOutlined color="secondary" fontSize="small" />
          <Typography sx={{ fontWeight: 600 }}>{e.agent}</Typography>
          <Chip size="small" variant="outlined" label={e.model} />
          <Typography variant="caption" color="text.secondary" sx={{ ml: "auto" }}>
            at {took(e.ms)}
          </Typography>
        </Stack>
        <Typography variant="body2" sx={{ mt: 0.5 }} dir="auto">
          <b>Goal:</b> {e.goal}
        </Typography>
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mt: 0.75 }}>
          {(e.tools ?? []).map((t) => (
            <Chip key={t} size="small" label={t.replace(/_/g, " ")} />
          ))}
        </Stack>
        {!!e.rules?.length && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
            Rules: {e.rules.join(" · ")}
          </Typography>
        )}
      </Card>
    );
  if (e.type === "turn")
    return (
      <Box sx={{ ml: pad + 2, pl: 1.5, borderLeft: 2, borderColor: e.error ? "error.main" : "secondary.light" }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", flexWrap: "wrap" }}>
          <Typography variant="caption" color="text.secondary">
            {e.agent} · turn {e.turn}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ ml: "auto" }}>
            thought {took(e.thinking)}
            {e.took ? ` · acted ${took(e.took)}` : ""}
          </Typography>
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "flex-start", mt: 0.25 }}>
          <PsychologyOutlined fontSize="small" color="secondary" sx={{ mt: 0.25 }} />
          <Typography variant="body2" sx={{ fontStyle: "italic" }} dir="auto">
            {e.thought || "(no thought given)"}
          </Typography>
        </Stack>
        <Typography
          variant="body2"
          sx={{ mt: 0.5, fontFamily: "'JetBrains Mono', monospace", fontSize: 13, overflowWrap: "anywhere" }}
        >
          → {e.action}
          {e.input ? `(${e.input.length > 160 ? `${e.input.slice(0, 160)}…` : e.input})` : ""}
        </Typography>
        {e.values && Object.keys(e.values).length > 0 && (
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
            {Object.entries(e.values).map(([k, v]) => (
              <Chip key={k} size="small" variant="outlined" label={`${k} = ${v}`} />
            ))}
          </Stack>
        )}
        {e.error && (
          <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
            {e.error}
          </Typography>
        )}
        {e.action === "finish" ? (
          <Long text={e.input} />
        ) : e.result !== undefined ? (
          <Long text={e.result} mono />
        ) : (
          !e.error && <LinearProgress sx={{ mt: 1, maxWidth: 200 }} />
        )}
      </Box>
    );
  return (
    <Box sx={{ ml: pad }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <StepIcon kind={e.step ?? ""} fontSize="small" color={e.error ? "error" : "primary"} />
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {e.step}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          line {e.line}
          {e.inside ? ` of ${e.inside}` : ""}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ ml: "auto" }}>
          {e.took !== undefined ? took(e.took) : "working…"}
        </Typography>
      </Stack>
      {e.error && (
        <Stack direction="row" spacing={0.5} sx={{ color: "error.main", mt: 0.5, alignItems: "center" }}>
          <ErrorOutlineOutlined fontSize="small" />
          <Typography variant="body2">{e.error}</Typography>
        </Stack>
      )}
      {e.result !== undefined && e.step !== "agent" && e.step !== "ask agent" && <Long text={e.result} mono />}
    </Box>
  );
}

function Detail({ k }: { k: string }) {
  const [run, setRun] = useState<InspectRun | null>(null);
  const [error, setError] = useState("");
  const [showLog, setShowLog] = useState(false);
  const [view, setView] = useStored<"list" | "map">("inspect:view", "list", 365 * 24 * 60 * 60 * 1000);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => setPicked(null), [k]);
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const look = () =>
      api
        .inspectRun(k)
        .then((r) => {
          if (stop) return;
          setRun(r);
          setError("");
          if (r.status === "running") timer = window.setTimeout(look, 1500);
        })
        .catch((err) => !stop && setError(messageOf(err)));
    setRun(null);
    void look();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [k]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!run) return <Skeleton variant="rounded" height={300} />;
  const trace = run.trace ?? [];
  return (
    <Card variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 } }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5 }}>
        <Typography variant="h6" sx={{ mr: 1 }}>
          {nameOf(run.bloc)}
        </Typography>
        <StatusOf status={run.status} />
        <Typography variant="caption" color="text.secondary">
          {sourceText(run.source)} · started {when(run.startedAt)}
        </Typography>
        {trace.length > 0 && (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_, v) => v && setView(v)}
            sx={{ ml: "auto" }}
            aria-label="How to show the steps"
          >
            <ToggleButton value="list">List</ToggleButton>
            <ToggleButton value="map">Map</ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>
      {run.status === "running" && <LinearProgress sx={{ my: 1 }} />}
      {run.inputs && Object.keys(run.inputs).length > 0 && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mb: 1 }}>
          {Object.entries(run.inputs).map(([k2, v]) => (
            <Chip key={k2} size="small" variant="outlined" label={`${k2} = ${v}`} />
          ))}
        </Stack>
      )}
      {run.error && (
        <Alert severity="error" sx={{ my: 1 }}>
          {run.error}
        </Alert>
      )}
      {trace.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 2 }}>
          No steps recorded for this run (runs from before Inspect existed have only their log).
        </Typography>
      )}
      {view === "map" && trace.length > 0 ? (
        <Box sx={{ mt: 1.5 }}>
          <Suspense fallback={<Skeleton variant="rounded" height={440} />}>
            <TraceGraph trace={trace} picked={picked} running={run.status === "running"} onPick={setPicked} />
          </Suspense>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
            Steps on the left; each agent in its own lane, its turns one after another (thought → action). A dashed line is a step
            or a turn asking an agent. Click a box to see all of it.
          </Typography>
          {picked !== null && trace[picked] && (
            <Card variant="outlined" sx={{ p: 1.5, mt: 1.5 }}>
              <Event e={{ ...trace[picked], depth: 0 }} />
            </Card>
          )}
        </Box>
      ) : (
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          {trace.map((e, i) => (
            <Event key={i} e={e} />
          ))}
        </Stack>
      )}
      {run.result && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="overline">Result</Typography>
          <Long text={run.result} />
        </Box>
      )}
      <Stack direction="row" sx={{ alignItems: "center", mt: 2 }}>
        <Typography variant="overline">The log</Typography>
        <IconButton size="small" aria-label="Show the log" onClick={() => setShowLog(!showLog)}>
          <ExpandMoreOutlined sx={{ transform: showLog ? "rotate(180deg)" : undefined, transition: "transform .2s" }} />
        </IconButton>
      </Stack>
      <Collapse in={showLog}>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.5,
            borderRadius: 1,
            bgcolor: "action.hover",
            fontSize: 12,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {(run.lines ?? []).join("\n")}
        </Box>
      </Collapse>
    </Card>
  );
}

/** What blocs and agents did, step by step: each agent's thought, action, input and result.
 * Shown in History → Step by step (/history/steps, /history/steps/<run>). */
export default function Inspect() {
  const { run: picked } = useParams();
  const go = useNavigate();
  const [runs, setRuns] = useState<InspectSummary[] | null>(null);
  const [agentsOnly, setAgentsOnly] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stop = false;
    const look = () =>
      api
        .inspectRuns(agentsOnly)
        .then((r) => {
          if (stop) return;
          setRuns(r);
          setError("");
        })
        .catch((err) => !stop && setError(messageOf(err)));
    void look();
    const timer = window.setInterval(() => document.visibilityState === "visible" && look(), 3000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [agentsOnly]);

  const showing = picked ?? (runs?.[0] ? keyOf(runs[0]) : "");

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        What your blocs and agents did, step by step: what each agent thought, what it chose to do, with what, and what came back.
        Live while it runs; kept with each run on this computer.
      </Typography>
      {error && <Alert severity="error">Can't reach Walaa: {error}</Alert>}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 300px) minmax(0, 1fr)" },
          gap: 2.5,
          alignItems: "start",
        }}
      >
        <Stack spacing={1}>
          <FormControlLabel
            control={<Switch size="small" checked={agentsOnly} onChange={(e) => setAgentsOnly(e.target.checked)} />}
            label="Only runs with agents"
          />
          {!runs && <Skeleton variant="rounded" height={72} />}
          {runs?.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              Nothing has run yet. Run a bloc or give an agent a task, and it shows here.
            </Typography>
          )}
          {runs?.map((r) => (
            <Card
              key={keyOf(r)}
              variant="outlined"
              sx={{
                borderColor: showing === keyOf(r) || showing === r.file ? "primary.main" : "divider",
                bgcolor: showing === keyOf(r) || showing === r.file ? "action.selected" : undefined,
              }}
            >
              <CardActionArea onClick={() => go(`/history/steps/${encodeURIComponent(keyOf(r))}`)} sx={{ px: 1.5, py: 1 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <Typography sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                    {nameOf(r.bloc)}
                  </Typography>
                  <StatusOf status={r.status} />
                </Stack>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                  {when(r.startedAt)}
                  {r.ms ? ` · ${took(r.ms)}` : ""} · {plural(r.steps, "step")}
                  {r.turns ? ` · ${plural(r.turns, "turn")}` : ""}
                </Typography>
                {(r.agents.length > 0 || r.problems > 0) && (
                  <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
                    {r.agents.map((a) => (
                      <Chip key={a} size="small" icon={<SmartToyOutlined />} label={a} />
                    ))}
                    {r.problems > 0 && <Chip size="small" color="warning" label={plural(r.problems, "problem")} />}
                  </Stack>
                )}
              </CardActionArea>
            </Card>
          ))}
        </Stack>
        <Box sx={{ minWidth: 0 }}>{showing ? <Detail k={showing} /> : null}</Box>
      </Box>
    </Stack>
  );
}
