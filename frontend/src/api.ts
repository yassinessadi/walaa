// Talking to the Walaa server (same origin: the server serves this app at /app).

import type { ValueShape } from "./editor/code/blocLang";
export type Pair = [string, string];

export interface StartFields {
  name: string;
  about: string;
  when: string;
  inputs: Pair[];
  /** The bloc's "use service x" lines (older blocs): no longer needed, every bloc reads pictures.folder. */
  services?: string[];
}

/** A service: values set once that many blocs use (data/services/<name>.json). */
export interface ServiceField {
  key: string;
  kind: string;
  value: string;
  about: string;
}
export interface Service {
  name: string;
  title: string;
  about: string;
  fields: ServiceField[];
  /** the plugin it came with (saving it makes it yours) */
  plugin?: string;
  usedBy?: string[];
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
  identity?: string;
  only?: string[];
  role?: string;
  rules?: string[];
  sources?: string[];
  model?: [string, string] | null;
  tools?: string[];
  max?: number;
  /** How many notes it has (its knowledge). */
  notes?: number;
}

/** One of an agent's notes (data/agents/<name>.knowledge/<file>). */
export interface AgentNote {
  file: string;
  chars: number;
  start: string;
}

/** A part of an agent's notes that matches a question. */
export interface NoteHit {
  file: string;
  text: string;
  score: number;
}

export interface AgentForm {
  title: string;
  about: string;
  /** Who it is: a name, a voice, a background. */
  identity: string;
  /** What it does, and nothing else: a task outside these gets "not my job". */
  only: string[];
  role: string;
  rules: string[];
  /** Where it keeps up to date: a web address, or "tool x.y with …" (read-only). */
  sources: string[];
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
  /** The comments and blank lines ("") above the line. */
  note: string[];
  /** The comment at the end of the line. */
  after?: string;
  /** A function (define): the step it is written above, where it was in the file. */
  before?: string;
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
  waiting: { id: string; question: string; line: number; stepUp?: boolean } | null;
  bloc?: string;
  /** Where what it made went: a sheet, a note, a list, a file, Telegram… (live while it runs). */
  outputs?: RunOutput[];
  /** When it has ended: the values it ended with, to look at and export. */
  data?: Record<string, unknown>;
  values?: Record<string, ValueShape>;
}

/** The desktop apps Walaa may open, read and press buttons in (on this Windows PC). */
export interface DesktopApps {
  apps: string[];
  known: string[];
  works: boolean;
}

/** A web address or model file a built-in tool uses (walaa/addresses.json), and whether you changed it. */
export interface Address {
  name: string;
  group: string;
  about: string;
  default: string;
  url: string;
  changed: boolean;
  sendsKey: boolean;
}

/** An engine that sees pictures on this PC (walaa/tools/pictures.py). */
export interface PictureEngine {
  name: "ollama" | "onnx" | "ultralytics";
  title: string;
  about: string;
  size: string;
  can: string[];
  license: string;
  ready: boolean;
  why: string;
  /** "vcredist": installed, but Windows lacks Microsoft's C++ runtime (installing again won't help) */
  needs?: string;
  installable: boolean;
  job: { state: "installing" | "done" | "failed"; step: string; error: string; log: string } | null;
}

export interface PictureEngines {
  engine: string;
  model: string;
  visionModels: string[];
  engines: PictureEngine[];
}

/** One thing Walaa saw while you showed it a task on the desktop. */
export interface DesktopStep {
  /** click: a button, item or box; type: text left in a field; window: a window that opened;
   * hand: a part you do yourself when it runs (drawing, dragging: what has no name). */
  action: "click" | "type" | "window" | "hand";
  app: string;
  /** For a click: a button (or menu item), an item (tab, list), or a check box. */
  kind?: "button" | "item" | "check";
  /** What the control is: button, menu item, tab, list item, check box, option, slider… */
  control?: string;
  /** The named part of the app it is in: "Colors", "Tools", a ribbon tab. */
  section?: string;
  name?: string;
  field?: string;
  text?: string;
  /** The window it happened in: "Save As", "Untitled - Notepad". */
  window?: string;
  /** Seconds after Record was pressed. */
  at?: number;
}

/** Teach on the desktop: is it watching, what it saw, and the bloc it made (once stopped). */
export interface DesktopTeach {
  recording: boolean;
  since: number | null;
  apps: string[];
  steps: DesktopStep[];
  /** The field you are typing in right now (not a step until you leave it). */
  typing: { app: string; window: string; field: string; text: string } | null;
  /** Where you are right now (an allowed app, its window, the control you are on): not a step. */
  now?: { app: string; window: string; on: string; control: string; away?: boolean } | null;
  paused: boolean;
  /** Seconds since Record, while it records. */
  elapsed: number | null;
  error: string | null;
  maxMinutes: number;
  version: number;
  bloc?: string;
  /** Trying what was recorded: each step waiting, running, done or failed, as it happens again. */
  trial?: DesktopTrial | null;
}

/** The Chrome extension as a store item (GET /extension). */
export interface ExtensionState {
  /** The version in this Walaa (null: not in this install). */
  version: string | null;
  available: boolean;
  /** The version Chrome runs, from its last hello. */
  installed: string | null;
  lastSeen: number | null;
  connected: boolean;
  /** The sites Chrome lets it touch (you allowed each one in the popup). */
  granted: string[];
  outdated: boolean;
  policy: ExtensionPolicy;
  /** Its id in Chrome (the app's pages talk to it by this id), from its last hello. */
  id?: string | null;
  /** The extension id of the one Chrome that runs skills (null: none paired yet). */
  paired?: string | null;
}

/** What Walaa lets the extension do, and where ([] sites: any you allow in Chrome). */
export interface ExtensionPolicy {
  teach: boolean;
  read: boolean;
  sites: string[];
}

export interface DesktopTrial {
  status: "starting" | "running" | "done" | "failed" | "stopped" | "waiting";
  steps: ("waiting" | "running" | "done" | "failed")[];
  error?: string | null;
  /** What it said last (the run's lines). */
  said?: string[];
  /** The bloc line it is on, while running. */
  doing?: string;
  /** The question it waits on (answer it in Needs you). */
  asks?: string;
}

/** Which app opens each kind of file (".docx": "word"), and the apps found on this computer. */
export interface OpenWith {
  choices: Record<string, string>;
  apps: { name: string; label: string; found: boolean }[];
}

/** A folder blocs and agents may use, by its short name. */
export interface AllowedFolder {
  name: string;
  path: string;
  exists: boolean;
  fromEnv: boolean;
}

/** One permission of an account: what it lets Walaa do, and the tools that need it. */
export interface AccountPermission {
  scope: string;
  title: string;
  granted: boolean;
  /** Where to turn its API on in the provider's console ("" = nothing to turn on). */
  api: string;
  tools: { name: string; title: string }[];
}

/** One of your accounts (Google…): set up once, every tool that needs it uses it. */
export interface AccountStatus {
  name: string;
  title: string;
  configured: boolean;
  connected: boolean;
  /** Who you connected as. */
  email: string;
  clientHint: string;
  clientSuffix: string;
  fromEnv: boolean;
  /** Paste this as an "Authorized redirect URI" in the provider's console. */
  redirect: string;
  console: string;
  icon?: Icon | null;
  /** Built in (Google): it can't be deleted, only disconnected. */
  builtin: boolean;
  /** A note from the account's file: where to make the client, what to choose. */
  help: string;
  /** The file of an account you added (null for Google). */
  spec: AccountSpec | null;
  permissions: AccountPermission[];
}

/** An account you add: any service that signs in with OAuth 2 (data/accounts/<name>.json). */
export interface AccountSpec {
  version?: number;
  name: string;
  title: string;
  signin: string;
  token: string;
  revoke: string;
  console: string;
  base: string[];
  params: Record<string, string>;
  pkce: boolean;
  clientAuth: "post" | "basic";
  permissions: { scope: string; title: string }[];
  help: string;
  /** For a ready one (walaa/accounts): whether you added it already. */
  added?: boolean;
}

/** The account a tool uses, and the permissions it needs. */
export interface ToolAccount {
  account: string;
  title: string;
  configured: boolean;
  connected: boolean;
  needs: { scope: string; title: string; granted: boolean }[];
}

/** One of your web addresses (webhooks): only its host is ever shown, the path may hold a token. */
export interface WebAddress {
  name: string;
  host: string;
  secret: boolean;
  env: string | null;
  fromEnv: boolean;
}

export interface RunOutput {
  kind: string;
  label: string;
  /** /app/… (a page here), /sheets/… or /made/… (a file), or a full address; empty: nothing to open. */
  link: string;
  detail?: string;
  exported?: string;
  at?: string;
  line?: number;
}

export interface RunNow {
  running: {
    id: string;
    bloc: string;
    source?: string;
    startedAt?: string;
    line?: number;
    last: string;
    outputs: RunOutput[];
    waiting: { id: string; question: string } | null;
  }[];
  ended: {
    id: string;
    bloc: string;
    source?: string;
    status: string;
    startedAt?: string;
    endedAt?: string;
    error?: string | null;
    result: string;
    outputs: RunOutput[];
  }[];
}

export type ExportTo = "sheet" | "note" | "list" | "telegram" | "webhook" | "gsheet";

