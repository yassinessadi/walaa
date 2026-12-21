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

/** How a skill's runs went (GET /skills/{name}/stats, and "record" in the skills list). */
export interface RunStats {
  total: number;
  done?: number;
  failed?: number;
  stopped?: number;
  waiting?: number;
  successRate: number | null;
  lastAt: string | null;
  lastStatus: string | null;
  lastScore: { done: number; total: number } | null;
}

export interface SkillVariable {
  label?: string;
  default?: string;
}

/** One skill in the list (GET /skills). */
export interface SkillSummary {
  name: string;
  task: string;
  createdAt?: string;
  learnedFrom?: number;
  hosts: string[];
  steps: number;
  variables: Record<string, SkillVariable>;
  asks: number;
  ai: boolean;
  warnings: string[];
  minutesSaved?: number | null;
  record: RunStats;
}

export interface SkillStep {
  action: string;
  description: string;
  value?: string;
  url?: string;
  name?: string;
  pick?: unknown;
  secret?: boolean;
  risky?: boolean;
  needsApproval?: boolean;
  approvalReason?: string;
  skip?: boolean;
  skipReason?: string;
}

export interface AiChange {
  kind: "variable" | "description" | "approval" | string;
  step?: number;
  from?: string;
  to?: string;
  fromLabel?: string;
  toLabel?: string;
  reason?: string;
}

/** A whole skill (data/skills/<name>/skill.json, GET /skills/{name}). */
export interface Skill {
  name: string;
  task: string;
  version: number;
  learnedFrom?: number;
  allowedHosts?: string[];
  variables: Record<string, SkillVariable>;
  steps: SkillStep[];
  warnings?: string[];
  minutesSaved?: number | null;
  ai?: { model?: string; summary?: string; request?: string; changes?: AiChange[] } | null;
}

export interface Schedule {
  id: string;
  skill: string;
  cron: string;
  enabled?: boolean;
  nextRun: string | null;
}

export interface Health {
  ok: boolean;
  aiReady: boolean;
  canSearch: boolean;
  provider: string;
  providerLabel: string;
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
  skillList: () => call<SkillSummary[]>("GET", "/skills"),
  skill: (name: string) => call<Skill>("GET", `/skills/${encodeURIComponent(name)}`),
  skillStats: (name: string) => call<RunStats>("GET", `/skills/${encodeURIComponent(name)}/stats`),
  changeSkill: (
    name: string,
    change: { minutesSaved?: number | null; approvals?: Record<number, boolean>; skips?: Record<number, boolean> },
  ) => call<Skill>("PATCH", `/skills/${encodeURIComponent(name)}`, change),
  editSkill: (name: string, instruction: string) =>
    call<Skill>("POST", `/skills/${encodeURIComponent(name)}/edit`, { instruction }),
  deleteSkill: (name: string) => call<unknown>("DELETE", `/skills/${encodeURIComponent(name)}`),
  runSkill: (skill: string, values: Record<string, string>, show: boolean, askEach: boolean) =>
    call<{ started: boolean; id: string }>("POST", "/runs", { skill, values, show, ask_each: askEach }),
  activeRun: () => call<{ skill: string; source: string; lines: string[]; startedAt: string } | null>("GET", "/runs/active"),
  clearRuns: (skill: string, filter: { status?: "failed"; olderThanDays?: number }) =>
    call<{ removed: number }>("POST", "/runs/clear", { skill, ...filter }),
  signIn: (url: string) => call<unknown>("POST", "/signin", { url }),
  schedules: () => call<{ running: boolean; schedules: Schedule[] }>("GET", "/schedules"),
  addSchedule: (skill: string, cron: string, values: Record<string, string>, show: boolean) =>
    call<Schedule>("POST", "/schedules", { skill, cron, values, show }),
  removeSchedule: (id: string) => call<unknown>("DELETE", `/schedules/${encodeURIComponent(id)}`),
  health: () => call<Health>("GET", "/health"),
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
