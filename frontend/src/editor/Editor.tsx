import AutoFixHighOutlined from "@mui/icons-material/AutoFixHighOutlined";
import CheckCircleOutlineRounded from "@mui/icons-material/CheckCircleOutlineRounded";
import ContentPasteOutlined from "@mui/icons-material/ContentPasteOutlined";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import FitScreenOutlined from "@mui/icons-material/FitScreenOutlined";
import MoreVertRounded from "@mui/icons-material/MoreVertRounded";
import NoteAddOutlined from "@mui/icons-material/NoteAddOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import SaveOutlined from "@mui/icons-material/SaveOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import ServicesDialog from "./ServicesDialog";
import ViewSidebarOutlined from "@mui/icons-material/ViewSidebarOutlined";
import {
  Alert,
  Autocomplete,
  Box,
  FormControlLabel,
  Switch,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  InputBase,
  ListItemIcon,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useColorScheme,
} from "@mui/material";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import {
  NAME_RE,
  api,
  slug,
  type BlocInfo,
  type CodeResult,
  type Graph,
  type GraphNode,
  type Models,
  type RunState,
  type SavedAgent,
  type Service,
  type StartFields,
  type Tool,
  type ToolFields,
} from "../api";
import { useNotify } from "../notify";
import { t } from "../i18n";
import { ActionsContext, type EditorActions } from "./actions";
import AgentsDialog from "./AgentsDialog";
import BottomPanel, { type PanelTab } from "./BottomPanel";
import Inspector from "./Inspector";
import { KIND_HELP, isShown, parseInput, type InputSpec } from "./inputSpec";
import { COL, ROW, autoLayout } from "./layout";
import Palette from "./Palette";
import QuickAdd from "./QuickAdd";
import StepEdge from "./StepEdge";
import ThenEdge from "./ThenEdge";
import { thenLines } from "./thenLines";
import StepNode, { type StepData, type StepNodeType } from "./StepNode";
import { colorOf, handlesOf } from "./steps";
import { itemsOf, type Item, type Template } from "./templates";
import { useAsk } from "../components/Confirm";

