// Everything you can add to a bloc: the steps, your saved agents and the tools' actions.
// The list on the left and the "+" menu on the canvas both show these.

import type { Icon, SavedAgent, Tool } from "../api";
import type { StepData } from "./StepNode";
import { GROUPS, STEPS } from "./steps";

/** What a new node starts as. */
export interface Template {
  kind: string;
  text?: string;
  fields?: StepData["fields"];
}

export interface Item {
  key: string;
  label: string;
  hint: string;
  group: string; // the heading it shows under
  kind: string; // for its icon and color
  template: Template;
  off?: string; // why it isn't ready (still usable: the bloc says so when it runs)
  tool?: string; // a tool's action: the tool, for its logo
  icon?: Icon | null;
}

export function itemsOf(tools: Tool[], agents: SavedAgent[]): Item[] {
  const out: Item[] = STEPS.map((s) => ({
    key: s.kind,
    label: s.label,
    hint: s.hint,
    group: GROUPS[s.group],
    kind: s.kind,
    template:
      s.kind === "agent"
        ? { kind: "agent", fields: { name: "helper", goal: "", can: ["find", "read page"], max: "", into: "answer" } }
        : { kind: s.kind, text: s.template },
  }));
  for (const a of agents)
    out.push({
      key: `agent:${a.name}`,
      label: a.title || a.name,
      hint: [a.about, a.model ? `Model: ${a.model[0]} ${a.model[1]}` : ""].filter(Boolean).join(" · ") || "A saved agent",
      group: "Saved agents",
      kind: "ask agent",
      template: { kind: "ask agent", text: `ask agent ${a.name} "…" -> answer` },
    });
  for (const tool of tools)
    for (const a of tool.actions)
      out.push({
        key: `tool:${tool.name}.${a.name}`,
        label: `${tool.name}.${a.name}`,
        hint: a.about,
        group: "Tools",
        kind: "use tool",
        tool: tool.name,
        icon: tool.icon,
        template: {
          kind: "use tool",
          fields: { tool: tool.name, action: a.name, values: Object.keys(a.params).map((k) => [k, ""]), into: "" },
        },
        off: tool.ready ? undefined : tool.why,
      });
  return out;
}

/** The items whose name or description has every word of the search. */
export function search(items: Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const hay = `${i.label} ${i.hint} ${i.group} ${i.kind}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Items under their headings, in the order the headings first appear. */
export function grouped(items: Item[]): [string, Item[]][] {
  const out = new Map<string, Item[]>();
  for (const i of items) out.set(i.group, [...(out.get(i.group) ?? []), i]);
  return [...out];
}
