import CloseOutlined from "@mui/icons-material/CloseOutlined";
import ReplayOutlined from "@mui/icons-material/ReplayOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  IconButton,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams } from "react-router";
import { api, type BlocRun, type SkillRun } from "../api";
import ClearRunsDialog from "../components/ClearRunsDialog";
import Inspect from "./Inspect";
import { messageOf, useNotify } from "../notify";
import { RUN_STATUS, friendlyError, friendlyResult, plural, sourceText, when } from "../words";

const PAGE = 25;

export function StatusChip({ status }: { status: string }) {
  const [label, color] = RUN_STATUS[status] ?? [status || "?", "default"];
  return <Chip size="small" color={color} label={label} sx={{ minWidth: 72 }} />;
}

/** A picture of the page, opened full size in a new tab. */
function Shot({ file, label }: { file: string; label: string }) {
  const [open, setOpen] = useState(false);
  const src = `/runs/shots/${encodeURIComponent(file)}`;
  return (
    <Box>
      <Link component="button" variant="body2" onClick={() => setOpen(!open)}>
        {label}
      </Link>
      <Collapse in={open} unmountOnExit>
        <Box component="a" href={src} target="_blank" rel="noopener" sx={{ display: "block", mt: 1 }}>
          <Box
            component="img"
            src={src}
            alt={label}
            loading="lazy"
            sx={{ maxWidth: "100%", borderRadius: 1, border: 1, borderColor: "divider" }}
          />
        </Box>
      </Collapse>
    </Box>
  );
}

