// Pieces the agent forms share: choosing the model, and what the agent may use.

import { useState } from "react";
import type { BlocInfo, Models, SavedAgent, Tool } from "../api";

/** The word an agent file uses for each AI. */
const WORD: Record<string, string> = { claude: "claude", openai: "chatgpt", gemini: "gemini", local: "local" };
const ID: Record<string, string> = { claude: "claude", chatgpt: "openai", openai: "openai", gemini: "gemini", local: "local" };

/** "local qwen2.5:7b" <-> ["local", "qwen2.5:7b"] (empty: the AI in Settings). */
export function modelFromLine(line: string | undefined): [string, string] | null {
  const [word, name] = (line ?? "").trim().split(/\s+/);
  return word && ID[word.toLowerCase()] ? [ID[word.toLowerCase()], name ?? ""] : null;
}
export function modelToLine(m: [string, string] | null): string {
  return m ? `${WORD[m[0]] ?? m[0]}${m[1] ? ` ${m[1]}` : ""}` : "";
}

export function ModelPicker(props: {
  value: [string, string] | null;
  models: Models | null;
  onChange: (m: [string, string] | null) => void;
}) {
  const { value, models, onChange } = props;
  const provider = value?.[0] ?? "";
  const info = models?.providers.find((p) => p.id === provider);
  const settingsLabel = models?.providers.find((p) => p.id === models.default)?.label;
  return (
    <div className="model-picker">
      <select value={provider} onChange={(e) => onChange(e.target.value ? [e.target.value, ""] : null)}>
        <option value="">{`As in Settings${settingsLabel ? ` (${settingsLabel})` : ""}`}</option>
        {(models?.providers ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
            {p.ready || p.id === "local" ? "" : " (not connected)"}
          </option>
        ))}
      </select>
      {value && (
        <>
          <input
            list={`models-${provider}`}
            value={value[1]}
            placeholder={info?.model || (provider === "local" ? "qwen2.5:7b" : "its model in Settings")}
            onChange={(e) => onChange([provider, e.target.value.trim()])}
          />
          <datalist id={`models-${provider}`}>
            {(provider === "local" ? (models?.local ?? []) : info?.model ? [info.model] : []).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </>
      )}
      {value && info && !info.ready && provider !== "local" && (
        <span className="warn">Connect {info.label} in Settings → AI first.</span>
      )}
    </div>
  );
}

/** Everything an agent can be allowed to use. */
export function canOptions(tools: Tool[], skills: string[], blocs: BlocInfo[], agents: SavedAgent[], self?: string): string[] {
  return [
    "find",
    "read page",
    "tell me",
    "ask me",
    ...tools.flatMap((t) => t.actions.filter((a) => !a.risky).map((a) => `use tool ${t.name}.${a.name}`)),
    ...skills.map((s) => `run skill ${s}`),
    ...blocs.map((b) => `use bloc ${b.name}`),
    ...agents.filter((a) => a.name !== self).map((a) => `ask agent ${a.name}`),
  ];
}

const GROUPS: [string, (t: string) => boolean][] = [
  ["Tools", (t) => t.startsWith("use tool ")],
  ["Skills", (t) => t.startsWith("run skill ")],
  ["Blocs", (t) => t.startsWith("use bloc ")],
  ["Agents", (t) => t.startsWith("ask agent ")],
];

/** What an agent may use, in groups; a filter box once the list is long. */
export function CanChecklist(props: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const [filter, setFilter] = useState("");
  const all = [...new Set([...props.options, ...props.value])];
  const toggle = (t: string) =>
    props.onChange(props.value.includes(t) ? props.value.filter((x) => x !== t) : [...props.value, t]);
  const shown = all.filter((t) => t.toLowerCase().includes(filter.trim().toLowerCase()));
  const groups: [string, string[]][] = [
    ["Basics", shown.filter((t) => !GROUPS.some(([, is]) => is(t)))],
    ...GROUPS.map(([label, is]): [string, string[]] => [label, shown.filter(is)]),
  ];
  const short = (t: string) => t.replace(/^(use tool|run skill|use bloc|ask agent) /, "");
  return (
    <div className="can-list">
      <div className="can-top">
        {all.length > 12 && (
          <input
            className="can-filter"
            value={filter}
            placeholder="Filter…"
            aria-label="Filter what it can use"
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <span className="can-count">{props.value.length} chosen</span>
      </div>
      <div className="checks">
        {groups
          .filter(([, items]) => items.length)
          .map(([label, items]) => (
            <div key={label} className="check-group">
              <div className="check-head">{label}</div>
              <div className="check-grid">
                {items.map((t) => (
                  <label key={t} className={`check${t.startsWith("ask agent ") ? " agent-check" : ""}`} title={t}>
                    <input type="checkbox" checked={props.value.includes(t)} onChange={() => toggle(t)} />
                    <span>{short(t)}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        {!shown.length && <p className="about">Nothing matches “{filter}”.</p>}
      </div>
    </div>
  );
}
