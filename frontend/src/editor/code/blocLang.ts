// The Bloc language (docs/BLOC.md) for the code editor: which names each line may use, what can follow a name, and the
// statements, tools and functions to complete. Pure logic (no CodeMirror here), so it is tested alone.

/** A name a bloc defines, with the line it is set on and how. */
export interface BlocName {
  name: string;
  line: number;
  /** input, set, a step's result (find, ask ai, use tool…), loop, list, function value */
  kind: string;
  /** For "-> name" after "use tool x.y": the tool action, so its result's parts can be guessed. */
  tool?: string;
  /** For "for each x in list": the list it walks. */
  of?: string;
}

/** What a value looked like at the end of the last run (GET /blocs/{name}/values). */
export interface ValueShape {
  kind: string;
  fields: string[];
  item?: string[];
  count?: number;
  preview: string;
}

export const BUILT_IN_NAMES: BlocName[] = [
  { name: "error", line: 0, kind: "why it failed (inside “if it fails:”)" },
  { name: "result", line: 0, kind: "the bloc's result (return)" },
  { name: "it", line: 0, kind: "the last step's result (any -> name)" },
];

/** The first word(s) of a line, as the statement that sets "-> name". */
function stepOf(line: string): string {
  const t = line.trim();
  const m = t.match(
    /^(ask ai|ask me|ask agent|use tool|use bloc|run skill|read page|make bloc|make page|make extension|make file|call|recall|review|find|agent)\b/,
  );
  return m ? m[1] : "step";
}

/** Every name the bloc defines, in order. Lines are counted from 1. Works on unfinished text too. */
export function namesIn(text: string): BlocName[] {
  const out: BlocName[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = i + 1;
    const t = raw.replace(/#.*$/, "").trim(); // a # comment (never inside quotes in practice)
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^input\s+([A-Za-z_]\w*)\s*(?:[:=]|\s(?:one\s+of|about)\b|$)/)))
      out.push({ name: m[1], line, kind: "input" });
    else if ((m = t.match(/^set\s+([A-Za-z_]\w*)\s*=/))) out.push({ name: m[1], line, kind: "set" });
    else if ((m = t.match(/^import\s+(?:"([^"]+)"|([\w-]+))(?:\s+as\s+([A-Za-z_]\w*))?\s*$/)))
      out.push({ name: m[3] ?? (m[2] ?? m[1]).toLowerCase().replace(/[^a-z0-9]+/g, "_"), line, kind: "library (import)" });
    else if ((m = t.match(/^for each\s+([A-Za-z_]\w*)\s+in\s+([A-Za-z_][\w.]*)?/)))
      out.push({ name: m[1], line, kind: "loop", of: m[2] });
    else if ((m = t.match(/^add\s+.+\s+to\s+([A-Za-z_]\w*)\s*$/))) out.push({ name: m[1], line, kind: "list" });
    else if ((m = t.match(/^define\s+[A-Za-z_]\w*\s*\(([^)]*)\)/)))
      m[1]
        .split(",")
        .map((p) => p.trim())
        .filter((p) => /^[A-Za-z_]\w*$/.test(p))
        .forEach((p) => out.push({ name: p, line, kind: "function value" }));
    const arrow = t.match(/->\s*([A-Za-z_]\w*)\s*:?\s*$/);
    if (arrow) {
      const tool = t.match(/^use tool\s+([a-z][\w]*\.[a-z][\w]*)/);
      out.push({ name: arrow[1], line, kind: stepOf(t), ...(tool ? { tool: tool[1] } : {}) });
    }
  });
  return out;
}

/** The names a line may use: built-ins, then what is set above it (newest last, each name once). */
export function namesBefore(text: string, line: number): BlocName[] {
  const seen = new Map<string, BlocName>();
  for (const n of [...BUILT_IN_NAMES, ...namesIn(text)]) if (n.line < line) seen.set(n.name, n);
  return [...seen.values()];
}