export interface CheckResult {
  ok: boolean;
  errors: { line: number; message: string }[];
  /** Skills, blocs and saved agents the bloc uses that don't exist yet (it still checks fine). */
  missing?: Missing[];
  /** The inputs with a ▾ list: their own "one of" words, or the list of the tool value they're given to. */
  picks?: string[];
}

export interface Missing {
  line: number;
  kind: "skill" | "bloc" | "agent";
  name: string;
  values: string[];
  close: string[];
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
  /** read, create, update, delete or send. */
  kind: "read" | "create" | "update" | "delete" | "send";
  /** Off: switched off in Tools, nothing may use it. */
  on: boolean;
  /** The values that have a list to pick from (app, button, folder, sheet…): see toolChoices. */
  choices?: string[];
  anyValues: boolean;
  example: string;
  /** Only reads and is quick: may run as you type. */
  live?: boolean;
  /** Can say the address it would use before it runs. */
  preview?: boolean;
}

export interface ToolPreview {
  url: string | null;
  live: boolean;
  missing: string[];
}

export interface Tool {
  name: string;
  title: string;
  about: string;
  ready: boolean;
  why: string;
  /** It works only in part without its key: what works, what needs the key. */
  partly?: { why: string; works: string[]; needsKey: string[] } | null;
  actions: ToolAction[];
  /** A tool's own key (like TMDB's): saved encrypted, only its last 4 characters shown. */
  /** env: the .env name that can hold the key instead; fromEnv: it comes from there now. */
  key?: {
    set: boolean;
    label: string;
    /** Without it the tool isn't ready (an optional key only adds to what it does). */
    required?: boolean;
    hint?: string;
    help?: string;
    env?: string | null;
    fromEnv?: boolean;
  } | null;
  /** Built into Walaa, or a connector you made or installed. */
  kind?: "built-in" | "connector" | "plugin";
  /** The account it uses (Google…), when it uses one. */
  account?: ToolAccount | null;
  /** Its logo, or your own picture (null: the app draws its icon). */
  icon?: Icon | null;
}

/** What a plugin can reach, worked out from its files (not from what it says about itself). */
export interface PluginReach {
  /** The web addresses its connectors call. */
  hosts: string[];
  /** Connectors that need a key. */
  keys: string[];
  /** Your accounts it uses (google, github…). */
  accounts: string[];
  /** The tool actions its blocs use. */
  uses: string[];
  /** What asks you first before it runs. */
  risky: string[];
  /** The sites its skills work on. */
  sites: string[];
}

export interface PluginTool {
  name: string;
  title: string;
  about: string;
  actions: { name: string; about: string; bloc: string; params: Record<string, string>; required: string[]; kind: string }[];
}

/** An installed plugin (data/plugins/<name>/). */
export interface InstalledPlugin {
  name: string;
  title: string;
  release: string;
  about: string;
  author: string;
  homepage: string;
  icon: string;
  logo?: Icon | null;
  on: boolean;
  reach: PluginReach;
  tools: PluginTool[];
  added: { connectors: string[]; blocs: string[]; skills: string[]; tools: string[] };
}

/** A plugin as checked (in the store, or a file you chose), before installing. */
export interface PluginInfo {
  name: string;
  title: string;
  release: string;
  about: string;
  author: string;
  homepage: string;
  icon: string;
  logo?: Icon | null;
  connectors: Connector[];
  blocs: { name: string; title: string }[];
  skills: { name: string }[];
  tools: PluginTool[];
  reach: PluginReach;
  /** What it would replace that is yours (it isn't installed then). */
  conflicts?: string[];
  installed?: boolean;
  installedRelease?: string | null;
  /** A store plugin that doesn't read well. */
  error?: string;
}

/** A logo that comes with Walaa (Simple Icons, CC0). */
export interface BrandIcon {
  slug: string;
  title: string;
  /** Its color, without # ("181717"). */
  hex: string;
  /** The SVG path on a 24 × 24 square. */
  path: string;
}

/** What to show for a tool or account: a logo, or your own picture. mine: you chose it. */
export type Icon = ({ kind: "brand" } & BrandIcon & { mine?: boolean }) | { kind: "file"; url: string; mine?: boolean };

/** What a value may be: the apps you allowed, an open window's buttons, your folders… */
export interface ToolChoices {
  choices: { value: string; label?: string; risky?: boolean }[];
  hint?: string;
  /** The app to open to see more (its buttons and fields). */
  open?: string;
}

/** One action of a connector (data/connectors/<name>.json). */
export interface ConnectorAction {
  name: string;
  about: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  params: Record<string, string>;
  required: string[];
  fixed?: Record<string, string | number | boolean>;
  risky?: boolean;
  /** read, create, update, delete or send (by default, from the method). */
  kind?: ToolAction["kind"];
}

/** Your own tool from a web API. The key is never in it: it is kept in the vault. */
export interface Connector {
  version?: number;
  name: string;
  title: string;
  about: string;
  base: string;
  auth: {
    type: "none" | "header" | "query" | "bearer" | "basic" | "account";
    name?: string;
    label?: string;
    help?: string;
    /** type "account": which of your accounts, and the permissions it needs. */
    account?: string;
    scopes?: string[];
  };
  /** Its logo's short name (github): see api.brandIcons. */
  icon?: string;
  actions: ConnectorAction[];
  on?: boolean;
  from?: string;
}

/** GET /connectors: a broken file is listed with what's wrong. */
export type ConnectorFile = (Connector & { ok: true }) | { ok: false; name: string; title: string; error: string };

export type GalleryConnector = Connector & {
  installed: boolean;
  needsKey: boolean;
  account?: string;
  category?: string;
  logo?: Icon | null;
};

export interface BlocInfo {
  name: string;
  title: string;
  about: string;
  ok: boolean;
  when?: string | null;
  cron?: string | null;
  nextRun?: string | null;
  lastRun?: { status: string; startedAt: string } | null;
  /** The tools it uses, the logo of the first one that has one, and what it works with. */
  tools?: string[];
  icon?: Icon | null;
  look?: "desktop" | "agent" | "web" | "ai" | "bloc";
}

/** A page, extension or file a "make …" line made (GET /blocs/made). */
export interface Made {
  id: string;
  kind: "page" | "extension" | "file" | string;
  files: string[];
  folder: string;
  url: string | null;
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
  /** Only an owner may answer (a command on a server). */
  ownerOnly?: boolean;
  /** Approving it needs the owner's password typed again. */
  stepUp?: boolean;
  /** A review: the value laid out for you to change before approving. */
  review?: Review;
  /** “Show me this step”: you do it in Walaa's browser; approving means “I did it”. */
  /** url + hosts: where it can be shown in Chrome instead, with the extension. */
  showMe?: { kind: "fix" | "add"; why: string; url?: string; hosts?: string[] };
}

/** What you showed while a skill ran, waiting for you to keep it (walaa/skills/showme.py). */
export interface Lesson {
  id: string;
  skill: string;
  /** fix: replaces step `step` · add: comes after step `step` · heal: Walaa found step `step` in a new place */
  kind: "fix" | "add" | "heal";
  /** heal only: where the element was, where Walaa found it, and how */
  heal?: { was: string; now: string; how: string };
  step: number;
  about: string;
  steps: SkillStep[];
  run: string;
  elsewhere: number;
  createdAt: string;
}

export type Cell = string | number | boolean | null;
export type ReviewRow = Record<string, Cell> & { _row?: number };

/** What a bloc's `review` shows you (walaa/core/review.py). */
export type Review =
  | { title: string; kind: "table"; columns: string[]; data: ReviewRow[]; more?: number }
  | { title: string; kind: "list"; data: Cell[]; more?: number }
  | { title: string; kind: "fields"; data: Record<string, Cell> }
  | { title: string; kind: "text"; data: string };

/** One event of a run's trace (Inspect). */
export interface TraceEvent {
  type: "step" | "agent" | "turn";
  ms: number; // since the run started
  inside?: string; // the bloc it happened in, when a bloc used another
  // step
  step?: string;
  line?: number;
  // agent
  agent?: string;
  depth?: number;
  goal?: string;
  model?: string;
  tools?: string[];
  rules?: string[];
  // turn
  turn?: number;
  thought?: string;
  action?: string;
  input?: string;
  values?: Record<string, string>;
  thinking?: number;
  // all
  result?: string;
  error?: string;
  took?: number;
}

export interface InspectSummary {
  id?: string;
  file?: string;
  bloc: string;
  source?: string;
  status: string;
  startedAt: string;
  endedAt?: string;
  result?: string | null;
  error?: string;
  agents: string[];
  turns: number;
  steps: number;
  problems: number;
  ms: number;
}

export interface InspectRun extends BlocRun {
  trace?: TraceEvent[];
  inputs?: Record<string, string>;
}

export type Role = "viewer" | "member" | "owner";

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  createdAt?: string;
  lastSignIn?: string | null;
  disabled?: boolean;
  token?: string; // when a program acts for this person, the token's name
}

/** GET /auth/me: who is here, and what this Walaa asks for. */
export interface Me {
  user: User | null;
  accounts: boolean;
  signInNeeded: boolean;
  canSetup: boolean;
  setupNeedsCode: boolean;
  localOpen: boolean;
  fromHere: boolean;
  server: boolean;
}

export interface AccessToken {
  id: string;
  label: string;
  role: Role;
  created: string;
  expires: string | null;
  lastUsed: string | null;
  hint: string;
  username?: string;
  user?: string;
}

