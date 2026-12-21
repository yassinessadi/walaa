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
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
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
} from "./api";
import Inspector from "./Inspector";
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

const blank = (): Graph => ({
  nodes: [{ id: "start", kind: "start", note: [], fields: { ...EMPTY_START } }],
  edges: [],
  endNote: [],
});

export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [endNote, setEndNote] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null); // the saved bloc's file name; null = new
  const [newName, setNewName] = useState("");
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [result, setResult] = useState<CodeResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [showCode, setShowCode] = useState(true);
  const [paste, setPaste] = useState<string | null>(null);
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
  }, [refreshLists]);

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
      const url = new URL(window.location.href);
      if (as) url.searchParams.set("bloc", as);
      else url.searchParams.delete("bloc");
      window.history.replaceState(null, "", url);
      setTimeout(() => flow.fitView({ padding: 0.2, maxZoom: 1 }), 50);
    },
    [setNodes, setEdges, flow],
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

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("bloc");
    if (wanted && NAME_RE.test(wanted)) open(wanted);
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
        return r === !!n.data.risky ? n : { ...n, data: { ...n.data, risky: r } };
      }),
    [nodes, risky],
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

  const save = useCallback(async () => {
    if (!NAME_RE.test(target)) {
      setStatus("Give the bloc a name first (Start → Name), with letters or digits.");
      return;
    }
    if (!name && blocs.some((b) => b.name === target) && !window.confirm(`A bloc called “${target}” exists. Replace it?`)) return;
    try {
      const r = await api.save(target, toGraph(nodes, edges, endNote));
      setName(target);
      setDirty(false);
      const url = new URL(window.location.href);
      url.searchParams.set("bloc", target);
      window.history.replaceState(null, "", url);
      setStatus(r.check.ok ? `Saved “${target}”` : `Saved “${target}”, but it has a mistake: line ${r.check.errors[0]?.line}`);
      refreshLists();
    } catch (err) {
      const e = err as Error & { node?: string };
      setStatus(e.message);
      if (e.node) setNodes((all) => all.map((n) => ({ ...n, selected: n.id === e.node })));
    }
  }, [target, name, blocs, nodes, edges, endNote, refreshLists, setNodes]);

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
    <div className="app">
      <header className="bar">
        <a className="home" href="/" title="Back to the dashboard">
          Walaa
        </a>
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
        <button onClick={tidy}>Tidy up</button>
        <span className={`state ${result ? (result.ok ? "ok" : "bad") : ""}`}>
          {result ? (result.ok ? "✓ Looks right" : "⚠ Something to fix") : "…"}
        </span>
        <span className="status" dir="auto">
          {dirty ? "● not saved · " : ""}
          {status}
        </span>
        <button className="primary" onClick={save} title="Ctrl+S">
          Save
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
          onChange={(patch) => selected && change(selected.id, patch)}
          onDelete={remove}
        />
      </div>

      <footer className={`code${showCode ? "" : " closed"}`}>
        <div className="code-head">
          <button className="small" onClick={() => setShowCode(!showCode)}>
            {showCode ? "▾" : "▸"} The bloc as text
          </button>
          {errors.map((e, i) => (
            <button key={i} className="err" dir="auto" onClick={showError}>
              {e.line ? `line ${e.line}: ` : ""}
              {e.message}
            </button>
          ))}
        </div>
        {showCode && (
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
