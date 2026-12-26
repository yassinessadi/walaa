import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import EditOutlined from "@mui/icons-material/EditOutlined";
import ExpandLessRounded from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  IconButton,
  Link,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link as RouterLink } from "react-router";
import { api, type BlocRun, type CheckResult, type Made, type RunState, type Tool } from "../api";
import { makeUrl, type PartKind, type ValueShape } from "./code/blocLang";
import { useConfirm } from "../components/Confirm";
import { useNotify } from "../notify";
import StatusChip from "../components/StatusChip";
import { sourceText, when } from "../words";
import RunPanel from "./RunPanel";
import { t } from "../i18n";

const BlocCode = lazy(() => import("./code/BlocCode"));

export type PanelTab = "output" | "text" | "write" | "help" | "runs" | "made";

interface Props {
  open: boolean;
  onOpen: (open: boolean) => void;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  height: number;
  onHeight: (h: number) => void;
  run: RunState | null;
  onStop: () => void;
  onAnswer: (decision: "approve" | "skip" | "stop") => void;
  onShowStep: () => void;
  code: string;
  errors: { line: number; message: string }[];
  onShowError: () => void;
  bloc: string | null;
  /** New bloc text (written by you or by the AI): it opens as steps, not saved yet; `keep` keeps the bloc's name. */
  onText: (text: string, keep: boolean) => Promise<boolean>;
  /** "Edit as code" as you type: the steps follow the text (null: Cancel). Gives an error, or null. */
  onLive: (text: string | null) => Promise<string | null>;
  /** The step that wrote each line of `code` (line n is lineNodes[n - 1]). */
  lineNodes: (string | null)[];
  /** The step picked on the canvas: its lines are lit. */
  picked: string | null;
  /** A line clicked: its step is picked on the canvas. */
  onLine: (line: number) => void;
}

/** Lines with their numbers; lines with a mistake are marked, the picked step's lines are lit,
 * and a click on a line picks its step. */
function Lines({
  text,
  bad,
  lineNodes = [],
  picked = null,
  onLine,
}: {
  text: string;
  bad: Set<number>;
  lineNodes?: (string | null)[];
  picked?: string | null;
  onLine?: (line: number) => void;
}) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    box.current?.querySelector(".picked-line")?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <Box component="pre" className={onLine ? "lines clickable" : "lines"} dir="ltr" ref={box}>
      {text.split("\n").map((l, i) => {
        const marks = [bad.has(i + 1) && "bad-line", picked && lineNodes[i] === picked && "picked-line"].filter(Boolean);
        return (
          <div key={i} className={marks.join(" ") || undefined} onClick={onLine ? () => onLine(i + 1) : undefined}>
            <span className="ln">{i + 1}</span>
            <span dir="auto">{l || " "}</span>
          </div>
        );
      })}
    </Box>
  );
}

/** The tools, and what each name held in this bloc's last run: what completion offers. */
export function useBlocSources(bloc: string | null) {
  const [tools, setTools] = useState<Tool[]>([]);
  const [values, setValues] = useState<Record<string, ValueShape>>({});
  const [parts, setParts] = useState<Record<PartKind, string[]>>({ skill: [], bloc: [], agent: [] });
  useEffect(() => {
    api
      .tools()
      .then((r) => setTools(r.tools))
      .catch(() => setTools([]));
    const names = (x: { name: string }[] | { [k: string]: { name: string }[] }, key: string) =>
      (Array.isArray(x) ? x : (x[key] ?? [])).map((i) => i.name);
    Promise.all([api.skills().catch(() => []), api.blocs().catch(() => []), api.agents().catch(() => [])]).then(([s, b, a]) =>
      setParts({ skill: names(s, "skills"), bloc: names(b, "blocs"), agent: names(a, "agents") }),
    );
  }, []);
  useEffect(() => {
    setValues({});
    if (!bloc) return;
    api
      .blocValues(bloc)
      .then((r) => setValues(r.values))
      .catch(() => setValues({}));
  }, [bloc]);
  return { tools, values, parts };
}

