// Talking to the Walaa server (same origin: the server serves this app at /app).

export type Pair = [string, string];

export interface StartFields {
  name: string;
  about: string;
  when: string;
  inputs: Pair[];
}

export interface ToolFields {
  tool: string;
  action: string;
  values: Pair[];
  into: string;
}

export interface AgentFields {
  name: string;
  goal: string;
  can: string[];
  max: string;
  into: string;
  model?: string; // "local qwen2.5:7b"; empty: the AI in Settings
  lines?: string[];
}

/** A saved agent (data/agents/<name>.agent), as checked by the server. */
export interface SavedAgent {
  name: string;
  ok: boolean;
  errors: { line: number; message: string }[];
  title?: string;
  about?: string;
  role?: string;
  model?: [string, string] | null;
  tools?: string[];
  max?: number;
}

export interface AgentForm {
  title: string;
  about: string;
  role: string;
  model: [string, string] | null;
  tools: string[];
  max: number | null;
}

export interface Models {
  default: string;
  providers: { id: string; label: string; ready: boolean; model: string }[];
  local: string[];
}

/** One line of a bloc, as the server sends it (and wants it back). */
export interface GraphNode {
  id: string;
  kind: string;
  text?: string;
  note: string[];
  fields?: StartFields | ToolFields | AgentFields;
  position?: { x: number; y: number };
}

export interface GraphEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  endNote: string[];
  /** From the server only: line number in the bloc's text -> the node it became. */
  lineNodes?: Record<string, string>;
}

/** A bloc run, while it runs and after. */
export interface RunState {
  id: string;
  status: "running" | "done" | "failed" | "stopped" | string;
  lines: string[];
  line?: number;
  visited?: number[];
  result?: string | null;
  error?: string;
  waiting: { id: string; question: string; line: number } | null;
}

export interface CheckResult {
  ok: boolean;
  errors: { line: number; message: string }[];
}

export interface CodeResult {
  ok: boolean;
  code: string | null;
  check: CheckResult | null;
  node: string | null;
  error: string | null;
  kinds: Record<string, string>;
  lines: Record<string, string>;
  lineNodes: (string | null)[];
}

export interface ToolAction {
  name: string;
  about: string;
  params: Record<string, string>;
  required: string[];
  risky: boolean;
  anyValues: boolean;
  example: string;
}

export interface Tool {
  name: string;
  title: string;
  about: string;
  ready: boolean;
  why: string;
  actions: ToolAction[];
}

export interface BlocInfo {
  name: string;
  title: string;
  about: string;
  ok: boolean;
}

/** A question a run asks before a risky step (data/approvals/<id>.json). */
export interface Approval {
  id: string;
  status: "pending" | "approved" | "skipped" | "stopped" | "expired" | string;
  skill: string;
  step: number;
  total: number;
  description: string;
  reason: string;
  values: Record<string, unknown>;
  source: string;
  createdAt: string;
  expiresAt: string;
  run?: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (data as { detail?: unknown }).detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail && typeof detail === "object" && "message" in detail
          ? String((detail as { message: unknown }).message)
          : `The server said ${res.status}`;
    const err = new Error(message) as Error & { node?: string };
    if (detail && typeof detail === "object" && "node" in detail) err.node = String((detail as { node: unknown }).node);
    throw err;
  }
  return data as T;
}

export const api = {
  blocs: () => call<BlocInfo[] | { blocs: BlocInfo[] }>("GET", "/blocs"),
  graphOf: (name: string) => call<{ name: string; graph: Graph }>("GET", `/blocs/${encodeURIComponent(name)}/graph`),
  graphOfText: (text: string) => call<{ graph: Graph }>("POST", "/blocs/graph", { text }),
  code: (graph: Graph) => call<CodeResult>("POST", "/blocs/code", graph),
  save: (name: string, graph: Graph) =>
    call<{ name: string; code: string; check: CheckResult; lineNodes: (string | null)[] }>(
      "PUT",
      `/blocs/${encodeURIComponent(name)}/graph`,
      graph,
    ),
  run: (name: string, inputs: Record<string, string>) =>
    call<{ started: boolean; id: string }>("POST", `/blocs/${encodeURIComponent(name)}/run`, { inputs }),
  runState: (id: string) => call<RunState>("GET", `/blocs/runs/${encodeURIComponent(id)}`),
  stop: (id: string) => call<unknown>("POST", `/blocs/runs/${encodeURIComponent(id)}/stop`),
  agents: () => call<SavedAgent[]>("GET", "/agents"),
  agent: (name: string) => call<{ name: string; text: string; check: SavedAgent }>("GET", `/agents/${encodeURIComponent(name)}`),
  writeAgent: (form: AgentForm) => call<{ text: string; check: SavedAgent }>("POST", "/agents/write", form),
  saveAgent: (name: string, text: string) =>
    call<{ name: string; check: SavedAgent }>("PUT", `/agents/${encodeURIComponent(name)}`, { text }),
  deleteAgent: (name: string) => call<unknown>("DELETE", `/agents/${encodeURIComponent(name)}`),
  models: () => call<Models>("GET", "/agents/models"),
  answer: (approval: string, decision: "approve" | "skip" | "stop") =>
    call<unknown>("POST", `/approvals/${encodeURIComponent(approval)}`, { decision }),
  approvals: (status: "pending" | "all" = "pending") => call<Approval[]>("GET", `/approvals?status=${status}`),
  tools: () => call<{ tools: Tool[] }>("GET", "/tools"),
  skills: () => call<{ name: string }[] | { skills: { name: string }[] }>("GET", "/skills"),
};

export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,49}$/;

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}