/** What usually comes back from a step, when no run has shown it yet. */
const FIELDS_BY_KIND: Record<string, string[]> = {
  find: ["count", "first", "last", "cheapest", "priced", "results", "summary"],
  "read page": ["title", "url", "text"],
  "run skill": ["status", "title", "price", "url"],
  list: ["count", "first", "last"],
  review: ["count", "first", "last"],
};
const FIELDS_BY_TOOL: Record<string, string[]> = {
  "youtube.search": ["count", "first", "last"],
  "web.search": ["count", "first", "last"],
  "titles.top": ["count", "first", "last"],
};
/** The parts of one item of a list from a step or a tool. */
const ITEM_FIELDS: Record<string, string[]> = {
  find: ["title", "price", "currency", "url", "seller", "location"],
  "youtube.search": ["rank", "title", "url", "channel", "duration", "image"],
  "web.search": ["rank", "title", "url", "snippet"],
  "titles.top": ["rank", "title", "year", "score", "votes", "genres", "url", "about"],
};

/**
 * The parts you can write after `path` ("offers", "offers.first", "offer") at a line:
 * from the last run when there is one, else from what that kind of step gives back.
 */
export function fieldsOf(path: string, text: string, line: number, values: Record<string, ValueShape> = {}): string[] {
  const [head, ...rest] = path.split(".");
  const known = namesBefore(text, line);
  const def = known.find((n) => n.name === head);
  const shape = values[head];
  const itemFieldsOf = (n: BlocName | undefined): string[] => {
    if (!n) return [];
    if (values[n.name]?.item?.length) return values[n.name].item ?? [];
    return ITEM_FIELDS[n.tool ?? ""] ?? ITEM_FIELDS[n.kind] ?? [];
  };
  if (rest.length === 0) {
    if (shape?.fields.length) return shape.fields;
    if (def?.kind === "loop") {
      const list = known.find((n) => n.name === (def.of ?? "").split(".")[0]);
      return itemFieldsOf(list);
    }
    return FIELDS_BY_TOOL[def?.tool ?? ""] ?? FIELDS_BY_KIND[def?.kind ?? ""] ?? [];
  }
  // offers.first / offers.cheapest / offers.last / offers.2: one item of the list
  const last = rest[rest.length - 1];
  if (rest.length === 1 && (["first", "last", "cheapest"].includes(last) || /^\d+$/.test(last))) return itemFieldsOf(def);
  return [];
}

/** A statement to start a line with: what to type, what it is, and a template ("${}" = a place to type). */
export interface Statement {
  label: string;
  about: string;
  template: string;
}

export const STATEMENTS: Statement[] = [
  { label: "tell me", about: "message you (app, and Telegram if connected)", template: 'tell me "${message}"' },
  { label: "ask me", about: "wait for your yes or no", template: 'ask me "${question}" -> ${ok}' },
  {
    label: "review",
    about: "show a list to you: untick, change, approve",
    template: 'review "${title}" with ${list} -> ${picked}',
  },
  { label: "ask ai", about: "ask the AI in Settings", template: 'ask ai "${question}" -> ${answer}' },
  { label: "find", about: "search the web: count, first, cheapest…", template: 'find "${what}" -> ${offers}' },
  { label: "read page", about: "a page's title, address and text", template: 'read page "${https://}" -> ${page}' },
  {
    label: "use tool",
    about: "one of Walaa's tools (type to pick one)",
    template: "use tool ${tool.action} with ${name} = ${value} -> ${result}",
  },
  { label: "run skill", about: "a skill you taught (risky steps still ask)", template: "run skill ${name} -> ${status}" },
  { label: "use bloc", about: "run another bloc like a tool", template: "use bloc ${name} -> ${result}" },
  { label: "ask agent", about: "a saved agent works on a task", template: 'ask agent ${name} "${task}" -> ${answer}' },
  {
    label: "agent",
    about: "a small AI agent with a goal",
    template: 'agent "${name}" -> ${answer}:\n  goal "${what to do}"\n  can find, tell me\n  max steps 6',
  },
  { label: "set", about: "keep a value while the bloc runs", template: "set ${name} = ${value}" },
  { label: "input", about: "a value you can change each run", template: 'input ${name} = "${value}"' },
  { label: "if", about: "do something only when…", template: "if ${condition}:\n  ${}" },
  { label: "else if", about: "or else, when…", template: "else if ${condition}:\n  ${}" },
  { label: "else", about: "or else", template: "else:\n  ${}" },
  { label: "for each", about: "go through a list", template: "for each ${item} in ${list}:\n  ${}" },
  { label: "repeat", about: "do it a number of times", template: "repeat ${3} times:\n  ${}" },
  { label: "while", about: "do it while something is true", template: "while ${condition}:\n  ${}" },
  {
    label: "try",
    about: "try again when something fails",
    template: 'try ${3} times:\n  ${}\nif it fails:\n  stop "${reason}: {error}"',
  },
  { label: "add", about: "add to a list (it starts empty)", template: "add ${value} to ${list}" },
  { label: "remember", about: "keep a value for the next run", template: "remember ${name} = ${value}" },
  { label: "recall", about: "what the last run remembered", template: "recall ${name} -> ${before}" },
  { label: "wait", about: "seconds, minutes or hours (1 hour at most)", template: "wait ${10} minutes" },
  { label: "stop", about: "end here", template: 'stop "${reason}"' },
  {
    label: "expect",
    about: "check before going on (stops with the reason if not)",
    template: 'expect ${len(it) > 0} else "${Nothing found}"',
  },
  { label: "return", about: "end and give a value back", template: "return ${value}" },
  { label: "fail", about: "stop with your own error (a try catches it)", template: 'fail "${what went wrong}"' },
  { label: "import", about: "use the functions of another bloc: name.function()", template: "import ${bloc}" },
  { label: "define", about: "your own function (top level)", template: "define ${name}(${value}):\n  return ${value}" },
  { label: "open", about: "open a site or a search in your browser", template: 'open "${youtube lofi}"' },
  {
    label: "make bloc",
    about: "the AI writes a new bloc (saved only if you say yes)",
    template: 'make bloc "${what it should do}" -> ${name}',
  },
  { label: "bloc", about: "the title", template: 'bloc "${title}"' },
  { label: "about", about: "what it does", template: 'about "${what it does}"' },
  { label: "when", about: "run on its own: weekdays at 09:00, daily, every 30 minutes…", template: "when ${weekdays at 09:00}" },
  { label: "leave loop", about: "end the loop", template: "leave loop" },
  { label: "next", about: "go to the next round", template: "next" },
];