/** The bloc as text: read it, or change it as code (with completion) and turn it back into steps. */
function TextTab({
  code,
  errors,
  bloc,
  onText,
  onLive,
  lineNodes,
  picked,
  onLine,
}: {
  code: string;
  errors: Props["errors"];
  bloc: string | null;
  onText: Props["onText"];
  onLive: Props["onLive"];
  lineNodes: Props["lineNodes"];
  picked: Props["picked"];
  onLine: Props["onLine"];
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const sent = useRef(""); // the text the steps show now
  const { tools, values, parts } = useBlocSources(bloc);
  useEffect(() => {
    if (draft === null) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const r = await api.checkBloc(draft).catch(() => null);
      if (!alive) return;
      setCheck(r);
      // only text that checks changes the steps: with a mistake, the last good steps stay
      if (r?.ok && draft !== sent.current) {
        sent.current = draft;
        const error = await onLive(draft);
        if (alive) setLiveError(error);
      }
    }, 500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // onLive changes with each step change: only the text starts this
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  if (draft === null)
    return (
      <Box sx={{ position: "relative" }}>
        <Button
          size="small"
          startIcon={<EditOutlined />}
          onClick={() => {
            sent.current = code;
            setDraft(code);
            setCheck(null);
            setLiveError(null);
          }}
          sx={{ position: "absolute", right: 12, top: 8, zIndex: 1 }}
        >
          Edit as code
        </Button>
        <Lines text={code} bad={new Set(errors.map((e) => e.line))} lineNodes={lineNodes} picked={picked} onLine={onLine} />
      </Box>
    );
  return (
    <Stack spacing={1} sx={{ p: 1.5 }}>
      <Suspense fallback={<CircularProgress size={20} />}>
        <BlocCode
          value={draft}
          onChange={setDraft}
          tools={tools}
          values={values}
          parts={parts}
          // a new tab, so the text you are writing here stays
          onMissing={(m) => window.open(makeUrl(m.kind, m.name, m.values), "_blank", "noopener")}
          autoFocus
        />
      </Suspense>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <Button
          variant="contained"
          size="small"
          disabled={!draft.trim()}
          onClick={async () => {
            if (await onText(draft, true)) setDraft(null);
          }}
        >
          Use this text
        </Button>
        <Button
          size="small"
          onClick={() => {
            onLive(null); // the steps go back to how they were
            setDraft(null);
          }}
        >
          Cancel
        </Button>
        {liveError && <Chip size="small" color="error" variant="outlined" label={liveError} />}
        {check &&
          (check.ok ? (
            <Chip size="small" color="success" variant="outlined" label="Looks right" />
          ) : (
            <>
              {check.errors.slice(0, 3).map((e, i) => (
                <Chip
                  key={i}
                  size="small"
                  color="error"
                  variant="outlined"
                  dir="auto"
                  label={t("line {line}: {message}", { line: e.line, message: e.message })}
                />
              ))}
              <Typography variant="caption" color="text.secondary" dir="auto">
                {t("The steps show the last text that had no mistake")}
              </Typography>
            </>
          ))}
        <Typography variant="caption" color="text.secondary" sx={{ ml: "auto" }}>
          Ctrl+Space: what you can write here · type {"{"} for a value from an earlier step
        </Typography>
      </Stack>
    </Stack>
  );
}

/** Write with AI: describe the bloc (or the change) in your words. */
function WriteTab({ code, bloc, onText }: { code: string; bloc: string | null; onText: Props["onText"] }) {
  const notify = useNotify();
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"new" | "change">("new");
  const [wish, setWish] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const hasSteps = code.split("\n").filter((l) => l.trim()).length > 2;
  useEffect(() => {
    api
      .health()
      .then((h) => setAiReady(h.aiReady))
      .catch(() => setAiReady(false));
  }, []);
  const write = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api.writeBloc(wish, mode === "change" ? code : undefined);
      if (await onText(r.text, mode === "change"))
        setNote(`${r.note ? `${r.note} ` : ""}It's on the canvas, not saved: look at it, then Save.`);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1.25} sx={{ p: 1.5, maxWidth: 820 }}>
      {aiReady === false && (
        <Alert severity="info">
          <Link component={RouterLink} to="/settings">
            Connect an AI in Settings
          </Link>{" "}
          to have blocs written for you (a model on this computer works too).
        </Alert>
      )}
      {hasSteps && (
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="new">Write a new bloc</ToggleButton>
          <ToggleButton value="change">Change {bloc ? `“${bloc}”` : "this bloc"}</ToggleButton>
        </ToggleButtonGroup>
      )}
      <TextField
        multiline
        minRows={3}
        value={wish}
        onChange={(e) => setWish(e.target.value)}
        placeholder={
          mode === "change"
            ? "e.g. Also ask me before running the skill, and run it every weekday at 8"
            : "e.g. Every Monday at 9, find used PS5 offers in Rabat and tell me the 3 best"
        }
        slotProps={{ htmlInput: { dir: "auto" } }}
      />
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
        <Button
          variant="contained"
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeOutlined />}
          disabled={busy || !aiReady || wish.trim().length < 3}
          onClick={write}
        >
          {busy ? "Writing…" : "Write it"}
        </Button>
        <Typography variant="body2" color="text.secondary" dir="auto">
          {note || "Written from your words and your skills' names. Nothing runs until you press Run."}
        </Typography>
      </Stack>
    </Stack>
  );
}