function SkillRunRow({ r, task, onChanged }: { r: SkillRun; task: string; onChanged: () => void }) {
  const say = useNotify();
  const stopped = r.status !== "done" ? r.stoppedAt : null;
  const reads = Object.entries(r.read ?? {});

  async function resume() {
    try {
      const x = await api.resumeRun(r.id);
      say(`Going on from step ${x.from}: ${x.description}`);
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }
  async function remove() {
    try {
      await api.deleteRun(r.id);
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Stack direction="row" spacing={2} sx={{ py: 1.5, borderBottom: 1, borderColor: "divider", alignItems: "flex-start" }}>
      <StatusChip status={r.status} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Link component={RouterLink} to={`/skills/${encodeURIComponent(r.skill)}`} underline="hover" sx={{ fontWeight: 600 }}>
          {task}
        </Link>
        <Typography variant="body2" color="text.secondary">
          {when(r.startedAt)} · {sourceText(r.source)} ·{" "}
          {r.score?.total
            ? `${r.score.done} of ${r.score.total} steps went like you showed`
            : `${plural(r.stepsDone || 0, "step")} done`}
        </Typography>
        {stopped?.description && (
          <Typography variant="body2">
            Stopped at step {stopped.n}: {stopped.description}
            {stopped.result && (
              <Box component="span" sx={{ color: "text.secondary" }}>
                {" "}
                ({friendlyResult(stopped.result)})
              </Box>
            )}
          </Typography>
        )}
        {r.stoppedAt?.screenshot && <Shot file={r.stoppedAt.screenshot} label="See the page when it stopped" />}
        {r.error && (
          <Typography variant="body2" color="error">
            {friendlyError(r.error)}
          </Typography>
        )}
        {reads.length > 0 && (
          <Box component="dl" sx={{ my: 0.5, display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", columnGap: 2 }}>
            {reads.map(([k, v]) => (
              <Box key={k} sx={{ display: "contents" }}>
                <Typography component="dt" variant="body2" color="text.secondary">
                  {k}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0 }}>
                  {v || "(empty)"}
                </Typography>
              </Box>
            ))}
          </Box>
        )}
        {stopped?.n ? (
          <Button size="small" startIcon={<ReplayOutlined />} onClick={resume} sx={{ mt: 0.5 }}>
            Go on from step {stopped.n}
          </Button>
        ) : null}
        {r.foundByAi?.length > 0 && (
          <Typography variant="body2" color="text.secondary">
            The page had changed; the AI found {r.foundByAi.map((f) => `step ${f.n}`).join(", ")}.{" "}
            {r.foundByAi.map((f) => f.how).join(" · ")}
          </Typography>
        )}
        {r.status === "done" && r.endShot && (
          <Shot file={r.endShot} label={`See where it ended${r.page?.title ? `: ${r.page.title}` : ""}`} />
        )}
      </Box>
      <Tooltip title="Delete this run's log">
        <IconButton size="small" onClick={remove} aria-label="Delete">
          <CloseOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

function BlocRunRow({ r, onChanged }: { r: BlocRun; onChanged: () => void }) {
  const say = useNotify();
  const [open, setOpen] = useState(false);
  return (
    <Stack direction="row" spacing={2} sx={{ py: 1.5, borderBottom: 1, borderColor: "divider", alignItems: "flex-start" }}>
      <StatusChip status={r.status} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box onClick={() => setOpen(!open)} sx={{ cursor: "pointer" }}>
          <Typography component="span" sx={{ fontWeight: 600 }}>
            {r.bloc}
          </Typography>
          <Typography component="span" variant="body2" color="text.secondary">
            {" "}
            · {when(r.startedAt)} · {sourceText(r.source)}
          </Typography>
          {r.result && (
            <Typography variant="body2" noWrap>
              {r.result}
            </Typography>
          )}
        </Box>
        <Collapse in={open} unmountOnExit>
          <Box
            component="pre"
            sx={{
              mt: 1,
              p: 1.5,
              bgcolor: "action.hover",
              borderRadius: 1,
              fontSize: 13,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {(r.lines ?? []).join("\n") || "…"}
          </Box>
          {r.error && (
            <Typography variant="body2" color="error">
              {friendlyError(r.error)}
            </Typography>
          )}
        </Collapse>
        <Button size="small" onClick={() => setOpen(!open)} sx={{ px: 0, minWidth: 0 }}>
          {open ? "Hide what it said" : "What it said"}
        </Button>
        <Button
          size="small"
          component={RouterLink}
          to={`/history/steps/${encodeURIComponent(r.id ?? r.file)}`}
          sx={{ ml: 2, px: 0, minWidth: 0 }}
        >
          Step by step
        </Button>
      </Box>
      <Tooltip title="Delete this run's log">
        <IconButton
          size="small"
          aria-label="Delete"
          onClick={async () => {
            try {
              await api.deleteBlocRun(r.file);
              onChanged();
            } catch (err) {
              say(messageOf(err), true);
            }
          }}
        >
          <CloseOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

/** Every run, newest first: skills (one skill's at /history/<skill>) and blocs. */
export default function History() {
  const { skill = "" } = useParams();
  const navigate = useNavigate();
  const steps = useLocation().pathname.startsWith("/history/steps"); // what blocs and agents did, step by step
  const [tab, setTab] = useState<"skills" | "blocs">("skills");
  const [status, setStatus] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [runs, setRuns] = useState<SkillRun[] | null>(null);
  const [blocRuns, setBlocRuns] = useState<BlocRun[]>([]);
  const [tasks, setTasks] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, b, skills] = await Promise.all([
        api.runs(skill || undefined),
        api.blocRuns().catch(() => []),
        api.skillList().catch(() => []),
      ]);
      setRuns(r);
      setBlocRuns(b);
      setTasks(Object.fromEntries(skills.map((s) => [s.name, s.task])));
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, [skill]);

  useEffect(() => {
    setShown(PAGE);
    void load();
  }, [load]);

  const list = (runs ?? []).filter((r) => status === "all" || r.status === status);
  const names = [...new Set([...(runs ?? []).map((r) => r.skill), ...Object.keys(tasks), skill].filter(Boolean))].sort();

  return (
    <Stack spacing={2.5} sx={{ maxWidth: steps ? 1400 : 1000 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 2, flexWrap: "wrap" }}>
        <Box>
          <Typography variant="h5">History</Typography>
          <Typography color="text.secondary">
            Every run, newest first. Clearing history removes only these logs, never a skill or a bloc.
          </Typography>
        </Box>
        {!steps && (
          <Button color="error" variant="outlined" onClick={() => setClearing(true)}>
            Clear history…
          </Button>
        )}
      </Stack>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={steps ? "steps" : tab}
        onChange={(_, v) => {
          if (v === "steps") return navigate("/history/steps");
          if (v) {
            setTab(v);
            setShown(PAGE);
            if (steps) navigate("/history");
          }
        }}
      >
        <ToggleButton value="skills">Skills ({runs?.length ?? 0})</ToggleButton>
        <ToggleButton value="blocs">Blocs ({blocRuns.length})</ToggleButton>
        <ToggleButton value="steps">Step by step</ToggleButton>
      </ToggleButtonGroup>
      {steps && <Inspect />}
      {error && <Alert severity="error">{error}</Alert>}
      {!runs && !error && <CircularProgress />}

      {runs && !steps && tab === "skills" && (
        <>
          <Stack direction="row" spacing={2} sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <TextField
              select
              size="small"
              label="Skill"
              value={skill}
              onChange={(e) => navigate(e.target.value ? `/history/${encodeURIComponent(e.target.value)}` : "/history")}
              sx={{ minWidth: 240 }}
            >
              <MenuItem value="">All skills</MenuItem>
              {names.map((n) => (
                <MenuItem key={n} value={n}>
                  {tasks[n] || n}
                </MenuItem>
              ))}
            </TextField>
            <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => v && setStatus(v)}>
              {["all", "done", "failed", "stopped"].map((k) => (
                <ToggleButton key={k} value={k}>
                  {k === "all" ? "All" : RUN_STATUS[k][0]}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
          <Paper variant="outlined" sx={{ px: 2 }}>
            {list.length === 0 && (
              <Typography color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
                {runs.length ? "No runs match." : "No runs yet."}
              </Typography>
            )}
            {list.slice(0, shown).map((r) => (
              <SkillRunRow key={r.id} r={r} task={tasks[r.skill] || r.skill} onChanged={load} />
            ))}
            {list.length > shown && (
              <Button onClick={() => setShown(shown + PAGE)} sx={{ my: 1 }}>
                Show more ({list.length - shown})
              </Button>
            )}
          </Paper>
        </>
      )}

      {runs && !steps && tab === "blocs" && (
        <Paper variant="outlined" sx={{ px: 2 }}>
          {blocRuns.length === 0 && (
            <Typography color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
              No bloc has run yet.
            </Typography>
          )}
          {blocRuns.slice(0, shown).map((r) => (
            <BlocRunRow key={r.file} r={r} onChanged={load} />
          ))}
          {blocRuns.length > shown && (
            <Button onClick={() => setShown(shown + PAGE)} sx={{ my: 1 }}>
              Show more ({blocRuns.length - shown})
            </Button>
          )}
        </Paper>
      )}

      <ClearRunsDialog
        open={clearing}
        kind={tab}
        skill={skill || null}
        title={tasks[skill]}
        onClose={() => setClearing(false)}
        onCleared={load}
      />
    </Stack>
  );
}