/** Functions for {…} and expressions. */
export const FUNCTIONS = [
  ["len", "how many"],
  ["count", "how many"],
  ["upper", "CAPITALS"],
  ["lower", "small letters"],
  ["trim", "no spaces at the ends"],
  ["replace", "replace(t, a, b)"],
  ["split", 'split(t, ",")'],
  ["join", 'join(list, ", ")'],
  ["lines", "the lines of a text"],
  ["words", "the words of a text"],
  ["starts", "starts(t, x)"],
  ["ends", "ends(t, x)"],
  ["short", "short(t, n)"],
  ["text", "as text"],
  ["number", "as a number"],
  ["price", "the price in a text"],
  ["round", "round(x, 2)"],
  ["floor", "round down"],
  ["ceil", "round up"],
  ["abs", "without its sign"],
  ["min", "the smallest"],
  ["max", "the biggest"],
  ["sum", "add them up"],
  ["average", "the average"],
  ["random", "random(a, b)"],
  ["list", "a list"],
  ["range", "range(a, b)"],
  ["first", "the first"],
  ["last", "the last"],
  ["take", "take(list, n)"],
  ["skip", "skip(list, n)"],
  ["sort", 'sort(offers, "price")'],
  ["reverse", "the other way round"],
  ["unique", "without repeats"],
  ["pick", 'pick(offers, "price")'],
  ["where", 'where(offers, "title", "slim")'],
  ["any", "one at random"],
  ["today", "today's date (today(1) is tomorrow)"],
  ["now", "the time now"],
  ["weekday", "the day of the week"],
  ["hour", "the hour"],
  ["add_days", "add_days(date, n)"],
  ["days_between", "days_between(a, b)"],
  ["map", "map(list, x => …)"],
  ["filter", "filter(list, x => …)"],
  ["reduce", "reduce(list, (acc, x) => …, start)"],
  ["sort_by", "sort_by(list, x => x.price)"],
  ["group_by", "group_by(list, x => …): a record"],
  ["first_where", "first_where(list, x => …)"],
  ["every", "every(list, x => …)"],
  ["some", "some(list, x => …)"],
  ["count_where", "count_where(list, x => …)"],
  ["apply", "apply(f, x)"],
  ["keys", "the names of a record"],
  ["values", "the values of a record"],
  ["has", 'has(record, "name")'],
  ["get", 'get(record, "name", default)'],
  ["merge", "merge(a, b)"],
  ["without", 'without(record, "name")'],
  ["pairs", "[{key, value}] of a record"],
  ["slice", "slice(list, from, to)"],
  ["index_of", "where it is (from 1, 0 if not)"],
  ["flatten", "a list of lists as one"],
  ["repeat_text", "repeat_text(t, n)"],
  ["title", "Each Word Capitalized"],
  ["matches", "matches(t, pattern)"],
  ["format", "format(3900.5, 2): 3,900.50"],
  ["sqrt", "square root"],
  ["power", "power(a, b)"],
  ["type_of", "number, text, list, record…"],
  ["to_json", "as JSON text"],
  ["from_json", "JSON text as a value"],
  ["default", 'default(v, "if empty")'],
] as const;