function HelpTab() {
  const [text, setText] = useState("");
  useEffect(() => {
    api
      .blocReference()
      .then((r) => setText(r.reference))
      .catch((err: Error) => setText(err.message));
  }, []);
  return (
    <Box sx={{ p: 1.5 }}>
      <Typography variant="body2" sx={{ mb: 1 }}>
        One thing per line, in plain words. Text goes in "quotes", and {"{name}"} puts a value in. A line ending with “:” holds
        the indented lines under it.
      </Typography>
      <Box component="pre" className="mono reference">
        {text || "Loading…"}
      </Box>
      <Typography variant="caption" color="text.secondary">
        Safety: a skill's risky steps and every “ask me” wait for you. Made pages open sandboxed without internet; made extensions
        are files for you to read, never installed for you.
      </Typography>
    </Box>
  );
}

function RunsTab({ bloc, run }: { bloc: string | null; run: RunState | null }) {
  const notify = useNotify();
  const [ask, dialog] = useConfirm();
  const [runs, setRuns] = useState<BlocRun[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    api
      .blocRuns(100)
      .then((all) => setRuns(all.filter((r) => !bloc || r.bloc === bloc)))
      .catch(() => setRuns([]));
  }, [bloc]);
  useEffect(load, [load, run?.status]);
  if (!runs) return <CircularProgress size={20} sx={{ m: 2 }} />;
  return (
    <Box sx={{ p: 1.5 }}>
      {dialog}
      {!runs.length && (
        <Typography color="text.secondary">{bloc ? "This bloc hasn't run yet." : "No bloc has run yet."}</Typography>
      )}
      {runs.slice(0, 30).map((r) => (
        <Box key={r.file} sx={{ borderBottom: 1, borderColor: "divider", py: 0.75 }}>
          <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
            <StatusChip status={r.status} />
            <Link
              component="button"
              variant="body2"
              onClick={() => setOpen(open === r.file ? null : r.file)}
              sx={{ textAlign: "left" }}
            >
              <b>{r.bloc}</b>
            </Link>
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
              {when(r.startedAt)} · {sourceText(r.source)}
            </Typography>
            <Tooltip title="Delete this run">
              <IconButton
                size="small"
                onClick={async () => {
                  try {
                    await api.deleteBlocRun(r.file);
                    load();
                  } catch (err) {
                    notify((err as Error).message, true);
                  }
                }}
              >
                <DeleteOutlineOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
          <Collapse in={open === r.file} unmountOnExit>
            <Box component="ol" className="log" dir="auto">
              {(r.lines ?? []).map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </Box>
            {r.error && (
              <Typography color="error" variant="body2" dir="auto">
                {r.error}
              </Typography>
            )}
            {r.result && (
              <Typography variant="body2" dir="auto">
                <b>Result:</b> {r.result}
              </Typography>
            )}
          </Collapse>
        </Box>
      ))}
      <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
        {bloc && runs.length > 0 && (
          <Button
            size="small"
            color="error"
            onClick={() =>
              ask({
                title: `Clear the runs of “${bloc}”?`,
                text: "Only the run logs go. The bloc stays.",
                label: "Clear",
                onYes: async () => {
                  const r = await api.clearBlocRuns({ bloc });
                  notify(`Removed ${r.removed} run${r.removed === 1 ? "" : "s"}.`);
                  load();
                },
              })
            }
          >
            Clear these runs
          </Button>
        )}
        <Button size="small" component={RouterLink} to="/history">
          All runs in History
        </Button>
      </Stack>
    </Box>
  );
}

