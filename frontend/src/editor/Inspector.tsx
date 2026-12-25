import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import { Button, IconButton, Tooltip } from "@mui/material";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import type { AgentFields, BlocInfo, Pair, StartFields, Tool, ToolFields, Models, SavedAgent } from "../api";
import type { StepData, StepNodeType } from "./StepNode";
import { CanChecklist, ModelPicker, canOptions, modelFromLine, modelToLine } from "./agentParts";
import type { ValueShape } from "./code/blocLang";
import ValuePicker, { DragValues, VALUE_TYPE, dropValue } from "./code/ValuePicker";
import ChoiceButton from "./Choices";
import { IconTile } from "./QuickAdd";
import { STEPS, labelOf } from "./steps";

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

function Pairs(props: {
  pairs: Pair[];
  onChange: (p: Pair[]) => void;
  keyHint: string;
  valueHint: string;
  fixed?: boolean;
  descriptions?: Record<string, string>;
  /** ▾ beside a value that has a list to pick from (app, button, folder…). */
  pick?: (key: string, pairs: Pair[], set: (v: string) => void) => ReactNode;
}) {
  const set = (i: number, j: 0 | 1, v: string) => {
    const copy = props.pairs.map((p) => [...p] as Pair);
    copy[i][j] = v;
    props.onChange(copy);
  };
  return (
    <div className="pairs">
      {props.pairs.map((p, i) => (
        <div className="pair" key={i}>
          <input value={p[0]} placeholder={props.keyHint} readOnly={props.fixed} onChange={(e) => set(i, 0, e.target.value)} />
          <span>=</span>
          <input
            dir="auto"
            data-value="1"
            value={p[1]}
            placeholder={props.descriptions?.[p[0]] ?? props.valueHint}
            title={props.descriptions?.[p[0]]}
            onChange={(e) => set(i, 1, e.target.value)}
          />
          {props.pick?.(p[0], props.pairs, (v) => set(i, 1, v))}
          {!props.fixed && (
            <button className="icon" title="Remove" onClick={() => props.onChange(props.pairs.filter((_, k) => k !== i))}>
              ×
            </button>
          )}
        </div>
      ))}
      {!props.fixed && (
        <button className="small" onClick={() => props.onChange([...props.pairs, ["", ""]])}>
          + add
        </button>
      )}
    </div>
  );
}

/** "\"no\" one of \"no\", \"list\"" -> ["\"no\"", " one of \"no\", \"list\""]: an input's default and its choices. */
export function splitChoices(raw: string): [string, string] {
  const m = /^(.*?)(\s*\bone\s+of\s.*)$/is.exec(raw ?? "");
  return m ? [m[1].trim(), m[2]] : [(raw ?? "").trim(), ""];
}

function StartForm(props: { f: StartFields; onChange: (f: StartFields) => void; code: string; picks: string[] }) {
  const { f, onChange } = props;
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
      <Field label="Inputs" hint='Values you give when you run it. Text goes in "quotes".'>
        <Pairs
          pairs={f.inputs}
          onChange={(inputs) => onChange({ ...f, inputs })}
          keyHint="name"
          valueHint='"default"'
          pick={(key, pairs, setValue) =>
            props.picks.includes(key) ? (
              <ChoiceButton
                param={key}
                values={[]}
                fetch={() => api.inputChoices(props.code, key)}
                onPick={(v) => setValue(v + splitChoices(pairs.find(([k]) => k === key)?.[1] ?? "")[1])}
              />
            ) : null
          }
        />
      </Field>
    </>
  );
}

function ToolForm({ f, tools, onChange }: { f: ToolFields; tools: Tool[]; onChange: (f: ToolFields) => void }) {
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
      <Field label="Values" hint='Text in "quotes"; a bare name is a value from an earlier step (like topic, or v.title).'>
        <Pairs
          pairs={f.values}
          onChange={(values) => onChange({ ...f, values })}
          keyHint="name"
          valueHint="value"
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
  if (!node) return null;
  const d = node.data;
  const step = STEPS.find((s) => s.kind === d.kind);
  return (
    <aside className="inspector">
      <header className="inspector-head">
        <IconTile kind={d.kind} size={36} />
        <div>
          <h2>{labelOf(d.kind)}</h2>
          {step && <p className="about">{step.hint}</p>}
          {d.kind === "start" && <p className="about">Where the bloc starts: its name, when it runs, what you give it.</p>}
        </div>
        <Tooltip title="Close (Esc)">
          <IconButton size="small" onClick={onClose} sx={{ ml: "auto", alignSelf: "flex-start" }}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Tooltip>
      </header>
      <div
        className="inspector-body"
        onFocus={(e) => {
          const el = e.target as HTMLInputElement | HTMLTextAreaElement;
          if (el.dataset?.value) target.current = el;
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(VALUE_TYPE) && (e.target as HTMLElement).dataset?.value) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          if (dropValue(e)) target.current = e.target as HTMLInputElement | HTMLTextAreaElement;
        }}
      >
        {d.error && <p className="error">{d.error}</p>}
        {d.kind !== "start" && (
          <div className="value-picker">
            <ValuePicker code={props.code} line={props.line} values={values} target={target} />
          </div>
        )}
        {d.kind !== "start" && <DragValues code={props.code} line={props.line} values={values} />}
        {d.kind === "start" && (
          <StartForm
            f={d.fields as StartFields}
            onChange={(fields) => onChange({ fields })}
            code={props.code ?? ""}
            picks={props.picks ?? []}
          />
        )}
        {d.kind === "use tool" && d.fields && (
          <ToolForm f={d.fields as ToolFields} tools={tools} onChange={(fields) => onChange({ fields })} />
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
              rows={3}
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
        <Field label="Note" hint="A comment for people; Walaa doesn't run it.">
          <textarea
            dir="auto"
            rows={2}
            value={d.note.join("\n")}
            onChange={(e) => onChange({ note: e.target.value ? e.target.value.split("\n") : [] })}
          />
        </Field>
        {d.kind !== "start" && (
          <Button color="error" size="small" startIcon={<DeleteOutlineOutlined />} onClick={onDelete} sx={{ mt: 1 }}>
            Delete this step
          </Button>
        )}
      </div>
    </aside>
  );
}
