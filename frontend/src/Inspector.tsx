import type { ReactNode } from "react";
import type { AgentFields, BlocInfo, Pair, StartFields, Tool, ToolFields } from "./api";
import type { StepData, StepNodeType } from "./StepNode";
import { STEPS, labelOf } from "./steps";

interface Props {
  node: StepNodeType | null;
  tools: Tool[];
  skills: string[];
  blocs: BlocInfo[];
  onChange: (patch: Partial<StepData>) => void;
  onDelete: () => void;
}

const WHEN = ["", "daily at 09:00", "every 30 minutes", "every hour", "weekdays at 08:00", "mondays at 10:00"];
const AGENT_BASICS = ["find", "read page", "tell me", "ask me"];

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
            value={p[1]}
            placeholder={props.descriptions?.[p[0]] ?? props.valueHint}
            title={props.descriptions?.[p[0]]}
            onChange={(e) => set(i, 1, e.target.value)}
          />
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

function StartForm({ f, onChange }: { f: StartFields; onChange: (f: StartFields) => void }) {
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
        <Pairs pairs={f.inputs} onChange={(inputs) => onChange({ ...f, inputs })} keyHint="name" valueHint='"default"' />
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
  onChange: (f: AgentFields) => void;
}) {
  const { f, onChange } = props;
  const options = [
    ...AGENT_BASICS,
    ...props.tools.flatMap((t) => t.actions.filter((a) => !a.risky).map((a) => `use tool ${t.name}.${a.name}`)),
    ...props.skills.map((s) => `run skill ${s}`),
    ...props.blocs.map((b) => `use bloc ${b.name}`),
  ];
  const all = [...new Set([...options, ...f.can])];
  const toggle = (t: string) => onChange({ ...f, can: f.can.includes(t) ? f.can.filter((x) => x !== t) : [...f.can, t] });
  return (
    <>
      <Field label="Name">
        <input dir="auto" value={f.name} placeholder="researcher" onChange={(e) => onChange({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Goal" hint="What it works toward. It may use {values} from earlier steps.">
        <textarea dir="auto" rows={3} value={f.goal} onChange={(e) => onChange({ ...f, goal: e.target.value })} />
      </Field>
      <Field label="It can use" hint="Give it another bloc that has its own agent, and agents work together.">
        <div className="checks">
          {all.map((t) => (
            <label key={t} className="check">
              <input type="checkbox" checked={f.can.includes(t)} onChange={() => toggle(t)} />
              <span>{t}</span>
            </label>
          ))}
        </div>
      </Field>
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

export default function Inspector({ node, tools, skills, blocs, onChange, onDelete }: Props) {
  if (!node) {
    return (
      <aside className="inspector empty">
        <p>Click a step to change it.</p>
        <p>Drag steps and tools from the left. Join the dots: the bottom dot is the next step, “do” the steps inside.</p>
      </aside>
    );
  }
  const d = node.data;
  const step = STEPS.find((s) => s.kind === d.kind);
  return (
    <aside className="inspector">
      <h2>{labelOf(d.kind)}</h2>
      {step && <p className="about">{step.hint}</p>}
      {d.error && <p className="error">{d.error}</p>}
      {d.kind === "start" && <StartForm f={d.fields as StartFields} onChange={(fields) => onChange({ fields })} />}
      {d.kind === "use tool" && d.fields && (
        <ToolForm f={d.fields as ToolFields} tools={tools} onChange={(fields) => onChange({ fields })} />
      )}
      {d.kind === "agent" && (
        <AgentForm
          f={d.fields as AgentFields}
          tools={tools}
          skills={skills}
          blocs={blocs}
          onChange={(fields) => onChange({ fields })}
        />
      )}
      {d.kind !== "start" && d.kind !== "agent" && !(d.kind === "use tool" && d.fields) && (
        <Field label="The line" hint="As you would write it in the bloc. The panel below shows the whole bloc.">
          <textarea
            dir="auto"
            rows={3}
            className="mono"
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
        <button className="danger" onClick={onDelete}>
          Delete this step
        </button>
      )}
    </aside>
  );
}
