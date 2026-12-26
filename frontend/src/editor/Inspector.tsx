import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import ChevronLeftRounded from "@mui/icons-material/ChevronLeftRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import OpenInFullRounded from "@mui/icons-material/OpenInFullRounded";
import { Button, IconButton, Tab, Tabs, Tooltip } from "@mui/material";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import type { AgentFields, BlocInfo, Pair, StartFields, Tool, ToolFields, Models, SavedAgent, Service } from "../api";
import type { StepData, StepNodeType } from "./StepNode";
import { CanChecklist, ModelPicker, canOptions, modelFromLine, modelToLine } from "./agentParts";
import type { ValueShape } from "./code/blocLang";
import ValuePicker, { DragValues, VALUE_TYPE, dropValue } from "./code/ValuePicker";
import ChoiceButton from "./Choices";
import { KIND_HELP, KINDS, inputsIn, parseInput, sameAsInput, writeInput, type InputSpec, type Kind } from "./inputSpec";
import { namesBefore } from "./code/blocLang";
import { IconTile } from "./QuickAdd";
import { STEPS, labelOf } from "./steps";
import { InputColumn, OutputColumn } from "./StepPanel";
import { isRtl, t } from "../i18n";

interface Props {
  node: StepNodeType | null;
  tools: Tool[];
  skills: string[];
  blocs: BlocInfo[];
  agents: SavedAgent[];
  models: Models | null;
  onChange: (patch: Partial<StepData>) => void;
  onDelete: () => void;
  onClose: () => void;
  /** The whole bloc as text, the line of this step in it, and the bloc's name (for its last run). */
  code: string;
  line: number;
  bloc: string | null;
  /** The inputs with a ▾ list (from the bloc's check). */
  picks?: string[];
  /** The services there are (use service shop -> shop.folder), and opening their window. */
  services?: Service[];
  onServices?: () => void;
  /** The big step window (like n8n's): what comes in on the left, what it gave on the right. */
  wide?: boolean;
  onWide?: (wide: boolean) => void;
  /** All the lines this step writes (an agent writes several), and moving to the step before / after. */
  lines?: number[];
  onPrev?: () => void;
  onNext?: () => void;
}

const WHEN = ["", "daily at 09:00", "every 30 minutes", "every hour", "weekdays at 08:00", "mondays at 10:00"];

function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="field-hint">{props.hint}</span>}
    </label>
  );
}

/** ⓘ beside a field: what it is for, when you point at it. */
export function Info({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <Tooltip title={text} placement="top" arrow>
      <span className="info" aria-label={text} tabIndex={0}>
        ⓘ
      </span>
    </Tooltip>
  );
}