export interface ActivityItem {
  at: string;
  event: string;
  by: string | null;
  what?: string;
  status?: number;
  target?: string;
  role?: string;
  via?: string;
  address?: string;
  [key: string]: unknown;
}

export interface SshServer {
  name: string;
  host: string;
  port: number;
  user: string;
  trusted: string | null; // the fingerprint the owner confirmed
  offered: string[]; // fingerprints the server showed, waiting for the owner to confirm one
  allow: string[];
  addedAt: string;
  lastUsed: string | null;
}

export interface SshState {
  enabled: boolean;
  available: boolean;
  publicKey: string | null;
  servers: SshServer[];
}

export interface SshResult {
  exit: number;
  output: string;
  took: number;
}

export interface ListInfo {
  name: string;
  title: string;
  about: string;
  count: number;
  statuses: string[];
  changedAt?: string;
}

export interface ListItem {
  id: string;
  status: string;
  added: string;
  [key: string]: Cell;
}

export interface MyList extends Omit<ListInfo, "count"> {
  items: ListItem[];
}

export interface NoteInfo {
  name: string;
  chars: number;
  start: string;
  changedAt: string;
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
  /** Where it runs: auto (my Chrome when open), chrome, background. */
  engine?: Engine;
  needsAccount?: boolean;
  /** A test passed and you said it was right: it may be scheduled. */
  tested?: boolean;
  record: RunStats;
}

export type Engine = "auto" | "chrome" | "background";

/** How one step went in a test run. */
export type TestResult =
  | "done"
  | "skipped"
  | "asks-first"
  | "not-tried"
  | "not-found"
  | "no-effect"
  | "failed"
  | "shown"
  | "stopped-by-you"
  | "skipped-slip";

/** A test run of a skill, as the Try page shows it (GET /skills/{name}/test). */
export interface TestRunView {
  id: string;
  status: string;
  startedAt?: string;
  inChrome: boolean;
  values: Record<string, string>;
  steps: {
    n: number;
    description: string;
    result?: TestResult;
    why?: string;
    screenshot?: string;
    read?: string;
    lesson?: string;
  }[];
  test: {
    passed: boolean;
    stuckAt: number | null;
    why: string | null;
    stoppedBefore: number | null;
    typed: { label: string; value: string }[];
  };
  /** False when the steps changed since: it no longer counts. */
  current: boolean;
  page?: { title?: string; url?: string } | null;
  endShot?: string | null;
  blockedSends: number;
  error?: string | null;
}

export interface TestState {
  skill: string;
  task: string;
  variables: Record<string, SkillVariable>;
  engine: Engine;
  needsAccount: boolean;
  hosts: string[];
  steps: { n: number; description: string; action: string; label: string; asksFirst: string | null; skip: boolean }[];
  running: boolean;
  lines: string[];
  latest: TestRunView | null;
  passed: boolean;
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
  /** You showed this step while the skill ran. */
  shown?: boolean;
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
  /** Missing in skills made before engines: they run in the background browser. */
  engine?: Engine;
  /** Missing: Walaa decides (a step only you type means yes). */
  needsAccount?: boolean;
}

export interface Schedule {
  id: string;
  skill: string;
  cron: string;
  enabled?: boolean;
  nextRun: string | null;
  /** It runs in your own Chrome, with the extension. */
  inChrome?: boolean;
  /** The computer was off when it was due: run when it's back, skip and tell you, or skip. */
  ifMissed?: "run" | "tell" | "skip";
  /** Where a run asks for your yes (none: Telegram when connected, and Walaa). */
  askIn?: "telegram" | "walaa";
  lastRun?: { at: string; status: string };
}

export interface Health {
  ok: boolean;
  aiReady: boolean;
  canSearch: boolean;
  provider: string;
  providerLabel: string;
  /** The language of the app, the server's messages and Telegram (Settings). */
  language?: "en" | "ar";
  /** Your country's code ("ma"), for searches that take one (Maps); "" = worldwide. */
  country?: string;
}

/** One skill run (GET /runs). */
export interface SkillRun {
  id: string;
  skill: string;
  source: string;
  status: string;
  startedAt: string;
  endedAt?: string;
  stepsDone: number;
  stoppedAt: { n: number; description: string; result?: string; screenshot?: string } | null;
  score: { done: number; total: number } | null;
  error?: string | null;
  read: Record<string, string>;
  page?: { title?: string; url?: string } | null;
  endShot?: string | null;
  foundByAi: { n: number; description: string; how: string }[];
  /** lessons this run left: steps found in a new place, waiting for you to keep them */
  heals?: string[];
}

/** One bloc run (GET /blocs/runs). */
export interface BlocRun {
  file: string;
  id?: string;
  bloc: string;
  source: string;
  status: string;
  startedAt: string;
  endedAt?: string;
  lines?: string[];
  result?: string;
  error?: string;
}

export interface Overview {
  savedMinutesWeek: number;
  timeKnown: boolean;
  runsWeek: number;
  doneWeek: number;
  skillsOn: number;
  mistakesWeek: number;
  today: { at: string; skill: string; status: string; stepsDone?: number; source?: string }[];
}

/** "I noticed something": a suggestion from what Walaa saw (GET /insights). */
export interface Insight {
  kind: string;
  title: string;
  text: string;
  action?: {
    type: "schedule" | "review" | "make" | "teach" | string;
    skill?: string;
    task?: string;
    hosts?: string[];
    recordings?: string[];
    label?: string;
  };
}

/** What "Ask Walaa" proposes for a wish. Nothing runs until you press its button. */
/** The understanding loop (walaa/ai/understand.py): what Walaa understood and needs to ask. */
export interface PlanQuestions {
  goal: string;
  questions: { ask: string; example: string }[];
}

/** One step of a try: read for real, would do (not done), asks you, tells you. */
export interface TryStep {
  line: number;
  what: string;
  did: "read" | "would" | "asks" | "tells";
  about: string;
}

export interface TryResult {
  status: string; // done, failed, stopped, needs inputs
  result?: string;
  error?: string;
  line?: number | null;
  stopped?: string;
  placeholders?: string[];
  steps: TryStep[];
}

export interface PlanWritten {
  text: string;
  note?: string;
  check: {
    ok: boolean;
    errors: { line: number; message: string }[];
    warnings?: { line: number; message: string }[];
    inputs?: Record<string, string>;
    when?: string | null;
    name?: string;
  };
  try: TryResult | null;
}

export interface Proposal {
  action: "run_skill" | "run_bloc" | "schedule_skill" | "write_bloc" | "find" | "open" | "teach" | "answer" | "unclear" | string;
  say: string;
  name?: string;
  title?: string;
  values?: Record<string, string>;
  when?: string;
  cron?: string;
  text?: string;
  place?: string;
  url?: string;
  suggest?: ("teach" | "write_bloc")[];
  wish?: string;
}

export interface AppSettings {
  ai: AiSettings;
  telegram: TelegramStatus;
  claudeDesktop: DesktopStatus;
  setup: SetupState;
}

/** The first-run setup (GET /settings/setup): where keys go, and the .env file it writes. */
export interface SetupState {
  done: boolean;
  keys: "env" | "vault";
  envFile: { path: string; exists: boolean; writable: boolean };
  encrypted: boolean;
  docker: boolean;
}

export interface Recording {
  id: string;
  task: string;
  steps: number;
  typed: number;
  clicks: number;
  hosts: string[];
  recordedAt: string;
}

/** What the person is about to show (POST /teach), and what the AI understood (POST /understand). */
/** Teach → Tell: what Walaa understood, checked by the server (walaa/ai/tell.py). */
export interface TellPlan {
  ok: boolean;
  /** Not ok: the one short question to answer. */
  question: string | null;
  task: string;
  when: { choice: WhenChoice; time: string; day: string; cron: string | null };
  steps: string[];
  sites: string[];
  asksFirst: string[];
  route: "tools" | "show";
  why: string;
  tools: { name: string; title: string; needsKey: string | null; notReady: string | null }[];
  skill: string | null;
  missing: { ask: string; example: string }[];
}

export type WhenChoice = "when_i_ask" | "every_day" | "weekdays" | "every_week" | "every_month";

export interface TeachPlan {
  task: string;
  sites: string[];
  steps?: string[];
  asksFirst?: string[];
  minutes?: number | null;
  when?: string;
  cron?: string | null;
  reads?: string;
  writes?: string;
  sends?: string;
  risky?: string;
  question?: string;
  showTip?: string;
}

/** What the extension is recording right now (GET /watch). */
export interface WatchSession {
  task: string;
  allowedHosts: string[];
  startedAt: string;
  steps: { text: string; value?: string; private?: boolean }[];
  /** A step a run asked you to show: answered where the run asked, not on this screen. */
  lesson?: boolean;
  /** Paused in the side panel: nothing is recorded until you press Continue. */
  paused?: boolean;
}

/** What Find by picture can use on this PC. */
export interface FindPictureReady {
  /** why an engine that compares pictures isn't ready, in plain words */
  whyNot?: Record<string, string>;
  vectors: string[];
  naming: boolean;
  objects: string[];
  words: boolean;
  webSearch: boolean;
  google: boolean;
  folders: string[];
}

