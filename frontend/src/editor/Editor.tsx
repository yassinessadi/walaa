import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import { useColorScheme } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useLocation, useSearchParams } from "react-router";
import {
  NAME_RE,
  api,
  slug,
  type BlocInfo,
  type CodeResult,
  type Graph,
  type GraphNode,
  type StartFields,
  type Tool,
  type ToolFields,
  type RunState,
  type Models,
  type SavedAgent,
} from "../api";
import Inspector from "./Inspector";
import AgentsDialog from "./AgentsDialog";
import RunPanel from "./RunPanel";
import { autoLayout } from "./layout";
import StepNode, { type StepData, type StepNodeType } from "./StepNode";
import { GROUPS, STEPS, colorOf } from "./steps";

const nodeTypes = { step: StepNode };
const EMPTY_START: StartFields = { name: "", about: "", when: "", inputs: [] };
let counter = 0;
const newId = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`;

interface Template {
  kind: string;
  text?: string;
  fields?: StepData["fields"];
}

function edgeOf(e: { id: string; source: string; sourceHandle?: string | null; target: string }): Edge {
  const h = e.sourceHandle || "next";
  return {
    id: e.id,
    source: e.source,
    sourceHandle: h,
    target: e.target,
    type: "smoothstep",
    className: `edge-${h}`,
  };
}

function toFlow(graph: Graph): { nodes: StepNodeType[]; edges: Edge[] } {
  const auto = autoLayout(graph.nodes, graph.edges);
  const nodes = graph.nodes.map((n): StepNodeType => ({
    id: n.id,
    type: "step",
    position: n.position ?? auto[n.id] ?? { x: 0, y: 0 },
    deletable: n.id !== "start",
    data: { kind: n.kind, text: n.text, note: n.note ?? [], fields: n.fields },
  }));
  return { nodes, edges: graph.edges.map(edgeOf) };
}

function toGraph(nodes: StepNodeType[], edges: Edge[], endNote: string[]): Graph {
  return {
    nodes: nodes.map((n): GraphNode => ({
      id: n.id,
      kind: n.data.kind,
      text: n.data.text,
      note: n.data.note,
      fields: n.data.fields,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle || "next", target: e.target })),
    endNote,
  };
}

/** "PS5" -> PS5 (the form shows the value, not how it is written). */
function unquote(v: string): string {
  const t = (v ?? "").trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/\\"/g, '"') : t;
}

const blank = (): Graph => ({
  nodes: [{ id: "start", kind: "start", note: [], fields: { ...EMPTY_START } }],
  edges: [],
  endNote: [],
});

/** The visual editor: a bloc as steps you drag and join, saved as bloc text. */
export default function Editor() {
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
  const [result, setResult] = useState<CodeResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [showCode, setShowCode] = useState(true);
  const [paste, setPaste] = useState<string | null>(null);
  const [tab, setTab] = useState<"text" | "run">("text");
  // line number in the saved bloc -> its node: what a run of the saved bloc is on
  const [savedLines, setSavedLines] = useState<Record<string, string>>({});
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const [runLines, setRunLines] = useState<Record<string, string>>({});
  const [askInputs, setAskInputs] = useState<[string, string][] | null>(null);
  const flow = useReactFlow<StepNodeType, Edge>();
  const wrapper = useRef<HTMLDivElement>(null);

  const selected = nodes.find((n) => n.selected) ?? null;

  // ------------------------------------------------------------------ loading

  const refreshLists = useCallback(async () => {
    try {
      const b = await api.blocs();
      setBlocs(Array.isArray(b) ? b : b.blocs);
    } catch (err) {
      setStatus(String((err as Error).message));
    }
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
    api
      .models()
      .then(setModels)
      .catch(() => setModels(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshLists]);

  const refreshAgents = useCallback(() => {
    api
      .agents()
      .then(setAgents)
      .catch(() => setAgents([]));
  }, []);

  const show = useCallback(
    (graph: Graph, as: string | null) => {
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
      setTimeout(() => flow.fitView({ padding: 0.2, maxZoom: 1 }), 50);
    },
    [setNodes, setEdges, flow, remember],
  );

  const open = useCallback(
    async (bloc: string) => {
      if (dirty && !window.confirm("Leave without saving your changes?")) return;
      try {
        const { graph } = await api.graphOf(bloc);
        show(graph, bloc);
        setStatus(`Opened “${bloc}”`);
      } catch (err) {
        setStatus((err as Error).message);
      }
    },
    [dirty, show],
  );

  const draft = (useLocation().state as { draft?: string } | null)?.draft;
  useEffect(() => {
    const wanted = params.get("bloc");
    if (draft) {
      // A new bloc started elsewhere (a skill's "Start a bloc with it"): unsaved until you press Save.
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
    } else if (wanted && NAME_RE.test(wanted)) open(wanted);
    else show(blank(), null);
    // only on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  // Risky tool actions get an "asks you" badge.
  const risky = useMemo(() => {
    const out = new Set<string>();
    for (const t of tools) for (const a of t.actions) if (a.risky) out.add(`${t.name}.${a.name}`);
    return out;
  }, [tools]);
  const shown = useMemo(
    () =>
      nodes.map((n) => {
        const f = n.data.fields as ToolFields | undefined;
        const r = n.data.kind === "ask me" || (n.data.kind === "use tool" && !!f && risky.has(`${f.tool}.${f.action}`));
        const mark: StepData["run"] = n.id === marks.now ? "now" : marks.done.has(n.id) ? "done" : undefined;
        return r === !!n.data.risky && mark === n.data.run ? n : { ...n, data: { ...n.data, risky: r, run: mark } };
      }),
    [nodes, risky, marks],
  );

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

  const add = useCallback(
    (t: Template, at?: { x: number; y: number }) => {
      const id = newId();
      const after = selected;
      const position = at ?? (after ? { x: after.position.x, y: after.position.y + 130 } : { x: 0, y: 130 * nodes.length });
      const node: StepNodeType = {
        id,
        type: "step",
        position,
        selected: true,
        data: { kind: t.kind, text: t.text, note: [], fields: t.fields ? structuredClone(t.fields) : undefined },
      };
      setNodes((all) => [...all.map((n) => ({ ...n, selected: false })), node]);
      // Clicked (not dropped) after a selected step whose "next" is free: join them.
      if (!at && after && t.kind !== "define" && !["else if", "else", "if it fails"].includes(after.data.kind)) {
        setEdges((all) => {
          const old = all.find((e) => e.source === after.id && (e.sourceHandle || "next") === "next");
          const rest = all.filter((e) => e !== old);
          const out = [...rest, edgeOf({ id: newId(), source: after.id, sourceHandle: "next", target: id })];
          if (old) out.push(edgeOf({ id: newId(), source: id, sourceHandle: "next", target: old.target })); // insert in between
          return out;
        });
      }
      setDirty(true);
    },
    [selected, nodes.length, setNodes, setEdges],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData("application/walaa");
      if (!raw) return;
      add(JSON.parse(raw) as Template, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
    },
    [add, flow],
  );

  const remove = useCallback(() => {
    if (!selected || selected.id === "start") return;
    flow.deleteElements({ nodes: [{ id: selected.id }] });
    setDirty(true);
  }, [selected, flow]);

  // ------------------------------------------------------------------ saving

  const start = nodes.find((n) => n.id === "start")?.data.fields as StartFields | undefined;
  const target = name ?? (newName || slug(start?.name ?? ""));

  /** Saves; returns the saved bloc's line -> node map, or null when it couldn't. */
  const save = useCallback(async (): Promise<Record<string, string> | null> => {
    if (!NAME_RE.test(target)) {
      setStatus("Give the bloc a name first (Start → Name), with letters or digits.");
      return null;
    }
    if (!name && blocs.some((b) => b.name === target) && !window.confirm(`A bloc called “${target}” exists. Replace it?`))
      return null;
    try {
      const r = await api.save(target, toGraph(nodes, edges, endNote));
      const lines: Record<string, string> = {};
      r.lineNodes.forEach((id, i) => {
        if (id) lines[String(i + 1)] = id;
      });
      setSavedLines(lines);
      setName(target);
      setDirty(false);
      remember(target);
      setStatus(r.check.ok ? `Saved “${target}”` : `Saved “${target}”, but it has a mistake: line ${r.check.errors[0]?.line}`);
      refreshLists();
      return r.check.ok ? lines : null;
    } catch (err) {
      const e = err as Error & { node?: string };
      setStatus(e.message);
      if (e.node) setNodes((all) => all.map((n) => ({ ...n, selected: n.id === e.node })));
      return null;
    }
  }, [target, name, blocs, nodes, edges, endNote, refreshLists, setNodes, remember]);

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
        setTab("run");
        setShowCode(true);
      } catch (err) {
        setStatus((err as Error).message);
      }
    },
    [dirty, name, target, save, savedLines],
  );

  const runIt = () => {
    if (result && !result.ok) {
      setStatus("Fix the step outlined in red first.");
      showError();
      return;
    }
    const inputs = (nodes.find((n) => n.id === "start")?.data.fields as StartFields | undefined)?.inputs ?? [];
    const named = inputs.filter(([k]) => k.trim());
    if (named.length) setAskInputs(named.map(([k, v]) => [k.trim(), unquote(v)]));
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
    if (n) flow.setCenter(n.position.x + 120, n.position.y + 40, { zoom: 1, duration: 300 });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [save]);

  const importText = async () => {
    if (paste === null) return;
    try {
      const { graph } = await api.graphOfText(paste);
      show(graph, null);
      setDirty(true);
      setPaste(null);
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const tidy = () => {
    const g = toGraph(nodes, edges, endNote);
    const at = autoLayout(g.nodes, g.edges);
    setNodes((all) => all.map((n) => ({ ...n, position: at[n.id] ?? n.position })));
    setDirty(true);
    setTimeout(() => flow.fitView({ padding: 0.2, maxZoom: 1 }), 50);
  };

  const showError = () => {
    if (result?.node) setNodes((all) => all.map((n) => ({ ...n, selected: n.id === result.node })));
  };

  // ------------------------------------------------------------------ the page

  const errors = result?.error ? [{ line: 0, message: result.error }] : (result?.check?.errors ?? []);
  const groups = Object.entries(GROUPS) as [keyof typeof GROUPS, string][];
  const drag = (t: Template) => (e: DragEvent) => {
    e.dataTransfer.setData("application/walaa", JSON.stringify(t));
    e.dataTransfer.effectAllowed = "move";
  };

  return (
    <div className="editor">
      <header className="bar">
        <select value={name ?? ""} onChange={(e) => (e.target.value ? open(e.target.value) : null)}>
          <option value="">{name ? "Open a bloc…" : "New bloc (not saved)"}</option>
          {blocs.map((b) => (
            <option key={b.name} value={b.name}>
              {b.title || b.name}
              {b.ok ? "" : " ⚠"}
            </option>
          ))}
        </select>
        {!name && (
          <input
            className="name"
            value={newName}
            placeholder={slug(start?.name ?? "") || "file-name"}
            title="The file name: lowercase letters, digits and dashes"
            onChange={(e) => setNewName(slug(e.target.value))}
          />
        )}
        <button onClick={() => (dirty && !window.confirm("Leave without saving your changes?") ? null : show(blank(), null))}>
          New
        </button>
        <button onClick={() => setPaste("")}>Paste text</button>
        <button onClick={() => setShowAgents(true)} title="Saved agents: a job, their own model, the tools they may use">
          Agents
        </button>
        <button onClick={tidy}>Tidy up</button>
        <span className={`state ${result ? (result.ok ? "ok" : "bad") : ""}`}>
          {result ? (result.ok ? "✓ Looks right" : "⚠ Something to fix") : "…"}
        </span>
        <span className="status" dir="auto">
          {dirty ? "● not saved · " : ""}
          {status}
        </span>
        <button onClick={() => save()} title="Ctrl+S">
          Save
        </button>
        <button
          className="primary"
          onClick={runIt}
          disabled={run?.status === "running"}
          title="Saves, then runs the bloc and shows each step as it runs"
        >
          {run?.status === "running" ? "Running…" : "▶ Run"}
        </button>
      </header>

      <div className="main">
        <nav className="palette">
          {groups.map(([g, title]) => (
            <section key={g}>
              <h3>{title}</h3>
              {STEPS.filter((s) => s.group === g).map((s) => {
                const t: Template =
                  s.kind === "agent"
                    ? { kind: "agent", fields: { name: "helper", goal: "", can: ["find", "read page"], max: "", into: "answer" } }
                    : { kind: s.kind, text: s.template };
                return (
                  <button
                    key={s.kind}
                    className="item"
                    draggable
                    onDragStart={drag(t)}
                    onClick={() => add(t)}
                    title={s.hint}
                    style={{ borderLeftColor: colorOf(s.kind) }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </section>
          ))}
          <section>
            <h3>Saved agents</h3>
            {agents.map((a) => {
              const t: Template = { kind: "ask agent", text: `ask agent ${a.name} "…" -> answer` };
              return (
                <button
                  key={a.name}
                  className="item"
                  draggable
                  onDragStart={drag(t)}
                  onClick={() => add(t)}
                  title={`${a.about ?? ""}${a.model ? `\nModel: ${a.model[0]} ${a.model[1]}` : ""}`}
                  style={{ borderLeftColor: colorOf("agent") }}
                >
                  {a.title || a.name}
                </button>
              );
            })}
            <button className="item manage" onClick={() => setShowAgents(true)}>
              {agents.length ? "Manage agents…" : "+ Make an agent"}
            </button>
          </section>
          <section>
            <h3>Tools</h3>
            {tools.map((tool) =>
              tool.actions.map((a) => {
                const t: Template = {
                  kind: "use tool",
                  fields: { tool: tool.name, action: a.name, values: Object.keys(a.params).map((k) => [k, ""]), into: "" },
                };
                return (
                  <button
                    key={`${tool.name}.${a.name}`}
                    className={`item${tool.ready ? "" : " not-ready"}`}
                    draggable
                    onDragStart={drag(t)}
                    onClick={() => add(t)}
                    title={`${a.about}${tool.ready ? "" : `\nNot ready: ${tool.why}`}`}
                    style={{ borderLeftColor: colorOf("use tool") }}
                  >
                    {tool.name}.{a.name}
                  </button>
                );
              }),
            )}
          </section>
        </nav>

        <div className="canvas" ref={wrapper} onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
          <ReactFlow
            forceColorMode={dark ? "dark" : "light"}
            nodes={shown}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={(c) => {
              onNodesChange(c);
              if (c.toArray().some((x) => x.type === "remove" || (x.type === "position" && !x.dragging))) setDirty(true);
            }}
            onEdgesChange={(c) => {
              onEdgesChange(c);
              if (c.toArray().some((x) => x.type === "remove")) setDirty(true);
            }}
            onConnect={onConnect}
            deleteKeyCode={["Delete"]}
            minZoom={0.2}
            fitView
          >
            <Background gap={20} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>

        <Inspector
          node={selected}
          tools={tools}
          skills={skills}
          blocs={blocs}
          agents={agents}
          models={models}
          onChange={(patch) => selected && change(selected.id, patch)}
          onDelete={remove}
        />
      </div>

      <footer className={`code${showCode ? "" : " closed"}`}>
        <div className="code-head">
          <button className="small" onClick={() => setShowCode(!showCode)} title={showCode ? "Hide" : "Show"}>
            {showCode ? "▾" : "▸"}
          </button>
          <button className={`tab${tab === "text" ? " on" : ""}`} onClick={() => (setTab("text"), setShowCode(true))}>
            The bloc as text
          </button>
          <button className={`tab${tab === "run" ? " on" : ""}`} onClick={() => (setTab("run"), setShowCode(true))}>
            Run{run?.status === "running" ? " ●" : ""}
            {run?.waiting ? " · waiting for you" : ""}
          </button>
          {errors.map((e, i) => (
            <button key={i} className="err" dir="auto" onClick={showError}>
              {e.line ? `line ${e.line}: ` : ""}
              {e.message}
            </button>
          ))}
        </div>
        {showCode && tab === "run" && <RunPanel run={run} onStop={stopRun} onAnswer={answer} onShowStep={showRunning} />}
        {showCode && tab === "text" && (
          <pre dir="auto">
            {(result?.code ?? "").split("\n").map((l, i) => (
              <div key={i} className={errors.some((e) => e.line === i + 1) ? "bad-line" : ""}>
                <span className="ln">{i + 1}</span>
                {l}
              </div>
            ))}
          </pre>
        )}
      </footer>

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

      {askInputs !== null && (
        <div className="modal" onClick={() => setAskInputs(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <h2>Run with</h2>
            {askInputs.map(([k, v], i) => (
              <label className="field" key={k}>
                <span className="field-label">{k}</span>
                <input
                  dir="auto"
                  value={v}
                  autoFocus={i === 0}
                  onChange={(e) => setAskInputs(askInputs.map((p, j) => (j === i ? [p[0], e.target.value] : p)))}
                />
              </label>
            ))}
            <div className="row">
              <button onClick={() => setAskInputs(null)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  // only the values you changed: the others keep their own defaults (numbers stay numbers)
                  const defaults = new Map(
                    ((nodes.find((n) => n.id === "start")?.data.fields as StartFields | undefined)?.inputs ?? []).map(
                      ([k, d]) => [k.trim(), unquote(d)],
                    ),
                  );
                  startRun(Object.fromEntries(askInputs.filter(([k, v]) => defaults.get(k) !== v)));
                }}
              >
                ▶ Run
              </button>
            </div>
          </div>
        </div>
      )}

      {paste !== null && (
        <div className="modal" onClick={() => setPaste(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <h2>Paste a bloc</h2>
            <p>From a file, a friend, or the AI. It opens as steps you can change.</p>
            <textarea dir="auto" className="mono" rows={14} value={paste} onChange={(e) => setPaste(e.target.value)} autoFocus />
            <div className="row">
              <button onClick={() => setPaste(null)}>Cancel</button>
              <button className="primary" onClick={importText} disabled={!paste.trim()}>
                Open as steps
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