/** The bloc's inputs, like an n8n form: a name, a kind, where it starts (the right control) and what it is for. */
function InputsBox(props: { inputs: Pair[]; onChange: (p: Pair[]) => void; code: string; picks: string[] }) {
  const set = (i: number, name: string, spec: InputSpec) =>
    props.onChange(props.inputs.map((p, j) => (j === i ? [name, writeInput(spec)] : p)));
  const move = (i: number, by: number) => {
    const copy = [...props.inputs];
    [copy[i], copy[i + by]] = [copy[i + by], copy[i]];
    props.onChange(copy);
  };
  const folders = props.inputs.filter(([, raw]) => parseInput(raw).kind === "folder").map(([n]) => n);
  return (
    <div className="inputs-box">
      {props.inputs.map(([name, raw], i) => {
        const s = parseInput(raw);
        const change = (patch: Partial<InputSpec>) => set(i, name, { ...s, ...patch });
        return (
          <div className="input-card" key={i}>
            <div className="input-row">
              <input value={name} placeholder="name" onChange={(e) => set(i, e.target.value, s)} aria-label="Input name" />
              <select
                value={s.kind}
                title={KIND_HELP[s.kind]}
                aria-label="Kind"
                onChange={(e) => {
                  const kind = e.target.value as Kind;
                  const start =
                    kind === "yes/no" ? "no" : kind === "number" ? "0" : kind === "text" ? "" : s.start.replace(/^"|"$/g, "");
                  change({ kind, start, words: kind === "one of" && !s.words.length ? ["a", "b"] : s.words });
                }}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <Info text={s.about || KIND_HELP[s.kind]} />
              <button className="icon" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button className="icon" title="Move down" disabled={i === props.inputs.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
              <button className="icon" title="Remove" onClick={() => props.onChange(props.inputs.filter((_, k) => k !== i))}>
                ×
              </button>
            </div>
            {(s.kind === "picture" || s.kind === "file") && (
              <label className="input-rule">
                <span>{s.kind === "picture" ? "A picture" : "A file"} in</span>
                <select
                  value={s.inside ?? ""}
                  onChange={(e) => change({ inside: e.target.value || undefined })}
                  aria-label="In the folder of"
                >
                  <option value="">any of your folders</option>
                  {folders
                    .filter((n) => n !== name)
                    .map((n) => (
                      <option key={n} value={n}>
                        the folder chosen in {n}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {s.kind === "one of" && (
              <input
                dir="auto"
                value={s.words.join(", ")}
                placeholder="the choices: no, list, note"
                aria-label="Choices"
                onChange={(e) => change({ words: e.target.value.split(",").map((w) => w.trim()) })}
              />
            )}
            <div className="input-row">
              {s.kind === "yes/no" ? (
                <select
                  value={s.start === "yes" ? "yes" : "no"}
                  onChange={(e) => change({ start: e.target.value })}
                  aria-label="Starts as"
                >
                  <option value="no">no</option>
                  <option value="yes">yes</option>
                </select>
              ) : s.kind === "one of" ? (
                <select
                  value={s.start || s.words[0] || ""}
                  onChange={(e) => change({ start: e.target.value })}
                  aria-label="Starts as"
                >
                  {s.words.filter(Boolean).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  dir="auto"
                  type={s.kind === "number" ? "number" : "text"}
                  value={s.start}
                  placeholder={s.kind === "text" ? '"starts as"' : "starts as"}
                  aria-label="Starts as"
                  onChange={(e) => change({ start: e.target.value })}
                />
              )}
              {props.picks.includes(name) && s.kind !== "yes/no" && s.kind !== "one of" && (
                <ChoiceButton
                  param={name}
                  values={[]}
                  fetch={() => api.inputChoices(props.code, name)}
                  onPick={(v) => change({ start: s.kind === "text" ? v : v.replace(/^"|"$/g, "") })}
                />
              )}
            </div>
            {i > 0 && (
              <label className="input-rule">
                <span>Show</span>
                <select
                  value={s.shownIf?.input ?? ""}
                  aria-label="Show it"
                  onChange={(e) => {
                    const other = e.target.value;
                    const o = other ? parseInput(props.inputs.find(([n]) => n === other)?.[1] ?? "") : null;
                    change({
                      shownIf: other
                        ? { input: other, not: o?.kind === "one of" || o?.kind === "yes/no", word: o?.words[0] ?? "no" }
                        : undefined,
                    });
                  }}
                >
                  <option value="">always</option>
                  {props.inputs.slice(0, i).map(([n]) => (
                    <option key={n} value={n}>
                      only if {n}…
                    </option>
                  ))}
                </select>
                {s.shownIf && (
                  <>
                    <select
                      value={s.shownIf.not ? "not" : "is"}
                      aria-label="is or is not"
                      onChange={(e) => change({ shownIf: { ...s.shownIf!, not: e.target.value === "not" } })}
                    >
                      <option value="is">is</option>
                      <option value="not">is not</option>
                    </select>
                    <input
                      dir="auto"
                      value={s.shownIf.word}
                      aria-label="this word"
                      onChange={(e) => change({ shownIf: { ...s.shownIf!, word: e.target.value } })}
                    />
                  </>
                )}
              </label>
            )}
            <input
              dir="auto"
              className="input-about"
              value={s.about}
              placeholder="What it is for (its ⓘ)"
              aria-label="What it is for"
              onChange={(e) => change({ about: e.target.value })}
            />
          </div>
        );
      })}
      <button className="small" onClick={() => props.onChange([...props.inputs, ["", '""']])}>
        + add an input
      </button>
    </div>
  );
}

function StartForm(props: {
  f: StartFields;
  onChange: (f: StartFields) => void;
  code: string;
  picks: string[];
  services: Service[];
  onServices?: () => void;
}) {
  const { f, onChange } = props;
  const said = f.services ?? []; // older blocs say "use service shop"; it is no longer needed
  const reads = servicesRead(props.code, props.services);
  const drop = (name: string) => onChange({ ...f, services: said.filter((n) => n !== name) });
  return (
    <>
      <Field label="Name">
        <input dir="auto" value={f.name} placeholder="Top K-dramas" onChange={(e) => onChange({ ...f, name: e.target.value })} />
      </Field>
      <Field label="What it does">
        <textarea dir="auto" rows={2} value={f.about} onChange={(e) => onChange({ ...f, about: e.target.value })} />
      </Field>
      <Field
        label="Runs by itself"
        hint="Like: daily at 09:00, every 30 minutes, weekdays at 08:00. Empty: only when you run it."
      >
        <input list="when-list" value={f.when} onChange={(e) => onChange({ ...f, when: e.target.value })} />
        <datalist id="when-list">
          {WHEN.filter(Boolean).map((w) => (
            <option key={w} value={w} />
          ))}
        </datalist>
      </Field>
      <div className="field">
        <span className="field-label">
          Services it uses
          <Info text="Values set once (a folder, a model) that every bloc can read, as shop.folder: pick them with ⇢ in a step. Change the service and every bloc follows." />
        </span>
        <div className="service-chips">
          {props.services
            .filter((s) => reads.includes(s.name))
            .map((s) => (
              <button
                key={s.name}
                className="service-chip on"
                title={s.fields.map((x) => `${s.name}.${x.key} = ${x.value}`).join("\n")}
                onClick={props.onServices}
              >
                ✓ {s.title || s.name}
              </button>
            ))}
          {said
            .filter((n) => !props.services.some((s) => s.name === n))
            .map((n) => (
              <button
                key={n}
                className="service-chip on missing"
                title="Not on this computer yet: click to remove it"
                onClick={() => drop(n)}
              >
                ⚠ {n}
              </button>
            ))}
          <button className="small" onClick={props.onServices}>
            {props.services.length ? "Services…" : "Make a service…"}
          </button>
        </div>
      </div>
      <Field label="Inputs" hint="Values you give when you run it: give each a kind, and what it is for (shown as ⓘ).">
        <InputsBox inputs={f.inputs} onChange={(inputs) => onChange({ ...f, inputs })} code={props.code} picks={props.picks} />
      </Field>
    </>
  );
}

/** A value from before this step: the bloc's inputs first, then what earlier steps gave. */
interface Source {
  name: string;
  what: string;
}
/** The services this bloc's text reads, as shop.folder (a tool, like use tool pictures.describe, isn't one). */
function servicesRead(code: string, services: Service[]): string[] {
  const text = (code ?? "")
    .split("\n")
    .map((l) => l.replace(/#.*$/, "").replace(/\buse\s+tool\s+\w+\.\w+/gi, ""))
    .join("\n");
  return services.map((s) => s.name).filter((n) => new RegExp(`(?<![\\w.])${n}\\.\\w`).test(text));
}

function sourcesBefore(code: string, line: number, services: Service[] = []): Source[] {
  const inputs = inputsIn(code);
  const names = namesBefore(code, line || Number.MAX_SAFE_INTEGER).filter((n) => n.line > 0);
  // every service is known to every bloc; a name of the bloc's own wins
  const own = new Set([...inputs.keys(), ...names.map((n) => n.name)]);
  const fromServices: Source[] = services
    .filter((s) => !own.has(s.name))
    .flatMap((s) =>
      s.fields.map((f) => ({
        name: `${s.name}.${f.key}`,
        what: `service ${s.name} · ${f.value || "empty"}${f.about ? ` · ${f.about}` : ""}`,
      })),
    );
  const out: Source[] = names.map((n) => {
    const s = inputs.get(n.name);
    return { name: n.name, what: s ? `input · ${s.kind}${s.about ? ` · ${s.about}` : ""}` : `from line ${n.line}` };
  });
  out.sort((a, b) => Number(!inputs.has(a.name)) - Number(!inputs.has(b.name)));
  return [...out, ...fromServices];
}

/** n8n-like fields: each on its own row, its name and ⓘ above, fixed text or ⇢ a value from before. */
function ParamRows(props: {
  pairs: Pair[];
  onChange: (p: Pair[]) => void;
  descriptions?: Record<string, string>;
  code: string;
  line: number;
  services?: Service[];
  pick?: (key: string, pairs: Pair[], set: (v: string) => void) => ReactNode;
}) {
  const [menu, setMenu] = useState<number | null>(null);
  const sources = sourcesBefore(props.code, props.line, props.services);
  const inputs = inputsIn(props.code);
  const known = new Map(sources.map((s) => [s.name, s]));
  const set = (i: number, v: string) => props.onChange(props.pairs.map((p, j) => (j === i ? [p[0], v] : p)));
  return (
    <div className="params">
      {props.pairs.map(([key, value], i) => {
        const bare = value.trim();
        const head = bare.split(".")[0];
        const linked = /^[A-Za-z_][\w.]*$/.test(bare) ? (known.get(bare) ?? known.get(head) ?? null) : null;
        const same = linked ? null : sameAsInput(value, inputs);
        return (
          <div className="param" key={i}>
            <div className="param-head">
              <span className="param-name mono">{key}</span>
              <Info text={props.descriptions?.[key]} />
              {sources.length > 0 && (
                <button
                  className={`link-btn${menu === i ? " on" : ""}`}
                  title="Use a value from before: an input of the bloc, or what an earlier step gave"
                  onClick={() => setMenu(menu === i ? null : i)}
                >
                  ⇢ use a value
                </button>
              )}
            </div>
            {linked ? (
              <div className="linked">
                <span className="linked-chip mono" title={linked.what}>
                  ⇢ {bare}
                </span>
                <span className="linked-what">{linked.what}</span>
                <button className="icon" title="Write a fixed value instead" onClick={() => set(i, "")}>
                  ×
                </button>
              </div>
            ) : (
              <div className="param-value">
                <input
                  dir="auto"
                  data-value="1"
                  value={value}
                  placeholder={props.descriptions?.[key] ?? "value"}
                  onChange={(e) => set(i, e.target.value)}
                />
                {props.pick?.(key, props.pairs, (v) => set(i, v))}
              </div>
            )}
            {same && (
              <button className="same-hint" onClick={() => set(i, same)}>
                This is the same as the input <b className="mono">{same}</b>: use the input, so you change it in one place
              </button>
            )}
            {menu === i && (
              <div className="source-menu" role="menu">
                {sources.map((s) => (
                  <button
                    key={s.name}
                    role="menuitem"
                    onClick={() => {
                      set(i, s.name);
                      setMenu(null);
                    }}
                  >
                    <span className="mono">{s.name}</span>
                    <small>{s.what}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ToolForm({
  f,
  tools,
  onChange,
  code,
  line,
  services,
}: {
  f: ToolFields;
  tools: Tool[];
  onChange: (f: ToolFields) => void;
  code: string;
  line: number;
  services?: Service[];
}) {
  const tool = tools.find((t) => t.name === f.tool);
  const action = tool?.actions.find((a) => a.name === f.action);
  const pickAction = (toolName: string, actionName: string) => {
    const a = tools.find((t) => t.name === toolName)?.actions.find((x) => x.name === actionName);
    const old = new Map(f.values);
    const values: Pair[] = a ? Object.keys(a.params).map((k) => [k, old.get(k) ?? ""] as Pair) : f.values;
    onChange({ ...f, tool: toolName, action: actionName, values });
  };
  return (
    <>
      <Field label="Tool">
        <select
          value={`${f.tool}.${f.action}`}
          onChange={(e) => {
            const [t, a] = e.target.value.split(".");
            pickAction(t, a);
          }}
        >
          {!action && <option value={`${f.tool}.${f.action}`}>{`${f.tool}.${f.action} (not found)`}</option>}
          {tools.map((t) => (
            <optgroup key={t.name} label={t.title}>
              {t.actions.map((a) => (
                <option key={a.name} value={`${t.name}.${a.name}`}>
                  {`${t.name}.${a.name}`}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {action && <p className="about">{action.about}</p>}
      {tool && !tool.ready && <p className="warn">Not ready: {tool.why}</p>}
      {action?.risky && <p className="warn">This action asks you before it runs.</p>}
      <Field label="Values" hint='Fixed text goes in "quotes". ⇢ uses an input or what an earlier step gave, so you set it once.'>
        <ParamRows
          services={services}
          pairs={f.values}
          onChange={(values) => onChange({ ...f, values })}
          code={code}
          line={line}
          descriptions={action?.params}
          pick={(key, pairs, setValue) =>
            action?.choices?.includes(key) ? (
              <ChoiceButton tool={f.tool} action={f.action} param={key} values={pairs} onPick={setValue} />
            ) : null
          }
        />
      </Field>
      <Field label="Name the result" hint="Later steps use it by this name.">
        <input value={f.into} placeholder="result" onChange={(e) => onChange({ ...f, into: e.target.value })} />
      </Field>
    </>
  );
}

function AgentForm(props: {
  f: AgentFields;
  tools: Tool[];
  skills: string[];
  blocs: BlocInfo[];
  agents: SavedAgent[];
  models: Models | null;
  onChange: (f: AgentFields) => void;
}) {
  const { f, onChange } = props;
  return (
    <>
      <Field label="Name">
        <input dir="auto" value={f.name} placeholder="researcher" onChange={(e) => onChange({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Goal" hint="What it works toward. It may use {values} from earlier steps.">
        <textarea
          dir="auto"
          rows={3}
          data-value="1"
          data-text="1"
          value={f.goal}
          onChange={(e) => onChange({ ...f, goal: e.target.value })}
        />
      </Field>
      <div className="field">
        <span className="field-label">Model</span>
        <ModelPicker
          value={modelFromLine(f.model)}
          models={props.models}
          onChange={(m) => onChange({ ...f, model: modelToLine(m) })}
        />
      </div>
      <div className="field">
        <span className="field-label">It can use</span>
        <CanChecklist
          options={canOptions(props.tools, props.skills, props.blocs, props.agents)}
          value={f.can}
          onChange={(can) => onChange({ ...f, can })}
        />
        <span className="field-hint">
          Tick “ask agent …” and this agent hands work to a saved agent, on that agent's own model.
        </span>
      </div>
      <Field label="Most steps" hint="1 to 10">
        <input
          type="number"
          min={1}
          max={10}
          value={f.max}
          placeholder="6"
          onChange={(e) => onChange({ ...f, max: e.target.value })}
        />
      </Field>
      <Field label="Name the answer">
        <input value={f.into} placeholder="result" onChange={(e) => onChange({ ...f, into: e.target.value })} />
      </Field>
    </>
  );
}

const ASK_AGENT = /^ask\s+agent\s+([\w-]+)\s+(.+?)(?:\s*->\s*(\w+))?$/i;

/** ask agent <name> "task" -> answer, as a form (the line is still editable below). */
function AskAgentForm(props: { text: string; agents: SavedAgent[]; onChange: (text: string) => void }) {
  const m = ASK_AGENT.exec(props.text.trim());
  if (!m) return null;
  const [, agent, task, into] = m;
  const write = (a: string, t: string, i: string) => props.onChange(`ask agent ${a} ${t}${i ? ` -> ${i}` : ""}`);
  const known = props.agents.find((a) => a.name === agent);
  return (
    <>
      <Field label="Agent">
        <select value={agent} onChange={(e) => write(e.target.value, task, into ?? "")}>
          {!known && <option value={agent}>{`${agent} (not saved yet)`}</option>}
          {props.agents.map((a) => (
            <option key={a.name} value={a.name}>
              {a.title || a.name}
            </option>
          ))}
        </select>
      </Field>
      {known?.about && <p className="about">{known.about}</p>}
      <Field label="The task" hint='In "quotes"; {values} from earlier steps go inside, like "Reviews of {title}".'>
        <textarea
          dir="auto"
          rows={2}
          className="mono"
          data-value="1"
          value={task}
          onChange={(e) => write(agent, e.target.value, into ?? "")}
        />
      </Field>
      <Field label="Name the answer">
        <input value={into ?? ""} placeholder="answer" onChange={(e) => write(agent, task, e.target.value.trim())} />
      </Field>
    </>
  );
}

/** What each name held in the bloc's last run, for the value picker. */
function useLastValues(bloc: string | null) {
  const [values, setValues] = useState<Record<string, ValueShape>>({});
  useEffect(() => {
    setValues({});
    if (!bloc) return;
    api
      .blocValues(bloc)
      .then((r) => setValues(r.values))
      .catch(() => setValues({}));
  }, [bloc]);
  return values;
}

export default function Inspector(props: Props) {
  const { node, tools, skills, blocs, agents, models, onChange, onDelete, onClose } = props;
  const values = useLastValues(props.bloc);
  const target = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [tab, setTab] = useState<"parameters" | "settings">("parameters");
  if (!node) return null;
  const d = node.data;
  const firstComment = d.note.findIndex((c) => c.trim());
  const blanks = firstComment === -1 ? d.note.length : firstComment; // the blank lines above the step
  const step = STEPS.find((s) => s.kind === d.kind);
  const lines = props.lines?.length ? props.lines : props.line ? [props.line] : [];
  const codeLines = (props.code ?? "").split("\n");

  // where a value dragged from the Input column (or picked with {x}) goes
  const drops = {
    onFocus: (e: React.FocusEvent) => {
      const el = e.target as HTMLInputElement | HTMLTextAreaElement;
      if (el.dataset?.value) target.current = el;
    },
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes(VALUE_TYPE) && (e.target as HTMLElement).dataset?.value) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    },
    onDrop: (e: React.DragEvent) => {
      if (dropValue(e)) target.current = e.target as HTMLInputElement | HTMLTextAreaElement;
    },
  };

  const parameters = (
    <>
      {d.kind === "start" && (
        <StartForm
          f={d.fields as StartFields}
          onChange={(fields) => onChange({ fields })}
          code={props.code ?? ""}
          picks={props.picks ?? []}
          services={props.services ?? []}
          onServices={props.onServices}
        />
      )}
      {d.kind === "use tool" && d.fields && (
        <ToolForm
          f={d.fields as ToolFields}
          tools={tools}
          onChange={(fields) => onChange({ fields })}
          code={props.code ?? ""}
          line={props.line}
          services={props.services}
        />
      )}
      {d.kind === "agent" && (
        <AgentForm
          f={d.fields as AgentFields}
          tools={tools}
          skills={skills}
          blocs={blocs}
          agents={agents}
          models={models}
          onChange={(fields) => onChange({ fields })}
        />
      )}
      {d.kind === "ask agent" && <AskAgentForm text={d.text ?? ""} agents={agents} onChange={(text) => onChange({ text })} />}
      {d.kind !== "start" && d.kind !== "agent" && !(d.kind === "use tool" && d.fields) && (
        <Field label="The line" hint="As you would write it in the bloc. The panel below shows the whole bloc.">
          <textarea
            dir="auto"
            rows={props.wide ? 4 : 3}
            className="mono"
            data-value="1"
            value={d.text ?? ""}
            onChange={(e) => onChange({ text: e.target.value })}
          />
        </Field>
      )}
      {d.kind === "use tool" && d.fields && (
        <button className="small" onClick={() => onChange({ fields: undefined })}>
          Edit as text
        </button>
      )}
    </>
  );

  const note = (
    <Field label="Note" hint="A comment for people; Walaa doesn't run it.">
      <textarea
        dir="auto"
        rows={2}
        value={d.note.slice(blanks).join("\n")}
        // the blank lines above the step stay as they are
        onChange={(e) => onChange({ note: [...d.note.slice(0, blanks), ...(e.target.value ? e.target.value.split("\n") : [])] })}
      />
    </Field>
  );

  const remove = d.kind !== "start" && (
    <Button color="error" size="small" startIcon={<DeleteOutlineOutlined />} onClick={onDelete} sx={{ mt: 1 }}>
      Delete this step
    </Button>
  );

  if (props.wide)
    return (
      <div className="step-window-back" onMouseDown={(e) => e.target === e.currentTarget && props.onWide?.(false)}>
        <section className="step-window" role="dialog" aria-label={labelOf(d.kind)}>
          <header className="step-window-head">
            <Button size="small" startIcon={<ArrowBackRounded />} onClick={() => props.onWide?.(false)}>
              {t("Back to canvas")}
            </Button>
            <IconTile kind={d.kind} size={34} />
            <div className="step-window-title">
              <h2>{labelOf(d.kind)}</h2>
              <p className="about">
                {lines.length > 1
                  ? t("Lines {first}–{last}", { first: lines[0], last: lines[lines.length - 1] })
                  : lines.length
                    ? t("Line {line}", { line: lines[0] })
                    : t("Not written yet")}
                {step ? ` · ${step.hint}` : ""}
              </p>
            </div>
            <Tooltip title={t("The step before")}>
              <span>
                <IconButton size="small" onClick={props.onPrev} disabled={!props.onPrev}>
                  {isRtl() ? <ChevronRightRounded /> : <ChevronLeftRounded />}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={t("The step after")}>
              <span>
                <IconButton size="small" onClick={props.onNext} disabled={!props.onNext}>
                  {isRtl() ? <ChevronLeftRounded /> : <ChevronRightRounded />}
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={t("Close (Esc)")}>
              <IconButton size="small" onClick={() => props.onWide?.(false)}>
                <CloseRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          </header>
          <div className="step-window-body">
            <InputColumn code={props.code} line={props.line} values={values} services={props.services ?? []} />
            <section className="panel-col middle" {...drops}>
              <Tabs value={tab} onChange={(_, v) => setTab(v)} className="step-tabs">
                <Tab value="parameters" label={t("Parameters")} />
                <Tab value="settings" label={t("Settings")} />
              </Tabs>
              {d.error && <p className="error">{d.error}</p>}
              {tab === "parameters" ? (
                <div className="tab-body">
                  {d.kind !== "start" && (
                    <div className="value-picker">
                      <ValuePicker code={props.code} line={props.line} values={values} target={target} />
                    </div>
                  )}
                  {parameters}
                </div>
              ) : (
                <div className="tab-body">
                  {note}
                  <Field label={t("In the bloc")} hint={t("The lines this step writes, as the Text tab shows them.")}>
                    <pre className="step-lines" dir="ltr">
                      {lines.map((n) => (
                        <div key={n}>
                          <span className="ln">{n}</span>
                          {codeLines[n - 1] ?? ""}
                        </div>
                      ))}
                    </pre>
                  </Field>
                  {remove}
                </div>
              )}
            </section>
            <OutputColumn code={props.code} lines={lines} values={values} kind={d.kind} />
          </div>
        </section>
      </div>
    );

  return (
    <aside className="inspector">
      <header className="inspector-head">
        <IconTile kind={d.kind} size={36} />
        <div>
          <h2>{labelOf(d.kind)}</h2>
          {step && <p className="about">{step.hint}</p>}
          {d.kind === "start" && <p className="about">Where the bloc starts: its name, when it runs, what you give it.</p>}
        </div>
        <div style={{ marginLeft: "auto", display: "flex", alignSelf: "flex-start" }}>
          {props.onWide && (
            <Tooltip title={t("Open the step window: what comes in, its settings, what it gave (double-click a step)")}>
              <IconButton size="small" onClick={() => props.onWide?.(true)}>
                <OpenInFullRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Close (Esc)">
            <IconButton size="small" onClick={onClose}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        </div>
      </header>
      <div className="inspector-body" {...drops}>
        {d.error && <p className="error">{d.error}</p>}
        {d.kind !== "start" && (
          <div className="value-picker">
            <ValuePicker code={props.code} line={props.line} values={values} target={target} />
          </div>
        )}
        {d.kind !== "start" && <DragValues code={props.code} line={props.line} values={values} />}
        {parameters}
        {note}
        {remove}
      </div>
    </aside>
  );
}