/** The picture to search with, kept in data/finds/pictures/<id>/. */
export interface GivenPicture {
  id: string;
  width: number;
  height: number;
  image: string;
  name: string;
  from: "upload" | "url" | "folder";
}

export interface PictureObject {
  label: string;
  confidence?: number;
  /** a short web search for it (from the local vision model) */
  name?: string;
  /** x1, y1, x2, y2 as fractions of the picture. */
  box: [number, number, number, number];
}

/** One thing of "Every thing at once": its own search, side by side with the others. */
export interface PictureThing {
  label: string;
  box: [number, number, number, number];
  /** its cut-out */
  image?: string;
  query: string;
  count: number;
}

/** The live view: one page as the reading browser sees it. */
export interface PageScreen {
  url: string;
  host: string;
  /** a small JPEG of the page (data: address) */
  shot: string;
  /** where its product photo is on it, as fractions */
  rect: [number, number, number, number] | null;
  photo?: string;
  photoScore?: number;
  objects?: { label: string; name?: string; box: [number, number, number, number] }[];
  /** comparing, seeing (finding the things in its photo), done or no photo */
  state?: "comparing" | "seeing" | "done" | "no photo";
  title?: string;
  price?: number | null;
  currency?: string | null;
  stock?: string | null;
}

/** Find by picture, live: what can think, see and compare here (GET /finds/picture/models). */
export interface PictureModels {
  think: string[];
  see: string[];
  compare: string[];
  kinds: string[];
  webSearch: boolean;
  /** where Walaa Images can look: walaa (your search engine), google (Cloud Vision, your key) */
  imageSources?: string[];
}

/** Walaa search: one result. */
export interface SearchHit {
  title: string;
  url: string;
  host: string;
  snippet: string;
  image?: string;
  thumb?: string;
  date?: string;
  source?: string;
  duration?: string;
}

export type SearchTab = "all" | "images" | "news" | "videos";

export interface SearchPage {
  query: string;
  tab: SearchTab;
  page: number;
  engine: string;
  results: SearchHit[];
  more: boolean;
  suggestions: string[];
  correction: string;
  answers: { text: string; url?: string }[];
  infobox: {
    title: string;
    text: string;
    image: string;
    url: string;
    facts: { label: string; value: string }[];
    links: { label: string; url: string }[];
  } | null;
  /** engines of your SearXNG that didn't answer, and why */
  unresponsive?: { engine: string; why: string }[];
  /** your SearXNG's own web engines gave nothing: asked again with these */
  fallback?: string[];
}

export interface SearchAnswer {
  answer: string;
  sources: { n: number; title: string; url: string }[];
}

/** What one of your tools answered for a search ("weather Rabat"): its card above the results. */
export interface ToolCard {
  tool: string;
  action: string;
  from: string;
  icon?: Icon | null;
  title?: string;
  text?: string;
  image?: string;
  url?: string;
  facts?: { label: string; value: string }[];
  list?: string[];
}

/** The cards for a search, and the tools that can answer one (with the words that call them). */
export interface SearchTools {
  answers: ToolCard[];
  tools: { tool: string; title: string; icon?: Icon | null; words: string[]; example: string }[];
}

/** A picture Walaa Images found for a search. */
export interface PictureImage {
  image: string;
  thumb?: string;
  /** the page it is on */
  url: string;
  title: string;
  host: string;
  query: string;
  source: "walaa" | "google";
  width?: number;
  height?: number;
}

export interface PictureImageGroup {
  query: string;
  source: "walaa" | "google";
  images: PictureImage[];
  error?: string;
}

export interface PictureDescribed {
  kind: string;
  summary: string;
  searches: string[];
}

export interface PictureCandidate {
  title?: string;
  url: string;
  image?: string;
  description?: string;
  query?: string;
}

export interface PictureChecked {
  score: number | null;
  /** each thing found; score: that thing cut out and compared with your picture */
  objects: { label: string; name?: string; box: [number, number, number, number]; score?: number }[];
  image: string;
  why?: string;
  /** the whole photo's score, when one of its things was closer (score is then that thing's) */
  whole?: number | null;
  /** which thing was the closest */
  best?: number;
  /** what your Chrome read on the page, checked by Walaa */
  page?: { title?: string; photo?: string; price?: number; currency?: string; stock?: string; brand?: string };
}

/** One round of a deep picture search. */
export interface SearchRound {
  n: number;
  /** each search and how many new results it brought (null: still searching) */
  queries: Record<string, number | null>;
  learned: string;
  best: number | null;
  better?: boolean;
  /** round 1: what the local model saw */
  saw?: Record<string, string>;
  stop?: string;
}

export interface PictureSearchRequest {
  words?: string;
  deep?: boolean;
  rounds?: number;
  read?: boolean;
  readCount?: number;
  /** the live view in the app: what the reading browser sees */
  watch?: boolean;
  /** and the pages in a browser window on this computer */
  window?: boolean;
  /** one search for each thing in the picture */
  everything?: boolean;
  /** what finds the things: auto (on this PC), onnx, ultralytics, ollama or claude (the picture goes to Anthropic) */
  finder?: string;
  /** what finds the things in each page's photo, live (same choices) */
  seeWith?: string;
  /** % alike from which a result counts as close (50 to 99) */
  close?: number;
  box?: number[] | null;
  folders?: string[];
  web?: boolean;
  google?: boolean;
  engine?: string;
  count?: number;
}

export interface PictureHit {
  where: "folder" | "web" | "google";
  match?: string;
  title: string;
  url: string;
  image: string;
  path?: string;
  description?: string;
  score?: number;
  round?: number;
  query?: string;
  /** read from the result's page */
  read?: boolean;
  price?: number;
  currency?: string;
  stock?: "in stock" | "out of stock" | "preorder";
  brand?: string;
  /** the page's real photo was compared with yours */
  photoChecked?: boolean;
  priceByAI?: boolean;
  /** which thing of the picture it was found for (Every thing at once) */
  thing?: number;
}

export interface MapNode {
  id: string;
  kind: "you" | "folder" | "web" | "google";
  image: string;
  title?: string;
  url?: string;
  score?: number;
  group: number;
}

export interface PictureFind {
  id: string;
  at: string;
  request: PictureSearchRequest;
  picture: { image: string; name?: string; width: number; height: number };
  engine: string | null;
  query: string;
  summary: string;
  seen?: Record<string, string>;
  rounds?: SearchRound[];
  things?: PictureThing[];
  results: PictureHit[];
  map: { nodes: MapNode[]; links: { a: string; b: string; w: number }[] };
}

/** A search running in the background (it goes on when the page reloads). */
export interface FindJob {
  id: string;
  request: FindRequest & { picture?: string };
  /** A picture search's results so far, while it runs. */
  live?: {
    picture: string;
    count: number;
    results: PictureHit[];
    query?: string;
    comparing?: boolean;
    reading?: boolean;
    rounds?: SearchRound[];
    things?: PictureThing[];
    screens?: PageScreen[];
  };
  status: "running" | "done" | "failed";
  startedAt: string;
  endedAt?: string;
  steps: { at: number; text: string }[];
  findId: string | null;
  error: string | null;
}

export interface FindRequest {
  query: string;
  budget?: string;
  location?: string;
  needs?: string;
  sort?: string;
  page?: string;
}

export interface FindItem {
  title: string;
  url?: string;
  site?: string;
  kind?: string;
  image?: string;
  price?: number | null;
  price_text?: string;
  currency?: string;
  location?: string;
  address?: string;
  rating?: number | null;
  reviews?: number | null;
  seller?: string;
  condition?: string;
  description?: string;
  fits?: string;
  hours?: string;
  phone?: string;
  channel?: string;
  duration?: string;
  review?: string;
  pros?: string[];
  cons?: string[];
  notes?: string;
  picked?: boolean;
}

/** A saved search and what it found (data/finds/<id>.json). */
export interface Find {
  id: string;
  at: string;
  kind?: string;
  request: FindRequest;
  summary?: string;
  bestPick?: string;
  bestPickWhy?: string;
  notice?: string;
  verdict?: string;
  tips?: string[];
  results: FindItem[];
}

/** A page the person gave Walaa from the extension (Read this page for Walaa). */
/** Read this page and report (walaa/find/report.py). */
export interface PageReport {
  id: string;
  page: string;
  url: string;
  pageTitle: string;
  question: string;
  title: string;
  summary: string;
  points: string[];
  table: { columns: string[]; rows: string[][] };
  at: number;
  cut?: boolean;
}

export interface ReportSummary {
  id: string;
  title: string;
  question: string;
  url: string;
  pageTitle: string;
  at: number;
  rows: number;
}

export const reportFileUrl = (id: string, kind: "csv" | "md") => `/reports/${encodeURIComponent(id)}/report.${kind}`;

export interface GivenPage {
  id: string;
  title: string;
  url: string;
  links: number;
  at: number;
}

export interface ProviderInfo {
  label: string;
  maker: string;
  keysUrl: string;
  model: string;
  defaultModel: string;
  key: { set: boolean; source: string | null; hint: string; at?: string | null };
}

/** Settings → AI (GET /settings, "ai"). */
export interface AiSettings {
  provider: string;
  providers: Record<string, ProviderInfo>;
  encrypted: boolean;
  localUrl: string;
  localIsThisComputer: boolean;
  localSearch: boolean;
  search: { engine: string | null; ready: boolean; searxngUrl: string; braveKey: { set: boolean; hint: string } };
}