const nodeTypes = { step: StepNode };
const edgeTypes = { step: StepEdge, then: ThenEdge };
const EMPTY_START: StartFields = { name: "", about: "", when: "", inputs: [] };
let counter = 0;
const newId = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`;

function edgeOf(e: { id: string; source: string; sourceHandle?: string | null; target: string }): Edge {
  const h = e.sourceHandle || "next";
  return {
    id: e.id,
    source: e.source,
    sourceHandle: h,
    target: e.target,
    type: "step",
    className: `edge-${h}`,
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
  };
}

/** The real arrows, and the faint "then" / "repeat" lines worked out from them (only drawn, never saved). */
function withThenLines(nodes: StepNodeType[], edges: Edge[]): Edge[] {
  const lines = thenLines(nodes, edges).map((l): Edge => ({
    id: l.id,
    source: l.source,
    sourceHandle: "next",
    target: l.target,
    type: "then",
    data: { kind: l.kind },
    selectable: false,
    deletable: false,
    focusable: false,
    reconnectable: false,
    zIndex: -1,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
  }));
  return lines.length ? [...edges, ...lines] : edges;
}

function toFlow(graph: Graph): { nodes: StepNodeType[]; edges: Edge[] } {
  const auto = autoLayout(graph.nodes, graph.edges);
  const nodes = graph.nodes.map((n): StepNodeType => ({
    id: n.id,
    type: "step",
    position: n.position ?? auto[n.id] ?? { x: 0, y: 0 },
    deletable: n.id !== "start",
    data: { kind: n.kind, text: n.text, note: n.note ?? [], after: n.after, before: n.before, fields: n.fields },
  }));
  return { nodes, edges: graph.edges.map(edgeOf) };
}

/** What the editor had open, kept in this browser so leaving the page (to answer in Needs you,
 * say) and coming back finds the same bloc, its unsaved changes and the run it was following. */
const SESSION = "walaa:editor";
interface Session {
  graph: Graph;
  name: string | null;
  dirty: boolean;
  runId: string | null;
  runLines: Record<string, string>;
  at: number;
  /** The saved file's version (hash) these changes started from: if it changed since, you are asked. */
  base?: string;
}

function loadSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION) ?? "null") as Session | null;
    return s && Date.now() - s.at < 7 * 24 * 3600 * 1000 && s.graph?.nodes?.length ? s : null;
  } catch {
    return null;
  }
}

function toGraph(nodes: StepNodeType[], edges: Edge[], endNote: string[]): Graph {
  return {
    nodes: nodes.map((n): GraphNode => ({
      id: n.id,
      kind: n.data.kind,
      text: n.data.text,
      note: n.data.note,
      ...(n.data.after ? { after: n.data.after } : {}),
      ...(n.data.before ? { before: n.data.before } : {}),
      fields: n.data.fields,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle || "next", target: e.target })),
    endNote,
  };
}

/** "PS5" -> PS5 (the form shows the value, not how it is written). */
/** A value to run with: typed, or picked from its list (only from the list when it is "one of" some words). */
function InputField(props: {
  name: string;
  value: string;
  first: boolean;
  code: string;
  pick: boolean;
  spec: InputSpec;
  /** The input its list comes from: picture in folder -> the folder chosen now. */
  parent?: { name: string; value: string };
  onChange: (v: string) => void;
}) {
  const [options, setOptions] = useState<{ value: string; label?: string }[]>([]);
  const { code, name, pick } = props;
  const { kind, about, words } = props.spec;
  const help = about || (kind !== "text" ? KIND_HELP[kind] : undefined);
  const label = props.name.replace(/_/g, " "); // save_in -> save in
  const parentName = props.parent?.name ?? "";
  const parentValue = props.parent?.value ?? "";
  useEffect(() => {
    if (!pick || !code) return;
    let alive = true;
    api
      .inputChoices(code, name, parentName ? { [parentName]: parentValue } : {})
      .then((r) => alive && setOptions(r.choices))
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
  }, [code, name, pick, parentName, parentValue]);
  if (kind === "yes/no")
    return (
      <FormControlLabel
        control={<Switch checked={props.value === "yes"} onChange={(e) => props.onChange(e.target.checked ? "yes" : "no")} />}
        label={
          <span>
            {label}
            {help && (
              <Typography component="span" variant="caption" color="text.secondary" sx={{ display: "block" }}>
                {help}
              </Typography>
            )}
          </span>
        }
      />
    );
  if (kind === "one of")
    return (
      <TextField
        select
        label={label}
        value={props.value}
        helperText={help}
        autoFocus={props.first}
        onChange={(e) => props.onChange(e.target.value)}
      >
        {(options.length ? options : words.map((w) => ({ value: w, label: w }))).map((o) => (
          <MenuItem key={o.value} value={o.value}>
            {o.label ?? o.value}
          </MenuItem>
        ))}
      </TextField>
    );
  if (!pick)
    return (
      <TextField
        label={label}
        value={props.value}
        helperText={help}
        type={kind === "number" ? "number" : "text"}
        autoFocus={props.first}
        slotProps={{ htmlInput: { dir: "auto" } }}
        onChange={(e) => props.onChange(e.target.value)}
      />
    );
  return (
    <Autocomplete
      freeSolo
      options={options.map((o) => o.value)}
      getOptionLabel={(v) => options.find((o) => o.value === v)?.label ?? v}
      inputValue={props.value}
      onInputChange={(_, v) => props.onChange(v)}
      renderInput={(p) => <TextField {...p} label={label} helperText={help} autoFocus={props.first} />}
    />
  );
}

/** Where an input starts, as the Run window shows it (without quotes). */
function startOf(raw: string): string {
  const s = parseInput(raw);
  return s.kind === "text" ? unquote(s.start) : s.kind === "one of" ? s.start || s.words[0] || "" : s.start;
}

function unquote(v: string): string {
  const t = (v ?? "").trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/\\"/g, '"') : t;
}

const blank = (): Graph => ({
  nodes: [{ id: "start", kind: "start", note: [], fields: { ...EMPTY_START } }],
  edges: [],
  endNote: [],
});

/** Typing in a field: keys like Tab or Escape are the field's, not the canvas's. */
const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable);
};

/** The visual editor: a bloc as steps you drag and join, saved as bloc text. */
export default function Editor() {
  const notify = useNotify();
  const [params, setParams] = useSearchParams();
  const { mode, systemMode } = useColorScheme();
  const dark = (mode === "system" ? systemMode : mode) === "dark";
  /** The bloc in the address (?bloc=…), so a link or a reload opens it again. */
  const remember = useCallback(
    (bloc: string | null) =>
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (bloc) next.set("bloc", bloc);
          else next.delete("bloc");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [endNote, setEndNote] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null); // the saved bloc's file name; null = new
  const [newName, setNewName] = useState("");
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [agents, setAgents] = useState<SavedAgent[]>([]);
  const [models, setModels] = useState<Models | null>(null);
  const [showAgents, setShowAgents] = useState(false);
  const base = useRef(""); // the version of the saved file that is open (see Session.base)
  const saving = useRef(false);
  /** The file's version when it changed outside the editor while you have unsaved changes. */
  const [outside, setOutside] = useState<string | null>(null);
  /** The steps before "Edit as code" changed them, for Cancel. */
  const beforeCode = useRef<{ graph: Graph; dirty: boolean } | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [showServices, setShowServices] = useState(false);
  const [result, setResult] = useState<CodeResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [palette, setPalette] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelTab, setPanelTab] = useState<PanelTab>("text");
  const [panelHeight, setPanelHeight] = useState(220);
  const [paste, setPaste] = useState<string | null>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const [quick, setQuick] = useState<{ anchor: HTMLElement; source: string; handle: string; before?: string } | null>(null);
  const [ask, asking] = useAsk();
  // line number in the saved bloc -> its node: what a run of the saved bloc is on
  const [savedLines, setSavedLines] = useState<Record<string, string>>({});
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const [runLines, setRunLines] = useState<Record<string, string>>({});
  const [askInputs, setAskInputs] = useState<[string, string][] | null>(null);
  const flow = useReactFlow<StepNodeType, Edge>();
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = nodes.find((n) => n.selected) ?? null;
  /** The big step window (like n8n's) is open on the selected step. */
  const [wide, setWide] = useState(false);
  const items = useMemo(() => itemsOf(tools, agents), [tools, agents]);

  /** "Are you sure?" as a promise: true when you press the button. */
  const confirm = useCallback(
    (title: string, text: string, label: string) => ask({ title, text, label, danger: label === "Delete" }),
    [ask],
  );
  const leaveOk = useCallback(
    async () => !dirty || confirm("Leave without saving?", "Your changes to this bloc aren't saved.", "Leave"),
    [dirty, confirm],
  );

  // ------------------------------------------------------------------ loading

  const refreshLists = useCallback(async () => {
    try {
      const b = await api.blocs();
      setBlocs(Array.isArray(b) ? b : b.blocs);
    } catch (err) {
      setStatus(String((err as Error).message));
    }
  }, []);

  const refreshServices = useCallback(() => {
    api
      .services()
      .then(setServices)
      .catch(() => setServices([]));
  }, []);

  const refreshAgents = useCallback(() => {
    api
      .agents()
      .then(setAgents)
      .catch(() => setAgents([]));
  }, []);

  useEffect(() => {
    refreshLists();
    api
      .tools()
      .then((t) => setTools(t.tools))
      .catch(() => setTools([]));
    api
      .skills()
      .then((s) => setSkills((Array.isArray(s) ? s : s.skills).map((x) => x.name)))
      .catch(() => setSkills([]));
    refreshAgents();
    refreshServices();
    api
      .models()
      .then(setModels)
      .catch(() => setModels(null));
  }, [refreshLists, refreshAgents, refreshServices]);

  const canvas = useRef<HTMLDivElement>(null);
  /** The whole bloc on screen, every step of it, even a long one: again a moment later, once the
   * steps have their size and the panels theirs. */
  const fit = useCallback(() => {
    for (const ms of [60, 400]) setTimeout(() => flow.fitView({ padding: 0.12, maxZoom: 1, minZoom: 0.2 }), ms);
  }, [flow]);

  /** Opens a graph; `keepView` keeps the zoom and where you are (a small change, not a new bloc). */
  const show = useCallback(
    (graph: Graph, as: string | null, keepView = false) => {
      const f = toFlow(graph);
      setNodes(f.nodes);
      setEdges(f.edges);
      setEndNote(graph.endNote ?? []);
      setName(as);
      setNewName("");
      setDirty(false);
      setResult(null);
      setSavedLines(as ? (graph.lineNodes ?? {}) : {});
      setRunId(null);
      setRun(null);
      remember(as);
      beforeCode.current = null;
      if (!keepView) fit();
    },
    [setNodes, setEdges, fit, remember],
  );

  /** Opens the saved bloc, always as the server has it now (never an older copy kept in this browser). */
  const open = useCallback(
    async (bloc: string, ask = true, keepView = false) => {
      if (ask && !(await leaveOk())) return;
      try {
        const { graph, hash } = await api.graphOf(bloc);
        base.current = hash;
        setOutside(null);
        show(graph, bloc, keepView);
        setStatus("");
      } catch (err) {
        setStatus((err as Error).message);
      }
    },
    [leaveOk, show],
  );

  /** Bloc text (pasted, written by you or by the AI) opens as steps, not saved yet;
   * `keep`: it is this bloc's text (from "Edit as code"), so the name and the view stay. */
  const openText = useCallback(
    async (text: string, keep: boolean): Promise<boolean> => {
      try {
        const { graph } = await api.graphOfText(text);
        show(graph, keep ? name : null, keep);
        setDirty(true);
        return true;
      } catch (err) {
        notify((err as Error).message, true);
        return false;
      }
    },
    [show, name, notify],
  );

  /** "Edit as code" while you type: the steps follow the text (only text that checks; else the last
   * good steps stay). null: Cancel, the steps go back to how they were before. */
  const liveText = useCallback(
    async (text: string | null): Promise<string | null> => {
      if (text === null) {
        const was = beforeCode.current;
        beforeCode.current = null;
        if (was) {
          const f = toFlow(was.graph);
          setNodes(f.nodes);
          setEdges(f.edges);
          setEndNote(was.graph.endNote ?? []);
          setDirty(was.dirty);
        }
        return null;
      }
      try {
        const { graph } = await api.graphOfText(text);
        if (!beforeCode.current) beforeCode.current = { graph: toGraph(nodes, edges, endNote), dirty };
        const f = toFlow(graph);
        setNodes(f.nodes);
        setEdges(f.edges);
        setEndNote(graph.endNote ?? []);
        setDirty(true);
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    },
    [nodes, edges, endNote, dirty, setNodes, setEdges],
  );

  const location = useLocation();
  const navigate = useNavigate();
  const draft = (location.state as { draft?: string } | null)?.draft;
  useEffect(() => {
    const wanted = params.get("bloc");
    if (draft) {
      // A new bloc started elsewhere (a skill's "Start a bloc with it"): unsaved until you press Save.
      // Used once: coming back to this page (Back) finds your changes, not the draft again.
      navigate(location.pathname + location.search, { replace: true, state: null });
      api
        .graphOfText(draft)
        .then(({ graph }) => {
          show(graph, null);
          setDirty(true);
          setStatus("A new bloc: change it, then Save");
        })
        .catch((err: Error) => {
          show(blank(), null);
          setStatus(err.message);
        });
    } else {
      const kept = loadSession();
      if (kept && (!wanted || kept.name === wanted)) {
        const follow = () => {
          if (!kept.runId) return;
          setRunLines(kept.runLines ?? {});
          setRunId(kept.runId); // follows the run again (it may be waiting for you, or done)
          setPanelTab("output");
          setPanelOpen(true);
        };
        if (kept.name && !kept.dirty) {
          open(kept.name, false).then(follow); // nothing unsaved: the saved file, as it is now
        } else {
          show(kept.graph, kept.name);
          setDirty(kept.dirty);
          follow();
          if (kept.dirty) setStatus("Your unsaved changes are back");
          // the file's version they started from: if it changed since, you're asked (see below)
          base.current = kept.base ?? "";
        }
      } else if (wanted && NAME_RE.test(wanted)) open(wanted, false);
      else show(blank(), null);
    }
    // only on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ?run=… (from the bar at the top, or a link): follow that run, running or ended, in the Output panel.
  const askedRun = params.get("run");
  useEffect(() => {
    if (!askedRun || !/^[\w-]{1,40}$/.test(askedRun)) return;
    setRunId(askedRun);
    setPanelTab("output");
    setPanelOpen(true);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("run");
        return next;
      },
      { replace: true },
    );
  }, [askedRun, setParams]);

  // Keep what is open (see SESSION), a moment after each change.
  useEffect(() => {
    if (!nodes.length) return;
    const timer = setTimeout(() => {
      const kept: Session = {
        graph: toGraph(nodes, edges, endNote),
        name,
        dirty,
        runId,
        runLines,
        at: Date.now(),
        base: base.current,
      };
      try {
        localStorage.setItem(SESSION, JSON.stringify(kept));
      } catch {
        // storage full: nothing kept
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [nodes, edges, endNote, name, dirty, runId, runLines]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // ------------------------------------------------------------------ the live check

  // Only what changes the bloc's text (not where nodes sit, or which is selected).
  const shape = useMemo(
    () =>
      JSON.stringify([
        nodes.map((n) => [n.id, n.data.kind, n.data.text, n.data.note, n.data.fields]),
        edges.map((e) => [e.source, e.sourceHandle, e.target]),
        endNote,
      ]),
    [nodes, edges, endNote],
  );

  useEffect(() => {
    if (!nodes.length) return;
    const timer = setTimeout(async () => {
      try {
        const r = await api.code(toGraph(nodes, edges, endNote));
        setResult(r);
        const message = r.error ?? r.check?.errors[0]?.message ?? undefined;
        setNodes((all) =>
          all.map((n) => {
            const kind = r.kinds[n.id] ?? n.data.kind;
            const error = n.id === r.node ? message : undefined;
            return kind === n.data.kind && error === n.data.error ? n : { ...n, data: { ...n.data, kind, error } };
          }),
        );
      } catch (err) {
        setStatus((err as Error).message);
      }
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  // The step a run is on, and the ones it went through.
  const marks = useMemo(() => {
    const done = new Set<string>();
    for (const line of run?.visited ?? []) {
      const id = runLines[String(line)];
      if (id && id !== "start") done.add(id);
    }
    const now = run?.status === "running" && run.line ? runLines[String(run.line)] : undefined;
    return { now, done };
  }, [run, runLines]);

  // What the canvas shows besides the step itself: "asks you", the run marks, the free dots.
  const risky = useMemo(() => {
    const out = new Set<string>();
    for (const t of tools) for (const a of t.actions) if (a.risky) out.add(`${t.name}.${a.name}`);
    return out;
  }, [tools]);
  const shown = useMemo(() => {
    const taken = new Set(edges.map((e) => `${e.source}|${e.sourceHandle || "next"}`));
    return nodes.map((n) => {
      const f = n.data.fields as ToolFields | undefined;
      const r =
        n.data.kind === "ask me" ||
        n.data.kind === "review" ||
        (n.data.kind === "use tool" && !!f && risky.has(`${f.tool}.${f.action}`));
      const mark: StepData["run"] = n.id === marks.now ? "now" : marks.done.has(n.id) ? "done" : undefined;
      const free = handlesOf(n.data.kind).filter((h) => !taken.has(`${n.id}|${h}`));
      const same = r === !!n.data.risky && mark === n.data.run && free.join() === (n.data.free ?? []).join();
      return same ? n : { ...n, data: { ...n.data, risky: r, run: mark, free } };
    });
  }, [nodes, edges, risky, marks]);
  const drawn = useMemo(() => withThenLines(nodes, edges), [nodes, edges]);

  // ------------------------------------------------------------------ editing

  const change = useCallback(
    (id: string, patch: Partial<StepData>) => {
      if ("fields" in patch && patch.fields === undefined) {
        patch = { ...patch, text: result?.lines?.[id] ?? nodes.find((n) => n.id === id)?.data.text ?? "" }; // edit a tool as text
      }
      setNodes((all) => all.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)));
      setDirty(true);
    },
    [setNodes, result, nodes],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      const h = c.sourceHandle || "next";
      setEdges((all) =>
        addEdge(
          edgeOf({ id: newId(), source: c.source, sourceHandle: h, target: c.target }),
          // one arrow out of each dot, one arrow into each step: the new one replaces the old
          all.filter((e) => !(e.source === c.source && (e.sourceHandle || "next") === h) && e.target !== c.target),
        ),
      );
      setDirty(true);
    },
    [setEdges],
  );

  const fresh = (t: Template, position: { x: number; y: number }): StepNodeType => ({
    id: newId(),
    type: "step",
    position,
    selected: true,
    data: { kind: t.kind, text: t.text, note: [], fields: t.fields ? structuredClone(t.fields) : undefined },
  });

  /** A new step hanging from a dot (`handle` of `source`), put before `before` when given. Steps below move down to make room. */
  const addFrom = useCallback(
    (t: Template, source: string, handle: string, before?: string) => {
      const src = nodes.find((n) => n.id === source);
      if (!src) return;
      const tgt = before ? nodes.find((n) => n.id === before) : undefined;
      const at = tgt
        ? { ...tgt.position }
        : handle === "body"
          ? { x: src.position.x + COL, y: src.position.y + ROW }
          : { x: src.position.x, y: src.position.y + ROW };
      const node = fresh(t, at);
      const room = (n: StepNodeType) => Math.abs(n.position.x - at.x) < COL / 2 && n.position.y >= at.y - ROW / 3;
      setNodes((all) => [
        ...all.map((n) => ({ ...n, selected: false, position: room(n) ? { ...n.position, y: n.position.y + ROW } : n.position })),
        node,
      ]);
      if (t.kind !== "define") {
        const hasNext = handlesOf(t.kind).includes("next");
        setEdges((all) => {
          const rest = all.filter((e) => !(e.source === source && (e.sourceHandle || "next") === handle));
          const out = [...rest, edgeOf({ id: newId(), source, sourceHandle: handle, target: node.id })];
          const old = all.find((e) => e.source === source && (e.sourceHandle || "next") === handle);
          if (old && hasNext) out.push(edgeOf({ id: newId(), source: node.id, sourceHandle: "next", target: old.target }));
          return out;
        });
      }
      setDirty(true);
    },
    [nodes, setNodes, setEdges],
  );

  /** Clicked in the list: after the selected step (in between, if it had a next); dropped: where it fell. */
  const add = useCallback(
    (t: Template, at?: { x: number; y: number }) => {
      const after = selected;
      if (!at && after && t.kind !== "define" && handlesOf(after.data.kind).includes("next")) {
        addFrom(t, after.id, "next");
        return;
      }
      const lowest = Math.max(0, ...nodes.map((n) => n.position.y));
      const node = fresh(t, at ?? { x: nodes[0]?.position.x ?? 0, y: lowest + ROW });
      setNodes((all) => [...all.map((n) => ({ ...n, selected: false })), node]);
      setDirty(true);
    },
    [selected, nodes, setNodes, addFrom],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData("application/walaa");
      if (!raw) return;
      const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      add(JSON.parse(raw) as Template, { x: p.x - 130, y: p.y - 30 });
    },
    [add, flow],
  );

  const remove = useCallback(
    (id: string) => {
      if (id === "start") return;
      flow.deleteElements({ nodes: [{ id }] });
      setDirty(true);
    },
    [flow],
  );

  const duplicate = useCallback(
    (id: string) => {
      const n = nodes.find((x) => x.id === id);
      if (!n || id === "start") return;
      const { kind, text, note, fields } = n.data;
      const copy: StepNodeType = {
        id: newId(),
        type: "step",
        position: { x: n.position.x + 40, y: n.position.y + 40 },
        selected: true,
        data: { kind, text, note: [...note], fields: fields ? structuredClone(fields) : undefined },
      };
      setNodes((all) => [...all.map((x) => ({ ...x, selected: false })), copy]);
      setDirty(true);
    },
    [nodes, setNodes],
  );

  const actions = useMemo<EditorActions>(
    () => ({
      quickAdd: (source, handle, anchor, before) => setQuick({ source, handle, anchor, before }),
      duplicate,
      remove,
      removeEdge: (id) => {
        setEdges((all) => all.filter((e) => e.id !== id));
        setDirty(true);
      },
      iconOf: (tool) => tools.find((t) => t.name === tool)?.icon,
      titleOf: (tool) => tools.find((t) => t.name === tool)?.title,
    }),
    [duplicate, remove, setEdges, tools],
  );

  const pickQuick = (item: Item) => {
    if (quick) addFrom(item.template, quick.source, quick.handle, quick.before);
    setQuick(null);
  };

  const deselect = () => setNodes((all) => all.map((n) => (n.selected ? { ...n, selected: false } : n)));

  // ------------------------------------------------------------------ saving

  const start = nodes.find((n) => n.id === "start")?.data.fields as StartFields | undefined;
  /** A new bloc never takes the place of one you have: "desktop-task" is taken, so "desktop-task-2". */
  const freeName = (base: string): string => {
    const taken = new Set(blocs.map((b) => b.name));
    if (!base || !taken.has(base)) return base;
    const stem = base.slice(0, 45).replace(/-+$/, ""); // names are 50 characters at most
    let i = 2;
    while (taken.has(`${stem}-${i}`)) i++;
    return `${stem}-${i}`;
  };
  const target = name ?? freeName(newName || slug(start?.name ?? ""));

  /** Saves; returns the saved bloc's line -> node map, or null when it couldn't. */
  const save = useCallback(async (): Promise<Record<string, string> | null> => {
    if (!NAME_RE.test(target)) {
      setStatus("Give the bloc a name first (click Start → Name), with letters or digits.");
      setNodes((all) => all.map((n) => ({ ...n, selected: n.id === "start" })));
      return null;
    }
    saving.current = true;
    try {
      // the version opened: the server refuses if the file changed since (you are asked, never overwritten)
      const r = await api.save(target, toGraph(nodes, edges, endNote), name === target ? base.current || undefined : undefined);
      base.current = r.hash;
      setOutside(null);
      beforeCode.current = null;
      const lines: Record<string, string> = {};
      r.lineNodes.forEach((id, i) => {
        if (id) lines[String(i + 1)] = id;
      });
      setSavedLines(lines);
      setName(target);
      setDirty(false);
      remember(target);
      setStatus(r.check.ok ? "" : `Saved, but it has a mistake: line ${r.check.errors[0]?.line}`);
      notify(`Saved “${target}”.`);
      refreshLists();
      return r.check.ok ? lines : null;
    } catch (err) {
      const e = err as Error & { node?: string; changed?: string };
      if (e.changed) {
        setOutside(e.changed);
        setStatus(t("Not saved: this bloc changed outside the editor"));
        return null;
      }
      setStatus(e.message);
      if (e.node) setNodes((all) => all.map((n) => ({ ...n, selected: n.id === e.node })));
      return null;
    } finally {
      saving.current = false;
    }
  }, [target, name, nodes, edges, endNote, refreshLists, setNodes, remember, notify]);

  // Changed outside the editor (VS Code, save_bloc, an AI, another window): look every few seconds
  // and when you come back to this window. Nothing unsaved: the new version opens, the view stays.
  // Unsaved changes: you choose (Reload / Keep mine). Nothing is ever overwritten without asking.
  useEffect(() => {
    if (!name) return;
    let alive = true;
    const look = async () => {
      if (saving.current) return;
      try {
        const { hash } = await api.blocHash(name);
        if (!alive || saving.current || !hash || hash === base.current) return;
        if (dirty) setOutside(hash);
        else {
          await open(name, false, true);
          setStatus(t("This bloc changed outside the editor: the new version is open"));
        }
      } catch {
        // the server is away for a moment: looked at again soon
      }
    };
    look();
    const timer = setInterval(look, 3000);
    window.addEventListener("focus", look);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [name, dirty, open]);

  const reloadOutside = () => {
    // your changes are kept aside in this browser, never lost
    localStorage.setItem(`${SESSION}-older`, JSON.stringify({ graph: toGraph(nodes, edges, endNote), name, at: Date.now() }));
    if (name) open(name, false, true);
  };
  const keepMine = () => {
    base.current = outside ?? base.current; // Save may now replace the new version with yours
    setOutside(null);
    setStatus(t("Your changes are kept: Save replaces the saved version with them"));
  };

  /** A line of the Text tab clicked: its step is picked and comes to the middle of the screen. */
  const showLine = (line: number) => {
    const id = result?.lineNodes?.[line - 1];
    const node = id ? flow.getNode(id) : undefined;
    if (!id || !node) return;
    setNodes((all) => all.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
    flow.setCenter(node.position.x + 130, node.position.y + 40, { zoom: Math.max(flow.getZoom(), 0.8), duration: 300 });
  };

  const newBloc = async () => {
    if (await leaveOk()) show(blank(), null);
  };

  const loadExample = async (label: string, text: string) => {
    if (dirty && !(await confirm(`Open “${label}”?`, "Your changes to this bloc aren't saved and will be replaced.", "Open")))
      return;
    if (await openText(text, false)) setStatus(`The “${label}” example: change it, then Save`);
  };

  const deleteBloc = async () => {
    if (!name) return;
    if (!(await confirm(`Delete “${name}”?`, "It goes to the trash: you can bring it back from Settings → Trash.", "Delete")))
      return;
    try {
      await api.deleteBloc(name);
      notify(`“${name}” is in the trash.`);
      show(blank(), null);
      refreshLists();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // ------------------------------------------------------------------ running

  const startRun = useCallback(
    async (inputs: Record<string, string>) => {
      setAskInputs(null);
      // What runs is the saved bloc: save changes first, so the steps that light up are these.
      const lines = dirty || !name ? await save() : savedLines;
      if (!lines) return;
      const bloc = name ?? target;
      try {
        const r = await api.run(bloc, inputs);
        setRunLines(lines);
        setRun({ id: r.id, status: "running", lines: [], waiting: null });
        setRunId(r.id);
        setPanelTab("output");
        setPanelOpen(true);
      } catch (err) {
        setStatus((err as Error).message);
      }
    },
    [dirty, name, target, save, savedLines],
  );

  const showError = () => {
    if (result?.node) setNodes((all) => all.map((n) => ({ ...n, selected: n.id === result.node })));
  };

  /** Where an input starts in the Run window: shop.folder is the value the service has now
   * (every service is known to every bloc). */
  const shownStart = (raw: string) => {
    const v = startOf(raw);
    const m = /^([A-Za-z_]\w*)\.(\w+)$/.exec(v);
    if (!m || !services.some((s) => s.name === m[1])) return v;
    return services.find((s) => s.name === m[1])?.fields.find((f) => f.key === m[2])?.value ?? "";
  };

  const runIt = () => {
    if (result && !result.ok) {
      setStatus("Fix the step marked in red first.");
      showError();
      return;
    }
    const named = (start?.inputs ?? []).filter(([k]) => k.trim());
    if (named.length) setAskInputs(named.map(([k, v]) => [k.trim(), shownStart(v)]));
    else startRun({});
  };

  // Follow the run until it ends.
  useEffect(() => {
    if (!runId) return;
    let alive = true;
    let misses = 0;
    const tick = async () => {
      try {
        const r = await api.runState(runId);
        if (!alive) return;
        setRun(r);
        if (r.status !== "running") return;
      } catch {
        if (++misses > 5) return;
      }
      if (alive) timer = setTimeout(tick, 700);
    };
    let timer = setTimeout(tick, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [runId]);

  const answer = async (decision: "approve" | "skip" | "stop") => {
    if (!run?.waiting) return;
    try {
      await api.answer(run.waiting.id, decision);
      setRun({ ...run, waiting: null });
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const stopRun = async () => {
    if (!runId) return;
    try {
      await api.stop(runId);
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const showRunning = () => {
    if (!marks.now) return;
    const n = nodes.find((x) => x.id === marks.now);
    if (n) flow.setCenter(n.position.x + 130, n.position.y + 40, { zoom: 1, duration: 300 });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      } else if (typing()) return;
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && selected) {
        e.preventDefault();
        duplicate(selected.id);
      } else if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setPalette(true);
        setTimeout(() => searchRef.current?.focus(), 30);
      } else if (e.key === "Escape") {
        if (wide)
          setWide(false); // back to the canvas, the step stays picked
        else deselect();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save, selected, duplicate, wide]);

  // The steps in the order the bloc's text has them, for ‹ › in the step window.
  const order = useMemo(() => [...new Set((result?.lineNodes ?? []).filter((id): id is string => !!id))], [result]);
  const linesOf = (id: string) => (result?.lineNodes ?? []).flatMap((owner, i) => (owner === id ? [i + 1] : []));
  const pick = (id: string) =>
    setNodes((all) => all.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
  const at = selected ? order.indexOf(selected.id) : -1;
  useEffect(() => {
    if (!selected) setWide(false); // nothing picked: no step window
  }, [selected]);

  const tidy = () => {
    const g = toGraph(nodes, edges, endNote);
    const at = autoLayout(g.nodes, g.edges);
    setNodes((all) => all.map((n) => ({ ...n, position: at[n.id] ?? n.position })));
    setDirty(true);
    fit();
  };

  // ------------------------------------------------------------------ the page

  const errors = result?.error ? [{ line: 0, message: result.error }] : (result?.check?.errors ?? []);
  const running = run?.status === "running";
  const columns = [palette && "280px", "minmax(0, 1fr)", selected && !wide && "minmax(340px, 400px)"].filter(Boolean).join(" ");

  return (
    <ActionsContext.Provider value={actions}>
      <div className="editor">
        <Stack
          component="header"
          className="editor-bar"
          direction="row"
          spacing={1}
          sx={{ alignItems: "center", px: 1.5, py: 0.75, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}
        >
          <Tooltip title={palette ? "Hide the steps" : "Show the steps (Tab)"}>
            <IconButton size="small" onClick={() => setPalette(!palette)} color={palette ? "primary" : "default"}>
              <ViewSidebarOutlined sx={{ transform: "scaleX(-1)" }} />
            </IconButton>
          </Tooltip>
          <Box sx={{ minWidth: 0, pl: 0.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }} noWrap dir="auto">
              {start?.name || "Untitled bloc"}
            </Typography>
            {name ? (
              <Typography variant="caption" color="text.secondary" className="mono">
                {name}.bloc
              </Typography>
            ) : (
              <InputBase
                value={newName}
                placeholder={target || "file-name"}
                title="The file name: lowercase letters, digits and dashes"
                onChange={(e) => setNewName(slug(e.target.value))}
                inputProps={{ className: "mono", "aria-label": "File name" }}
                sx={{ fontSize: 12, color: "text.secondary", height: 18, width: 200 }}
              />
            )}
          </Box>
          {dirty ? (
            <Chip size="small" variant="outlined" color="warning" label="Not saved" />
          ) : name ? (
            <Chip size="small" variant="outlined" label="Saved" />
          ) : null}
          {result ? (
            result.ok ? (
              <Chip size="small" color="success" variant="outlined" icon={<CheckCircleOutlineRounded />} label="Looks right" />
            ) : (
              <Chip size="small" color="error" icon={<ErrorOutlineRounded />} label="Something to fix" onClick={showError} />
            )
          ) : (
            <Chip size="small" variant="outlined" label="Checking…" />
          )}
          <Typography variant="body2" color="text.secondary" noWrap sx={{ flex: 1, minWidth: 0 }} dir="auto">
            {status}
          </Typography>
          <Tooltip title="Tidy up: line the steps up again">
            <IconButton size="small" onClick={tidy}>
              <AutoFixHighOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Fit to the screen">
            <IconButton size="small" onClick={fit}>
              <FitScreenOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Services: values set once (a folder, a model) that many blocs use">
            <IconButton size="small" onClick={() => setShowServices(true)}>
              <Inventory2Outlined fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Saved agents: a job, their own model, the tools they may use">
            <IconButton size="small" onClick={() => setShowAgents(true)}>
              <SmartToyOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
          <IconButton size="small" onClick={(e) => setMore(e.currentTarget)} aria-label="More">
            <MoreVertRounded fontSize="small" />
          </IconButton>
          <Menu anchorEl={more} open={!!more} onClose={() => setMore(null)}>
            <MenuItem onClick={() => (setMore(null), newBloc())}>
              <ListItemIcon>
                <NoteAddOutlined fontSize="small" />
              </ListItemIcon>
              New bloc
            </MenuItem>
            <MenuItem onClick={() => (setMore(null), setPaste(""))}>
              <ListItemIcon>
                <ContentPasteOutlined fontSize="small" />
              </ListItemIcon>
              Paste bloc text…
            </MenuItem>
            {name && <Divider />}
            {name && (
              <MenuItem onClick={() => (setMore(null), deleteBloc())} sx={{ color: "error.main" }}>
                <ListItemIcon sx={{ color: "inherit" }}>
                  <DeleteOutlineOutlined fontSize="small" />
                </ListItemIcon>
                Delete this bloc
              </MenuItem>
            )}
          </Menu>
          <Tooltip title="Start a new bloc: it gets its own name, and never replaces one you have">
            <Button variant="text" size="small" color="inherit" startIcon={<NoteAddOutlined />} onClick={newBloc}>
              New
            </Button>
          </Tooltip>
          <Button variant="outlined" size="small" startIcon={<SaveOutlined />} onClick={() => save()} title="Ctrl+S">
            Save
          </Button>
          <Button
            variant="contained"
            size="small"
            disableElevation
            startIcon={running ? <CircularProgress size={14} color="inherit" /> : <PlayArrowRounded />}
            onClick={runIt}
            disabled={running}
            title="Saves, then runs the bloc and lights up each step as it runs"
          >
            {running ? "Running…" : "Run"}
          </Button>
        </Stack>

        <div className="main" style={{ gridTemplateColumns: columns }}>
          {palette && (
            <Palette
              ref={searchRef}
              items={items}
              blocs={blocs}
              current={name}
              onAdd={(i) => add(i.template)}
              onOpen={(b) => b !== name && open(b)}
              onExample={loadExample}
              onNew={newBloc}
              onAgents={() => setShowAgents(true)}
            />
          )}

          <div className="canvas" ref={canvas} onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
            {outside && (
              <Alert
                severity="warning"
                className="outside-change"
                dir="auto"
                action={
                  <Stack direction="row" spacing={0.5}>
                    <Button color="inherit" size="small" onClick={reloadOutside}>
                      {t("Reload")}
                    </Button>
                    <Button color="inherit" size="small" onClick={keepMine}>
                      {t("Keep mine")}
                    </Button>
                  </Stack>
                }
              >
                <b>{t("This bloc changed outside the editor")}</b>
                <br />
                {t("Reload opens the new version. Keep mine keeps your changes: Save then replaces it.")}
              </Alert>
            )}
            <ReactFlow
              forceColorMode={dark ? "dark" : "light"}
              nodes={shown}
              edges={drawn}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={(c) => {
                onNodesChange(c);
                if (c.toArray().some((x) => x.type === "remove" || (x.type === "position" && !x.dragging))) setDirty(true);
              }}
              onEdgesChange={(c) => {
                onEdgesChange(c);
                if (c.toArray().some((x) => x.type === "remove")) setDirty(true);
              }}
              onConnect={onConnect}
              onPaneClick={() => setQuick(null)}
              onNodeDoubleClick={(_, n) => {
                pick(n.id);
                setWide(true);
              }}
              connectionLineType={ConnectionLineType.SmoothStep}
              deleteKeyCode={["Delete"]}
              snapToGrid
              snapGrid={[20, 20]}
              minZoom={0.2}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
              fitView
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} />
              <Controls showInteractive={false} position="bottom-left" />
              {!selected && nodes.length > 4 && (
                <MiniMap
                  pannable
                  zoomable
                  position="bottom-right"
                  nodeColor={(n) => colorOf((n.data as StepData).kind)}
                  nodeBorderRadius={8}
                  style={{ width: 160, height: 100 }}
                />
              )}
            </ReactFlow>
            {nodes.length === 1 && (
              <div className="canvas-hint">
                Press <b>+</b> under Start, drag a step from the left, or open an example in <b>Blocs</b>.
              </div>
            )}
          </div>

          {selected && (
            <Inspector
              node={selected}
              tools={tools}
              skills={skills}
              blocs={blocs}
              agents={agents}
              models={models}
              services={services}
              onServices={() => setShowServices(true)}
              onChange={(patch) => change(selected.id, patch)}
              onDelete={() => remove(selected.id)}
              onClose={deselect}
              code={result?.code ?? ""}
              picks={result?.check?.picks ?? []}
              line={(result?.lineNodes ?? []).indexOf(selected.id) + 1}
              bloc={name}
              wide={wide}
              onWide={setWide}
              lines={linesOf(selected.id)}
              onPrev={at > 0 ? () => pick(order[at - 1]) : undefined}
              onNext={at >= 0 && at < order.length - 1 ? () => pick(order[at + 1]) : undefined}
            />
          )}
        </div>

        <BottomPanel
          open={panelOpen}
          onOpen={setPanelOpen}
          tab={panelTab}
          onTab={setPanelTab}
          height={panelHeight}
          onHeight={setPanelHeight}
          run={run}
          onStop={stopRun}
          onAnswer={answer}
          onShowStep={showRunning}
          code={result?.code ?? ""}
          errors={errors}
          onShowError={showError}
          bloc={name}
          onText={openText}
          onLive={liveText}
          lineNodes={result?.lineNodes ?? []}
          picked={selected?.id ?? null}
          onLine={showLine}
        />

        <QuickAdd anchor={quick?.anchor ?? null} items={items} onPick={pickQuick} onClose={() => setQuick(null)} />

        {showServices && (
          <ServicesDialog services={services} onClose={() => setShowServices(false)} onChanged={refreshServices} />
        )}

        {showAgents && (
          <AgentsDialog
            agents={agents}
            tools={tools}
            skills={skills}
            blocs={blocs}
            models={models}
            onClose={() => setShowAgents(false)}
            onChanged={refreshAgents}
            onUse={(agent) => {
              setShowAgents(false);
              add({ kind: "ask agent", text: `ask agent ${agent} "…" -> answer` });
            }}
          />
        )}

        <Dialog open={askInputs !== null} onClose={() => setAskInputs(null)} fullWidth maxWidth="xs">
          <DialogTitle>Run with</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              {(askInputs ?? []).map(([k, v], i) => {
                const spec = parseInput((start?.inputs ?? []).find(([n]) => n.trim() === k)?.[1] ?? "");
                const now = Object.fromEntries(askInputs ?? []);
                if (!isShown(spec, now)) return null; // like: where to save, only once you say to save
                return (
                  <InputField
                    key={k}
                    name={k}
                    value={v}
                    first={i === 0}
                    code={result?.code ?? ""}
                    pick={(result?.check?.picks ?? []).includes(k)}
                    spec={spec}
                    parent={spec.inside ? { name: spec.inside, value: now[spec.inside] ?? "" } : undefined}
                    onChange={(nv) => setAskInputs((all) => (all ?? []).map((p, j) => (j === i ? [p[0], nv] : p)))}
                  />
                );
              })}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAskInputs(null)}>Cancel</Button>
            <Button
              variant="contained"
              startIcon={<PlayArrowRounded />}
              onClick={() => {
                // only the values you changed: the others keep their own defaults (numbers stay numbers)
                const defaults = new Map((start?.inputs ?? []).map(([k, d]) => [k.trim(), shownStart(d)]));
                startRun(Object.fromEntries((askInputs ?? []).filter(([k, v]) => defaults.get(k) !== v)));
              }}
            >
              Run
            </Button>
          </DialogActions>
        </Dialog>

        <Dialog open={paste !== null} onClose={() => setPaste(null)} fullWidth maxWidth="md">
          <DialogTitle>Paste a bloc</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 1.5 }}>
              From a file, a friend, or the AI. It opens as steps you can change.
            </DialogContentText>
            <TextField
              multiline
              fullWidth
              minRows={12}
              value={paste ?? ""}
              onChange={(e) => setPaste(e.target.value)}
              autoFocus
              slotProps={{ htmlInput: { dir: "auto", className: "mono", spellCheck: false } }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPaste(null)}>Cancel</Button>
            <Button
              variant="contained"
              disabled={!paste?.trim()}
              onClick={async () => {
                if (paste !== null && (await openText(paste, false))) setPaste(null);
              }}
            >
              Open as steps
            </Button>
          </DialogActions>
        </Dialog>

        {asking}
      </div>
    </ActionsContext.Provider>
  );
}