function MadeTab() {
  const [made, setMade] = useState<Made[] | null>(null);
  useEffect(() => {
    api
      .made()
      .then(setMade)
      .catch(() => setMade([]));
  }, []);
  if (!made) return <CircularProgress size={20} sx={{ m: 2 }} />;
  if (!made.length)
    return (
      <Typography color="text.secondary" sx={{ p: 2 }}>
        Pages, extensions and files made by “make …” lines show up here.
      </Typography>
    );
  return (
    <Box sx={{ p: 1.5 }}>
      {made.slice(0, 30).map((m) => (
        <Stack key={m.id} direction="row" spacing={1.25} sx={{ alignItems: "center", py: 0.5 }}>
          <Chip size="small" label={m.kind} sx={{ minWidth: 80 }} />
          <Box sx={{ minWidth: 0 }}>
            {m.url ? (
              <Link href={m.url} target="_blank" rel="noopener" variant="body2" sx={{ fontWeight: 600 }}>
                {m.id} ↗
              </Link>
            ) : (
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {m.id}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary" className="mono" component="div" noWrap>
              {m.kind === "extension" ? `${m.folder} (Chrome → Extensions → Load unpacked, after reading it)` : m.folder}
            </Typography>
          </Box>
        </Stack>
      ))}
    </Box>
  );
}

/** The panel under the canvas. Drag its top edge to make it taller. */
export default function BottomPanel(props: Props) {
  const { open, tab, run } = props;
  const pick = (t: PanelTab) => {
    props.onTab(t);
    props.onOpen(true);
  };
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY;
    const h0 = props.height;
    const move = (ev: PointerEvent) => props.onHeight(Math.max(140, Math.min(window.innerHeight * 0.7, h0 + y0 - ev.clientY)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const runLabel: ReactNode = (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
      <span>Output</span>
      {run?.status === "running" && <CircularProgress size={10} />}
      {run?.waiting && <Chip size="small" color="info" label="waiting for you" sx={{ height: 18 }} />}
    </Stack>
  );
  return (
    <Box
      component="section"
      className="glass-bottom"
      sx={{
        borderTop: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      {open && <div className="resize" onPointerDown={startResize} title="Drag to resize" />}
      <Stack direction="row" sx={{ alignItems: "center", px: 1, borderBottom: open ? 1 : 0, borderColor: "divider" }}>
        <Tabs
          value={open ? tab : false}
          onChange={(_, v) => pick(v)}
          variant="scrollable"
          sx={{ minHeight: 38, "& .MuiTab-root": { minHeight: 38, py: 0, textTransform: "none" } }}
        >
          <Tab value="output" label={runLabel} />
          <Tab value="text" label="Text" />
          <Tab value="write" label="Write with AI" />
          <Tab value="help" label="How to write" />
          <Tab value="runs" label="Runs" />
          <Tab value="made" label="Made" />
        </Tabs>
        <Box sx={{ flex: 1, display: "flex", gap: 0.75, overflow: "hidden", px: 1 }}>
          {props.errors.slice(0, 2).map((e, i) => (
            <Chip
              key={i}
              size="small"
              color="error"
              variant="outlined"
              label={`${e.line ? `line ${e.line}: ` : ""}${e.message}`}
              onClick={props.onShowError}
              sx={{ maxWidth: 420 }}
            />
          ))}
        </Box>
        <Tooltip title={open ? "Hide the panel" : "Show the panel"}>
          <IconButton size="small" onClick={() => props.onOpen(!open)}>
            {open ? <ExpandMoreRounded /> : <ExpandLessRounded />}
          </IconButton>
        </Tooltip>
      </Stack>
      {open && (
        <Box sx={{ height: props.height, overflow: "auto" }}>
          {tab === "output" && (
            <RunPanel run={run} onStop={props.onStop} onAnswer={props.onAnswer} onShowStep={props.onShowStep} />
          )}
          {tab === "text" && (
            <TextTab
              code={props.code}
              errors={props.errors}
              bloc={props.bloc}
              onText={props.onText}
              onLive={props.onLive}
              lineNodes={props.lineNodes}
              picked={props.picked}
              onLine={props.onLine}
            />
          )}
          {tab === "write" && <WriteTab code={props.code} bloc={props.bloc} onText={props.onText} />}
          {tab === "help" && <HelpTab />}
          {tab === "runs" && <RunsTab bloc={props.bloc} run={run} />}
          {tab === "made" && <MadeTab />}
        </Box>
      )}
    </Box>
  );
}