export interface TelegramStatus {
  connected: boolean;
  botName?: string | null;
  paired: boolean;
  chatName?: string | null;
  pairCode?: string | null;
  pairLink?: string | null;
  pairExpires?: string | null;
  running: boolean;
  webhook?: string | null;
  problem?: string | null;
  /** The token is in .env (TELEGRAM_BOT_TOKEN): Disconnect can't remove it. */
  fromEnv?: boolean;
}

export interface DesktopStatus {
  installed: boolean;
  connected: boolean;
  configs: string[];
  snippet: unknown;
}

export interface TrashItem {
  id: string;
  kind: string;
  label: string;
  at: string;
}

/** A table read for "Repeat for each row", with the column suggested for each value. */
export interface BatchTable {
  columns: string[];
  rows: Record<string, string>[];
  mapping: Record<string, string | null>;
}

export type BatchStatus = "waiting" | "running" | "done" | "stopped" | "failed" | string;

export interface BatchSummary {
  id: string;
  skill: string;
  task?: string;
  createdAt: string;
  status: BatchStatus;
  rows: number;
  counts: Record<string, number>;
}

export interface BatchRow {
  n: number;
  cells: Record<string, string>;
  values: Record<string, string>;
  status: BatchStatus;
  run?: string;
  error?: string;
  read?: Record<string, string>;
  /** where the run ended, and the first things it found there (a search's results…) */
  page?: { title: string; url: string };
  found?: { text: string; url: string }[];
}

export interface Batch extends Omit<BatchSummary, "rows" | "counts"> {
  rows: BatchRow[];
  current?: number;
  mapping: Record<string, string>;
  columns: string[];
}

/** The report of a batch, to download (.csv opens in Excel). */
export const batchReportUrl = (id: string) => `/batches/${encodeURIComponent(id)}/report.csv`;

/** Sent when the server says "sign in first" (a session ended, or someone signed out). */
export const SIGNED_OUT = "walaa:signed-out";

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && ((data as { signIn?: boolean }).signIn || (data as { setup?: boolean }).setup))
    window.dispatchEvent(new Event(SIGNED_OUT)); // the app shows the sign-in page
  if (!res.ok) {
    const detail = (data as { detail?: unknown }).detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail && typeof detail === "object" && "message" in detail
          ? String((detail as { message: unknown }).message)
          : `The server said ${res.status}`;
    const err = new Error(message) as Error & { node?: string; changed?: string };
    if (detail && typeof detail === "object" && "node" in detail) err.node = String((detail as { node: unknown }).node);
    // 409: the file changed since it was opened; this is its version now
    if (res.status === 409 && detail && typeof detail === "object" && "hash" in detail)
      err.changed = String((detail as { hash: unknown }).hash);
    throw err;
  }
  return data as T;
}