/** Where the cursor is, as far as completing goes. */
export type Spot =
  | { kind: "statement"; from: number; typed: string }
  | { kind: "name"; from: number; typed: string }
  | { kind: "field"; from: number; typed: string; path: string }
  | { kind: "tool"; from: number; typed: string }
  | { kind: "tool value"; from: number; typed: string; tool: string }
  | { kind: "part"; from: number; typed: string; part: PartKind }
  | null;

/** What `run skill`, `use bloc` and `ask agent` name. */
export type PartKind = "skill" | "bloc" | "agent";
const PART_OF: Record<string, PartKind> = { "run skill": "skill", "use bloc": "bloc", "ask agent": "agent" };

/** Inside "…" but outside {…}? Then only {…} completes. */
export function inPlainText(before: string): boolean {
  let quote = false;
  let brace = 0;
  for (const ch of before) {
    if (ch === '"' && brace === 0) quote = !quote;
    else if (quote && ch === "{") brace++;
    else if (quote && ch === "}") brace = Math.max(0, brace - 1);
  }
  return quote && brace === 0;
}

/** Work out what to complete from the text of the line before the cursor (`lineStart` = its offset). */
export function spotAt(before: string, lineStart: number): Spot {
  let m: RegExpMatchArray | null;
  // run skill …, use bloc …, ask agent … (also in an agent's "can" line)
  if ((m = before.match(/(?:^|[\s,])(run skill|use bloc|ask agent)\s+([\w-]*)$/)) && !inPlainText(before))
    return { kind: "part", from: lineStart + before.length - m[2].length, typed: m[2], part: PART_OF[m[1]] };
  if ((m = before.match(/^\s*use tool\s+([\w.]*)$/)))
    return { kind: "tool", from: lineStart + before.length - m[1].length, typed: m[1] };
  if ((m = before.match(/^\s*use tool\s+([a-z]\w*\.[a-z]\w*)\s+with\s+(?:.*,\s*)?([A-Za-z_]\w*)?$/)) && !inPlainText(before)) {
    const typed = m[2] ?? "";
    return { kind: "tool value", from: lineStart + before.length - typed.length, typed, tool: m[1] };
  }
  if (inPlainText(before)) return null;
  if ((m = before.match(/([A-Za-z_]\w*(?:\.\w+)*)\.(\w*)$/)))
    return { kind: "field", from: lineStart + before.length - m[2].length, typed: m[2], path: m[1] };
  // the start of a line: a statement, while what is typed so far begins one ("ask m" → ask me)
  if ((m = before.match(/^\s*([a-z][a-z ]*)?$/)) && STATEMENTS.some((s) => s.label.startsWith(m?.[1] ?? "")))
    return { kind: "statement", from: lineStart + before.length - (m[1]?.length ?? 0), typed: m[1] ?? "" };
  if ((m = before.match(/([A-Za-z_]\w*)$/)) || /[{(=,\s]$/.test(before)) {
    const typed = m?.[1] ?? "";
    return { kind: "name", from: lineStart + before.length - typed.length, typed };
  }
  return null;
}

/** The missing skill or bloc named in a run's error, if that is why it failed. */
export function missingIn(error: string): { kind: PartKind; name: string } | null {
  const m = error.match(/No (skill|bloc|agent) called [“"]([\w-]+)[”"]/);
  return m ? { kind: m[1] as PartKind, name: m[2] } : null;
}

/** What to tell "Teach a task" for a skill a bloc needs: its name in words, and the values it gets. */
export function teachTask(name: string, values: string[] = []): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return values.length ? `${words} (it gets: ${values.join(", ")})` : words;
}

/** Where to make something a bloc needs: Teach a task for a skill (with the task filled in). */
export function makeUrl(kind: PartKind, name: string, values: string[] = []): string {
  if (kind === "skill") return `/app/teach?task=${encodeURIComponent(teachTask(name, values))}`;
  return kind === "agent" ? "/app/agents" : "/app/editor";
}
