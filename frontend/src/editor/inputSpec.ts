// A bloc input as the editor shows it: its kind, where it starts, its choices and what it is for.
// The bloc keeps it as one line: input save: yes/no = no about "Keep the answer"
export const KINDS = [
  "text",
  "number",
  "yes/no",
  "folder",
  "file",
  "picture",
  "list",
  "note",
  "sheet",
  "model",
  "one of",
] as const;
export type Kind = (typeof KINDS)[number];
export interface InputSpec {
  kind: Kind;
  /** As written: "si" (quoted) for text, 5, yes… For a kind, without its quotes. */
  start: string;
  words: string[];
  about: string;
  /** picture: picture in folder -> "folder": its ▾ list is what's in the folder chosen above. */
  inside?: string;
  /** if save is not "no": shown only when another input is (or isn't) this word. */
  shownIf?: ShownIf;
}
export interface ShownIf {
  input: string;
  not: boolean;
  word: string;
}

/** Is an input shown, with these values? (if save is not "no") */
export function isShown(s: InputSpec, values: Record<string, string>): boolean {
  if (!s.shownIf) return true;
  const v = (values[s.shownIf.input] ?? "").trim().toLowerCase();
  const same = v === s.shownIf.word.toLowerCase();
  return s.shownIf.not ? !same : same;
}

export const KIND_HELP: Record<Kind, string> = {
  text: "Any words",
  number: "A number, like 5",
  "yes/no": "A switch: yes or no",
  folder: "One of your folders (Tools → Files)",
  file: "A file of your folders",
  picture: "A picture of your folders",
  list: "One of your lists",
  note: "One of your notes",
  sheet: "One of your sheets",
  model: "An AI Walaa can use: a connected one or a local model",
  "one of": "One of the words you list",
};

const unq = (v: string) => {
  const t = (v ?? "").trim();
  return t.length >= 2 && /^(".*"|'.*')$/.test(t) ? t.slice(1, -1).replace(/\\"/g, '"') : t;
};
const q = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** "a", b, "c, d" -> ["a", "b", "c, d"]: commas inside quotes stay. */
export function splitWords(src: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  for (const ch of src) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map(unq).filter(Boolean);
}

export function parseInput(raw: string): InputSpec {
  let rest = (raw ?? "").trim();
  let about = "";
  const a = /(?:^|\s)about\s+("(?:[^"\\]|\\.)*")\s*$/.exec(rest);
  if (a) {
    about = unq(a[1]);
    rest = rest.slice(0, a.index).trim();
  }
  let shownIf: ShownIf | undefined;
  const w = /(?:^|\s)if\s+([A-Za-z_]\w*)\s+is\s+(not\s+)?("(?:[^"\\]|\\.)*"|\S+)\s*$/.exec(rest);
  if (w) {
    shownIf = { input: w[1], not: !!w[2], word: unq(w[3]) };
    rest = rest.slice(0, w.index).trim();
  }
  const extra = (s: InputSpec): InputSpec => (shownIf ? { ...s, shownIf } : s);
  let inside: string | undefined;
  let kind: Kind = "text";
  let typed = false;
  if (rest.startsWith(":")) {
    typed = true;
    rest = rest.slice(1).trim();
    const one = /^one\s+of\s+(.+)$/i.exec(rest);
    if (one) return extra({ kind: "one of", start: "", words: splitWords(one[1]), about });
    const k = /^(yes\/no|[a-z]+)\b\s*(.*)$/i.exec(rest);
    if (k && (KINDS as readonly string[]).includes(k[1].toLowerCase())) {
      kind = k[1].toLowerCase() as Kind;
      rest = k[2].trim();
      const i = /^in\s+([A-Za-z_]\w*)\b\s*(.*)$/.exec(rest);
      if (i && (kind === "file" || kind === "picture")) {
        inside = i[1];
        rest = i[2].trim();
      }
    }
  }
  if (rest.startsWith("=")) rest = rest.slice(1).trim();
  const one = /^(.*?)\s*\bone\s+of\s+(.+)$/is.exec(rest);
  if (one) return extra({ kind: "one of", start: unq(one[1]), words: splitWords(one[2]), about });
  const s: InputSpec = { kind, start: typed || kind !== "text" ? unq(rest) : rest, words: [], about };
  return extra(inside ? { ...s, inside } : s);
}

export function writeInput(s: InputSpec): string {
  const shown = s.shownIf?.input ? ` if ${s.shownIf.input} is ${s.shownIf.not ? "not " : ""}${q(s.shownIf.word)}` : "";
  const about = `${shown}${s.about.trim() ? ` about ${q(s.about.trim())}` : ""}`;
  if (s.kind === "one of") {
    const words = s.words.map((w) => q(w)).join(", ") || '"…"';
    return s.start && s.start !== s.words[0] ? `${q(s.start)} one of ${words}${about}` : `: one of ${words}${about}`;
  }
  if (s.kind === "text") return `${s.start.trim() || (shown ? '""' : "")}${about}`.trim();
  const start = s.start.trim();
  const written = !start ? "" : s.kind === "number" || s.kind === "yes/no" ? start : q(start);
  const inside = s.inside && (s.kind === "file" || s.kind === "picture") ? ` in ${s.inside}` : "";
  return `: ${s.kind}${inside}${written ? ` = ${written}` : ""}${about}`;
}

/** The bloc's inputs, read from its text: name -> what the editor shows of it. */
export function inputsIn(code: string): Map<string, InputSpec> {
  const out = new Map<string, InputSpec>();
  for (const line of (code ?? "").split(/\r?\n/)) {
    const m = /^input\s+([A-Za-z_]\w*)(.*)$/.exec(line.trim());
    if (m) out.set(m[1], parseInput(m[2]));
  }
  return out;
}

/** A value as written in a field, without its quotes: "si/ff" -> si/ff. */
export const plain = (v: string) => unq(v);

/** The input a fixed value repeats ("si/ff" and input folder = "si/ff"), so you can use the input instead. */
export function sameAsInput(value: string, inputs: Map<string, InputSpec>): string | null {
  const v = plain(value);
  if (!v || !/^".*"$/.test((value ?? "").trim())) return null;
  for (const [name, s] of inputs) if (s.start && plain(s.start) === v) return name;
  return null;
}