export const api = {
  blocs: () => call<BlocInfo[] | { blocs: BlocInfo[] }>("GET", "/blocs"),
  graphOf: (name: string) =>
    call<{ name: string; graph: Graph; text: string; hash: string }>("GET", `/blocs/${encodeURIComponent(name)}/graph`),
  /** The saved file's version: it changes when the bloc is saved anywhere (VS Code, an AI, another window). */
  blocHash: (name: string) => call<{ name: string; hash: string | null }>("GET", `/blocs/${encodeURIComponent(name)}/hash`),
  graphOfText: (text: string) => call<{ graph: Graph }>("POST", "/blocs/graph", { text }),
  code: (graph: Graph) => call<CodeResult>("POST", "/blocs/code", graph),
  /** `base`: the version opened; the server refuses (409) when the file changed since. */
  save: (name: string, graph: Graph, base?: string) =>
    call<{ name: string; code: string; check: CheckResult; lineNodes: (string | null)[]; hash: string }>(
      "PUT",
      `/blocs/${encodeURIComponent(name)}/graph`,
      base ? { ...graph, base } : graph,
    ),
  run: (name: string, inputs: Record<string, string>) =>
    call<{ started: boolean; id: string }>("POST", `/blocs/${encodeURIComponent(name)}/run`, { inputs }),
  runState: (id: string) => call<RunState>("GET", `/blocs/runs/${encodeURIComponent(id)}`),
  stop: (id: string) => call<unknown>("POST", `/blocs/runs/${encodeURIComponent(id)}/stop`),
  agents: () => call<SavedAgent[]>("GET", "/agents"),
  services: () => call<Service[]>("GET", "/services"),
  saveService: (name: string, s: Pick<Service, "title" | "about" | "fields">) =>
    call<Service>("PUT", `/services/${encodeURIComponent(name)}`, s),
  deleteService: (name: string) => call<unknown>("DELETE", `/services/${encodeURIComponent(name)}`),
  agent: (name: string) => call<{ name: string; text: string; check: SavedAgent }>("GET", `/agents/${encodeURIComponent(name)}`),
  refreshAgentSources: (name: string) =>
    call<{ sources: { source: string; file: string; ok: boolean; read?: boolean; error?: string }[] }>(
      "POST",
      `/agents/${encodeURIComponent(name)}/sources/refresh`,
    ),
  writeAgent: (form: AgentForm) => call<{ text: string; check: SavedAgent }>("POST", "/agents/write", form),
  saveAgent: (name: string, text: string) =>
    call<{ name: string; check: SavedAgent }>("PUT", `/agents/${encodeURIComponent(name)}`, { text }),
  deleteAgent: (name: string) => call<unknown>("DELETE", `/agents/${encodeURIComponent(name)}`),
  models: () => call<Models>("GET", "/agents/models"),
  agentNotes: (name: string) => call<AgentNote[]>("GET", `/agents/${encodeURIComponent(name)}/notes`),
  agentNote: (name: string, file: string) =>
    call<{ file: string; text: string }>("GET", `/agents/${encodeURIComponent(name)}/notes/${encodeURIComponent(file)}`),
  saveAgentNote: (name: string, file: string, text: string) =>
    call<AgentNote>("PUT", `/agents/${encodeURIComponent(name)}/notes/${encodeURIComponent(file)}`, { text }),
  deleteAgentNote: (name: string, file: string) =>
    call<unknown>("DELETE", `/agents/${encodeURIComponent(name)}/notes/${encodeURIComponent(file)}`),
  searchAgentNotes: (name: string, question: string) =>
    call<NoteHit[]>("POST", `/agents/${encodeURIComponent(name)}/notes/search`, { question }),
  tryAgent: (name: string, task: string) =>
    call<{ started: boolean; id: string }>("POST", `/agents/${encodeURIComponent(name)}/run`, { task }),
  answer: (
    approval: string,
    decision: "approve" | "skip" | "stop",
    edited?: unknown,
    check?: { password: string; username?: string },
  ) => call<unknown>("POST", `/approvals/${encodeURIComponent(approval)}`, { decision, edited, ...check }),
  me: () => call<Me>("GET", "/auth/me"),
  setup: (body: { username: string; password: string; name: string; code?: string }) =>
    call<{ user: User }>("POST", "/auth/setup", body),
  signInAs: (username: string, password: string) => call<{ user: User }>("POST", "/auth/sign-in", { username, password }),
  signOut: () => call<unknown>("POST", "/auth/sign-out"),
  changePassword: (old: string, next: string) => call<unknown>("POST", "/auth/password", { old, new: next }),
  tokens: (everyone = false) => call<AccessToken[]>("GET", `/auth/tokens?everyone=${everyone}`),
  makeToken: (label: string, role?: Role, days?: number) =>
    call<AccessToken & { token: string }>("POST", "/auth/tokens", { label, role, days }),
  revokeToken: (id: string) => call<unknown>("DELETE", `/auth/tokens/${encodeURIComponent(id)}`),
  activity: (who = "") => call<ActivityItem[]>("GET", `/auth/activity?limit=300&who=${encodeURIComponent(who)}`),
  authSettings: (localOpen: boolean) => call<{ localOpen: boolean }>("PUT", "/auth/settings", { localOpen }),
  users: () => call<User[]>("GET", "/users"),
  addUser: (body: { username: string; password: string; name: string; role: Role }) => call<User>("POST", "/users", body),
  changeUser: (id: string, change: { name?: string; role?: Role; disabled?: boolean; password?: string }) =>
    call<User>("PATCH", `/users/${encodeURIComponent(id)}`, change),
  removeUser: (id: string) => call<unknown>("DELETE", `/users/${encodeURIComponent(id)}`),
  ssh: () => call<SshState>("GET", "/ssh"),
  sshEnable: (enabled: boolean) => call<SshState>("PUT", "/ssh/settings", { enabled }),
  sshKey: () => call<{ publicKey: string }>("POST", "/ssh/key"),
  sshAdd: (body: { name: string; host: string; port: number; user: string }) => call<SshServer>("POST", "/ssh/servers", body),
  sshTrust: (name: string, fingerprint: string) =>
    call<SshServer>("POST", `/ssh/servers/${encodeURIComponent(name)}/trust`, { fingerprint }),
  sshAllow: (name: string, commands: string[]) =>
    call<SshServer>("PUT", `/ssh/servers/${encodeURIComponent(name)}/allow`, { commands }),
  sshTest: (name: string) => call<SshResult>("POST", `/ssh/servers/${encodeURIComponent(name)}/test`),
  sshRun: (name: string, command: string, timeout = 60) =>
    call<SshResult>("POST", `/ssh/servers/${encodeURIComponent(name)}/run`, { command, timeout }),
  sshRemove: (name: string) => call<unknown>("DELETE", `/ssh/servers/${encodeURIComponent(name)}`),
  lists: () => call<{ lists: ListInfo[]; notes: NoteInfo[] }>("GET", "/lists"),
  list: (name: string) => call<MyList>("GET", `/lists/${encodeURIComponent(name)}`),
  makeList: (title: string, statuses: string[]) => call<MyList>("POST", "/lists", { title, statuses }),
  deleteList: (name: string) => call<unknown>("DELETE", `/lists/${encodeURIComponent(name)}`),
  addItems: (name: string, items: unknown) =>
    call<{ added: number; skipped: number }>("POST", `/lists/${encodeURIComponent(name)}/items`, { items }),
  changeItem: (name: string, item: string, values: Record<string, Cell>) =>
    call<ListItem>("PATCH", `/lists/${encodeURIComponent(name)}/items/${encodeURIComponent(item)}`, { values }),
  removeItem: (name: string, item: string) =>
    call<unknown>("DELETE", `/lists/${encodeURIComponent(name)}/items/${encodeURIComponent(item)}`),
  note: (name: string) => call<{ name: string; text: string }>("GET", `/notes/${encodeURIComponent(name)}`),
  saveNote: (name: string, text: string) => call<unknown>("PUT", `/notes/${encodeURIComponent(name)}`, { text, mode: "replace" }),
  deleteNote: (name: string) => call<unknown>("DELETE", `/notes/${encodeURIComponent(name)}`),
  approvals: (status: "pending" | "all" = "pending") => call<Approval[]>("GET", `/approvals?status=${status}`),
  skillList: () => call<SkillSummary[]>("GET", "/skills"),
  skill: (name: string) => call<Skill>("GET", `/skills/${encodeURIComponent(name)}`),
  skillStats: (name: string) => call<RunStats>("GET", `/skills/${encodeURIComponent(name)}/stats`),
  changeSkill: (
    name: string,
    change: {
      minutesSaved?: number | null;
      approvals?: Record<number, boolean>;
      skips?: Record<number, boolean>;
      engine?: Engine;
      needsAccount?: boolean | null;
    },
  ) => call<Skill>("PATCH", `/skills/${encodeURIComponent(name)}`, change),
  editSkill: (name: string, instruction: string) =>
    call<Skill>("POST", `/skills/${encodeURIComponent(name)}/edit`, { instruction }),
  deleteSkill: (name: string) => call<unknown>("DELETE", `/skills/${encodeURIComponent(name)}`),
  runSkill: (skill: string, values: Record<string, string>, show: boolean, askEach: boolean, inChrome = false) =>
    call<{ started: boolean; id: string }>("POST", "/runs", { skill, values, show, ask_each: askEach, in_chrome: inChrome }),
  inspectRuns: (agents = false) => call<InspectSummary[]>("GET", `/inspect/runs?limit=80&agents=${agents}`),
  inspectRun: (key: string) => call<InspectRun>("GET", `/inspect/runs/${encodeURIComponent(key)}`),
  activeBlocs: () => call<(BlocRun & { title?: string; trace?: TraceEvent[] })[]>("GET", "/blocs/active"),
  stopRun: () => call<{ stopping: string }>("POST", "/runs/active/stop"),
  activeRun: () => call<{ skill: string; source: string; lines: string[]; startedAt: string } | null>("GET", "/runs/active"),
  clearRuns: (skill: string | null, filter: { status?: "failed"; olderThanDays?: number }) =>
    call<{ removed: number }>("POST", "/runs/clear", { skill, ...filter }),
  signIn: (url: string) => call<unknown>("POST", "/signin", { url }),
  schedules: () => call<{ running: boolean; schedules: Schedule[] }>("GET", "/schedules"),
  addSchedule: (skill: string, cron: string, values: Record<string, string>, show: boolean, inChrome = false) =>
    call<Schedule>("POST", "/schedules", { skill, cron, values, show, in_chrome: inChrome }),
  /** Teach → Relax: turn a tested task on, with what happens when the computer was off and where it asks. */
  relax: (
    skill: string,
    cron: string,
    values: Record<string, string>,
    ifMissed: "run" | "tell" | "skip",
    askIn: "telegram" | "walaa",
  ) => call<Schedule>("POST", "/schedules", { skill, cron, values, if_missed: ifMissed, ask_in: askIn }),
  removeSchedule: (id: string) => call<unknown>("DELETE", `/schedules/${encodeURIComponent(id)}`),
  health: () => call<Health>("GET", "/health"),
  setCountry: (country: string) => call<{ country: string }>("PUT", "/settings/country", { country }),
  runs: (skill?: string, limit = 200) =>
    call<SkillRun[]>("GET", `/runs?limit=${limit}${skill ? `&skill=${encodeURIComponent(skill)}` : ""}`),
  deleteRun: (id: string) => call<unknown>("DELETE", `/runs/${encodeURIComponent(id)}`),
  resumeRun: (id: string) =>
    call<{ from: number; description: string }>("POST", `/runs/${encodeURIComponent(id)}/resume`, { show: true }),
  blocRuns: (limit = 100) => call<BlocRun[]>("GET", `/blocs/runs?limit=${limit}`),
  deleteBloc: (name: string) => call<unknown>("DELETE", `/blocs/${encodeURIComponent(name)}`),
  checkBloc: (text: string) => call<CheckResult>("POST", "/blocs/check", { text }),
  runsNow: () => call<RunNow>("GET", "/blocs/runs/now"),
  exportRun: (run: string, body: { name: string; to: ExportTo; target?: string; mode?: "add" | "replace" }) =>
    call<RunOutput>("POST", `/blocs/runs/${encodeURIComponent(run)}/export`, body),
  sheets: () => call<{ name: string; rows: number; changed: number }[]>("GET", "/sheets"),
  deleteSheet: (name: string) => call<unknown>("DELETE", `/sheets/${encodeURIComponent(name)}`),
  blocReference: () => call<{ reference: string }>("GET", "/blocs/reference"),
  /** What each name held in the bloc's last run (its kind, fields and a short preview). */
  blocValues: (name: string) =>
    call<{ run: string | null; at: string | null; values: Record<string, ValueShape> }>(
      "GET",
      `/blocs/${encodeURIComponent(name)}/values`,
    ),
  made: () => call<Made[]>("GET", "/blocs/made"),
  deleteBlocRun: (file: string) => call<unknown>("DELETE", `/blocs/runs/${encodeURIComponent(file)}`),
  clearBlocRuns: (filter: { olderThanDays?: number; bloc?: string }) =>
    call<{ removed: number }>("POST", "/blocs/runs/clear", filter),
  overview: () => call<Overview>("GET", "/overview"),
  insights: () => call<Insight[]>("GET", "/insights"),
  settings: () => call<AppSettings>("GET", "/settings"),
  setupState: () => call<SetupState>("GET", "/settings/setup"),
  setSetup: (body: { keys?: "env" | "vault"; done?: boolean }) =>
    call<SetupState & { moved: number }>("PUT", "/settings/setup", body),
  ask: (text: string) => call<Proposal>("POST", "/ask", { text }),
  runBloc: (name: string, inputs: Record<string, string>) =>
    call<{ started: boolean; id: string }>("POST", `/blocs/${encodeURIComponent(name)}/run`, { inputs }),
  addScheduleCron: (skill: string, cron: string, values: Record<string, string>) =>
    call<Schedule>("POST", "/schedules", { skill, cron, values }),
  planUnderstand: (request: string) => call<PlanQuestions>("POST", "/plans/understand", { request }),
  planWrite: (request: string, answers: { ask: string; answer: string }[], inputs: Record<string, string> = {}) =>
    call<PlanWritten>("POST", "/plans/write", { request, answers, inputs }),
  tryBloc: (text: string, inputs: Record<string, string>) => call<TryResult>("POST", "/blocs/try", { text, inputs }),
  newBloc: (text: string) => call<{ name: string }>("POST", "/blocs/new", { text }),
  writeBloc: (description: string, current?: string) =>
    call<{ text: string; note?: string; check?: { ok: boolean } }>("POST", "/blocs/write", { description, current }),
  recordings: () => call<Recording[]>("GET", "/recordings"),
  deleteRecording: (id: string) => call<unknown>("DELETE", `/recordings/${encodeURIComponent(id)}`),
  makeSkill: (recordings: string[], name: string | null, ai: boolean, minutesSaved: number | null) =>
    call<Skill>("POST", "/skills", { recordings, name, ai, minutesSaved }),
  understand: (description: string) => call<TeachPlan>("POST", "/understand", { description }),
  teachPlan: () => call<TeachPlan | null>("GET", "/teach"),
  tellUnderstand: (description: string, answer: string, signal?: AbortSignal) =>
    call<TellPlan>("POST", "/teach/understand", { description, answer }, signal),
  setTeachPlan: (plan: {
    task: string;
    sites: string[];
    minutes: number | null;
    when: string;
    cron: string | null;
    steps?: string[];
    asksFirst?: string[];
  }) => call<TeachPlan>("POST", "/teach", plan),
  clearTeachPlan: () => call<unknown>("DELETE", "/teach"),
  /** Teach in Walaa's own browser, without the extension. */
  showTask: (url: string, task: string, sites: string[]) => call<{ opened: string }>("POST", "/teach/show", { url, task, sites }),
  /** Let Walaa try the task itself from your words; it asks you before anything risky. */
  tryTask: (url: string, task: string, sites: string[], description: string, look = true, inChrome = false) =>
    call<{ opened: string }>("POST", "/teach/try", { url, task, sites, description, look, in_chrome: inChrome }),
  /** Can the AI see a picture of the page while it tries? (only a local model that sees pictures) */
  canLook: () => call<{ can: boolean; why: string }>("GET", "/teach/look"),
  showing: () =>
    call<{ showing: boolean; last: string | null; task: string; mode: "show" | "try"; lines: string[] }>("GET", "/teach/show"),
  showDone: () => call<{ showing: boolean }>("POST", "/teach/show/done"),
  watch: () => call<WatchSession | null>("GET", "/watch"),
  clearWatch: () => call<{ watching: boolean }>("POST", "/watch/clear"),
  find: (request: FindRequest) => call<Find>("POST", "/finds", request),
  startFind: (request: FindRequest) => call<FindJob>("POST", "/finds/start", request),
  findJobs: () => call<FindJob[]>("GET", "/finds/jobs"),
  findJob: (id: string) => call<FindJob>("GET", `/finds/jobs/${encodeURIComponent(id)}`),
  finds: () => call<{ id: string; query: string; count: number; at: string }[]>("GET", "/finds"),
  findOne: (id: string) => call<Find>("GET", `/finds/${encodeURIComponent(id)}`),
  reviewFind: (id: string) => call<Find>("POST", `/finds/${encodeURIComponent(id)}/review`),
  deleteFind: (id: string) => call<unknown>("DELETE", `/finds/${encodeURIComponent(id)}`),
  clearFinds: () => call<unknown>("POST", "/finds/clear"),
  findPictureReady: () => call<FindPictureReady>("GET", "/finds/picture/engines"),
  pictureSearches: () => call<{ id: string; at: string; summary: string; count: number }[]>("GET", "/finds/picture/searches"),
  takePicture: (body: { upload?: string; name?: string; url?: string; path?: string }) =>
    call<GivenPicture>("POST", "/finds/picture/take", body),
  pictureObjects: (id: string, engine = "auto") =>
    call<PictureObject[]>("POST", `/finds/picture/${encodeURIComponent(id)}/objects?engine=${encodeURIComponent(engine)}`),
  startPictureSearch: (id: string, body: PictureSearchRequest) =>
    call<FindJob>("POST", `/finds/picture/${encodeURIComponent(id)}/start`, body),
  pictureFind: (id: string) => call<PictureFind>("GET", `/finds/picture/${encodeURIComponent(id)}`),
  deletePictureFind: (id: string) => call<unknown>("DELETE", `/finds/picture/${encodeURIComponent(id)}`),
  search: (q: string, tab: SearchTab, page = 1, time = "", lang = "") =>
    call<SearchPage>("GET", `/search/web?${new URLSearchParams({ q, tab, page: String(page), time, lang })}`),
  searchSuggest: (q: string) => call<string[]>("GET", `/search/suggest?${new URLSearchParams({ q })}`),
  teachAfter: (name: string, after: number, values: Record<string, string> = {}) =>
    call<{ started: boolean; id: string }>("POST", `/skills/${encodeURIComponent(name)}/teach`, { after, values }),
  lessons: (name: string) => call<{ lessons: Lesson[] }>("GET", `/skills/${encodeURIComponent(name)}/lessons`),
  batchTable: (name: string, table: { source: "file" | "sheet" | "google"; name?: string; content?: string; link?: string }) =>
    call<BatchTable>("POST", `/skills/${encodeURIComponent(name)}/batch/table`, table),
  startBatch: (
    name: string,
    body: {
      rows: Record<string, string>[];
      mapping: Record<string, string | null>;
      columns: string[];
      in_chrome: boolean;
      show: boolean;
    },
  ) => call<BatchSummary>("POST", `/skills/${encodeURIComponent(name)}/batches`, body),
  batches: (name: string) => call<{ batches: BatchSummary[] }>("GET", `/skills/${encodeURIComponent(name)}/batches`),
  batch: (id: string) => call<Batch>("GET", `/batches/${encodeURIComponent(id)}`),
  stopBatch: (id: string) => call<{ stopping: boolean }>("POST", `/batches/${encodeURIComponent(id)}/stop`),
  batchAgain: (id: string) => call<BatchSummary>("POST", `/batches/${encodeURIComponent(id)}/again`),
  testState: (name: string) => call<TestState>("GET", `/skills/${encodeURIComponent(name)}/test`),
  /** A test run: every step on one item, checked, stopping before anything that sends. */
  startTest: (name: string, values: Record<string, string>, showStep?: number) =>
    call<{ started: boolean }>("POST", `/skills/${encodeURIComponent(name)}/test`, { values, show_step: showStep ?? null }),
  testOk: (name: string, log: string) => call<{ at: string }>("POST", `/skills/${encodeURIComponent(name)}/test/ok`, { log }),
  lessonChoice: (name: string, id: string, keep: boolean) =>
    call<{ kept: boolean }>("POST", `/skills/${encodeURIComponent(name)}/lessons/${encodeURIComponent(id)}`, { keep }),
  setLanguage: (language: "en" | "ar") => call<{ language: "en" | "ar" }>("PUT", "/settings/language", { language }),
  searchTools: (q: string) => call<SearchTools>("GET", `/search/tools?${new URLSearchParams({ q })}`),
  /** Use a tool action with any values (lists and tables too): never a risky one, those need your yes. */
  useTool: (tool: string, action: string, values: Record<string, unknown>) =>
    call<{ result: unknown }>("POST", `/tools/${encodeURIComponent(tool)}/${encodeURIComponent(action)}`, { values }),
  searchAnswer: (q: string, results: SearchHit[], read = true) =>
    call<SearchAnswer>("POST", "/search/answer", {
      q,
      read,
      results: results.slice(0, 16).map(({ title, url, snippet }) => ({ title, url, snippet })),
    }),
  pictureModels: () => call<PictureModels>("GET", "/finds/picture/models"),
  describePicture: (id: string, body: { think: string; kind: string; words: string; send: boolean; box?: number[] | null }) =>
    call<PictureDescribed>("POST", `/finds/picture/${encodeURIComponent(id)}/describe`, body),
  pictureCandidates: (searches: string[], count: number) =>
    call<PictureCandidate[]>("POST", "/finds/picture/candidates", { searches, count }),
  pictureImages: (
    id: string,
    body: { searches: string[]; sources: string[]; perSearch: number; send: boolean; box?: number[] | null },
  ) => call<PictureImageGroup[]>("POST", `/finds/picture/${encodeURIComponent(id)}/images`, body),
  pictureLearn: (
    id: string,
    body: { think: string; titles: string[]; tried: string[]; words: string; send: boolean; box?: number[] | null },
  ) => call<{ learned: string; searches: string[] }>("POST", `/finds/picture/${encodeURIComponent(id)}/learn`, body),
  pictureCheck: (
    id: string,
    body: {
      url: string;
      image?: string;
      thumb?: string;
      parts?: boolean;
      box?: number[] | null;
      page?: Record<string, string>;
      see: string;
      engine: string;
    },
  ) => call<PictureChecked>("POST", `/finds/picture/${encodeURIComponent(id)}/check`, body),
  pictureFinish: (id: string, request: Record<string, unknown>, items: Record<string, unknown>[]) =>
    call<PictureFind>("POST", `/finds/picture/${encodeURIComponent(id)}/finish`, { request, items }),
  pages: () => call<GivenPage[]>("GET", "/pages"),
  deletePage: (id: string) => call<unknown>("DELETE", `/pages/${encodeURIComponent(id)}`),
  pageReport: (id: string, question: string) => call<PageReport>("POST", `/pages/${encodeURIComponent(id)}/report`, { question }),
  reports: () => call<ReportSummary[]>("GET", "/reports"),
  report: (id: string) => call<PageReport>("GET", `/reports/${encodeURIComponent(id)}`),
  setAi: (body: {
    provider: string;
    model?: string;
    localUrl?: string;
    localSearch?: boolean;
    searchEngine?: string;
    searxngUrl?: string;
  }) => call<unknown>("PUT", "/settings/ai", body),
  saveKey: (provider: string, value: string) => call<unknown>("PUT", `/settings/keys/${provider}`, { value }),
  removeKey: (provider: string) => call<unknown>("DELETE", `/settings/keys/${provider}`),
  saveSearchKey: (value: string) => call<unknown>("PUT", "/settings/search-key", { value }),
  removeSearchKey: () => call<unknown>("DELETE", "/settings/search-key"),
  localModels: () => call<{ models: string[] }>("GET", "/settings/local-models"),
  testAi: () => call<{ model: string; asked?: string }>("POST", "/settings/ai/test"),
  connectTelegram: (value: string) => call<unknown>("PUT", "/settings/telegram", { value }),
  newPairCode: () => call<unknown>("POST", "/settings/telegram/pair"),
  takeOverBot: () => call<unknown>("POST", "/settings/telegram/take-over"),
  disconnectTelegram: () => call<unknown>("DELETE", "/settings/telegram"),
  addToDesktop: () => call<unknown>("POST", "/settings/claude-desktop"),
  removeFromDesktop: () => call<unknown>("DELETE", "/settings/claude-desktop"),
  desktopApps: () => call<DesktopApps>("GET", "/desktop/apps"),
  setDesktopApps: (apps: string[]) => call<DesktopApps>("PUT", "/desktop/apps", { apps }),
  addresses: () => call<{ addresses: Address[] }>("GET", "/addresses"),
  changeAddress: (name: string, url: string) => call<{ addresses: Address[] }>("PUT", `/addresses/${name}`, { url }),
  resetAddress: (name: string) => call<{ addresses: Address[] }>("DELETE", `/addresses/${name}`),
  connectorFromOpenAPI: (body: { text?: string; url?: string }) =>
    call<{ spec: Connector; notes: string[] }>("POST", "/connectors/openapi", body),
  switchAction: (tool: string, action: string, on: boolean) =>
    call<{ tool: string; action: string; on: boolean }>("PUT", `/tools/${tool}/${action}/on`, { on }),
  pictureEngines: () => call<PictureEngines>("GET", "/pictures/engines"),
  choosePictureEngine: (engine: string, model = "") => call<PictureEngines>("PUT", "/pictures/engines", { engine, model }),
  installPictureEngine: (name: string) => call<PictureEngines>("POST", `/pictures/engines/${name}/install`),
  desktopTeach: () => call<DesktopTeach>("GET", "/desktop/teach"),
  startDesktopTeach: () => call<DesktopTeach>("POST", "/desktop/teach/start"),
  stopDesktopTeach: () => call<DesktopTeach>("POST", "/desktop/teach/stop"),
  extension: () => call<ExtensionState>("GET", "/extension"),
  unpairExtension: () => call<{ unpaired: boolean }>("POST", "/extension/unpair"),
  setExtensionPolicy: (p: Partial<ExtensionPolicy>) => call<ExtensionState>("PUT", "/extension/policy", p),
  /** The extension as a .zip (unzip it, then Load unpacked in Chrome). */
  extensionDownload: "/extension/download",
  tryDesktopTeach: () => call<DesktopTeach>("POST", "/desktop/teach/try"),
  stopTryDesktopTeach: () => call<DesktopTeach>("POST", "/desktop/teach/try/stop"),
  pauseDesktopTeach: (paused: boolean) => call<DesktopTeach>("PUT", "/desktop/teach/pause", { paused }),
  /** The address the live view listens to (server-sent events, the same state as desktopTeach). */
  desktopTeachLive: "/desktop/teach/live",
  handDesktopTeach: (note: string) => call<DesktopTeach>("POST", "/desktop/teach/hand", { note }),
  removeDesktopStep: (index: number) => call<DesktopTeach>("DELETE", `/desktop/teach/steps/${index}`),
  forgetDesktopTeach: () => call<DesktopTeach>("POST", "/desktop/teach/forget"),
  openWith: () => call<OpenWith>("GET", "/files/open-with"),
  setOpenWith: (ext: string, app: string) => call<OpenWith>("PUT", `/files/open-with/${encodeURIComponent(ext)}`, { app }),
  folders: () => call<{ folders: AllowedFolder[] }>("GET", "/files/folders"),
  addFolder: (name: string, path: string) =>
    call<{ folders: AllowedFolder[] }>("PUT", `/files/folders/${encodeURIComponent(name)}`, { path }),
  removeFolder: (name: string) => call<{ folders: AllowedFolder[] }>("DELETE", `/files/folders/${encodeURIComponent(name)}`),
  accounts: () => call<AccountStatus[]>("GET", "/accounts"),
  saveAccountClient: (name: string, clientId: string, clientSecret: string) =>
    call<AccountStatus>("PUT", `/accounts/${encodeURIComponent(name)}/client`, { clientId, clientSecret }),
  forgetAccount: (name: string) => call<AccountStatus>("DELETE", `/accounts/${encodeURIComponent(name)}/client`),
  plugins: () => call<{ installed: InstalledPlugin[]; store: PluginInfo[] }>("GET", "/plugins"),
  /** What a plugin .zip (as base64) would add and reach, without installing it. */
  previewPlugin: (file: string) => call<PluginInfo>("POST", "/plugins/preview", { file }),
  installPlugin: (file: string, update = false) => call<InstalledPlugin>("POST", "/plugins", { file, update }),
  installStorePlugin: (name: string, update = false) =>
    call<InstalledPlugin>("POST", `/plugins/store/${encodeURIComponent(name)}${update ? "?update=true" : ""}`),
  turnPlugin: (name: string, on: boolean) => call<InstalledPlugin>("PUT", `/plugins/${encodeURIComponent(name)}/on`, { on }),
  removePlugin: (name: string) => call<InstalledPlugin>("DELETE", `/plugins/${encodeURIComponent(name)}`),
  /** A plugin .zip from your connectors, blocs and skills, to share. */
  makePlugin: async (spec: {
    name: string;
    title?: string;
    about?: string;
    connectors: string[];
    blocs: string[];
    skills: string[];
  }) => {
    const res = await fetch("/plugins/make", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(spec),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(typeof data.detail === "string" ? data.detail : `The server said ${res.status}`);
    }
    return res.blob();
  },
  brandIcons: (q = "", limit = 60) => call<BrandIcon[]>("GET", `/icons/brands?q=${encodeURIComponent(q)}&limit=${limit}`),
  /** Give a tool (or "account:<name>") another logo, or your own SVG/PNG as base64. */
  setToolIcon: (name: string, choice: { brand?: string; file?: string }) =>
    call<{ icon: Icon | null }>("PUT", `/icons/tool/${encodeURIComponent(name)}`, choice),
  resetToolIcon: (name: string) => call<{ icon: Icon | null }>("DELETE", `/icons/tool/${encodeURIComponent(name)}`),
  accountPresets: () => call<AccountSpec[]>("GET", "/accounts/presets"),
  saveAccount: (spec: AccountSpec) => call<AccountStatus>("PUT", `/accounts/${encodeURIComponent(spec.name)}`, spec),
  deleteAccount: (name: string) => call<{ deleted: string }>("DELETE", `/accounts/${encodeURIComponent(name)}`),
  disconnectAccount: (name: string) => call<AccountStatus>("POST", `/accounts/${encodeURIComponent(name)}/disconnect`),
  webhooks: () => call<{ webhooks: WebAddress[] }>("GET", "/webhooks"),
  saveWebhook: (name: string, url: string, secret?: string | null) =>
    call<{ webhooks: WebAddress[] }>("PUT", `/webhooks/${encodeURIComponent(name)}`, { url, secret: secret ?? null }),
  deleteWebhook: (name: string) => call<{ webhooks: WebAddress[] }>("DELETE", `/webhooks/${encodeURIComponent(name)}`),
  testWebhook: (name: string) => call<{ status: number }>("POST", `/webhooks/${encodeURIComponent(name)}/test`),
  saveToolKey: (tool: string, value: string) => call<unknown>("PUT", `/tools/${encodeURIComponent(tool)}/key`, { value }),
  removeToolKey: (tool: string) => call<unknown>("DELETE", `/tools/${encodeURIComponent(tool)}/key`),
  toolChoices: (tool: string, action: string, param: string, values: Record<string, string>) =>
    call<ToolChoices>("POST", `/tools/${encodeURIComponent(tool)}/${encodeURIComponent(action)}/choices`, { param, values }),
  inputChoices: (text: string, input: string, values: Record<string, string> = {}) =>
    call<ToolChoices>("POST", "/blocs/input-choices", { text, input, values }),
  tryTool: (tool: string, action: string, values: Record<string, string>) =>
    call<{ result: unknown }>("POST", `/tools/${encodeURIComponent(tool)}/${encodeURIComponent(action)}`, { values }),
  previewTool: (tool: string, action: string, values: Record<string, string>) =>
    call<ToolPreview>("POST", `/tools/${encodeURIComponent(tool)}/${encodeURIComponent(action)}/preview`, { values }),
  connectors: () => call<ConnectorFile[]>("GET", "/connectors"),
  gallery: () => call<GalleryConnector[]>("GET", "/connectors/gallery"),
  install: (name: string) => call<Connector>("POST", `/connectors/gallery/${encodeURIComponent(name)}`),
  checkConnector: (spec: unknown) =>
    call<{ ok: true; spec: Connector } | { ok: false; error: string }>("POST", "/connectors/check", { spec }),
  saveConnector: (spec: Connector) => call<Connector>("PUT", `/connectors/${encodeURIComponent(spec.name)}`, { spec }),
  turnConnector: (name: string, on: boolean) => call<Connector>("PATCH", `/connectors/${encodeURIComponent(name)}`, { on }),
  deleteConnector: (name: string) => call<unknown>("DELETE", `/connectors/${encodeURIComponent(name)}`),
  trash: () => call<{ items: TrashItem[]; days: number }>("GET", "/trash"),
  restore: (id: string) => call<unknown>("POST", `/trash/${encodeURIComponent(id)}/restore`),
  emptyTrash: () => call<unknown>("POST", "/trash/empty"),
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

/** A file of one value of an ended run, to download (.csv opens in Excel). */
export const runExportUrl = (run: string, name: string, kind: "csv" | "json") =>
  `/blocs/runs/${encodeURIComponent(run)}/export/${encodeURIComponent(name)}.${kind}`;
