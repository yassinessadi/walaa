// The steps the editor offers, and how each kind of node looks.

export interface StepKind {
  kind: string;
  label: string;
  group: "talk" | "flow" | "data" | "web" | "ai" | "other";
  template: string; // the line a new node starts with
  hint: string;
}

export const STEPS: StepKind[] = [
  {
    kind: "tell me",
    label: "Tell me",
    group: "talk",
    template: 'tell me "Done: {result}"',
    hint: "Send you a message (dashboard, Telegram).",
  },
  {
    kind: "ask me",
    label: "Ask me",
    group: "talk",
    template: 'ask me "Go ahead?" -> answer',
    hint: "Wait for your answer. Use it before anything that sends, pays or deletes.",
  },
  {
    kind: "review",
    label: "Let me check",
    group: "talk",
    template: 'review "Check these" with found -> checked',
    hint: "Shows you a list, table, form values or text to fix and approve before Walaa goes on.",
  },
  {
    kind: "ask ai",
    label: "Ask the AI",
    group: "ai",
    template: 'ask ai "Summarize {page}" -> answer',
    hint: "One question to the AI in Settings.",
  },
  { kind: "agent", label: "Agent", group: "ai", template: "", hint: "An AI that works toward a goal with the tools you allow." },
  {
    kind: "ask agent",
    label: "Ask a saved agent",
    group: "ai",
    template: 'ask agent researcher "Reviews of {title}" -> answer',
    hint: "One of your saved agents works on a task, with its own model.",
  },
  {
    kind: "find",
    label: "Find",
    group: "web",
    template: 'find "best laptop under 800" -> found',
    hint: "Search the web and pick the best results.",
  },
  {
    kind: "read page",
    label: "Read a page",
    group: "web",
    template: 'read page "https://example.com" -> page',
    hint: "The text of a public page.",
  },
  { kind: "open", label: "Open", group: "web", template: 'open "https://example.com"', hint: "Open a page in your browser." },
  {
    kind: "run skill",
    label: "Run a skill",
    group: "web",
    template: "run skill my-skill -> result",
    hint: "A task you taught Walaa.",
  },
  {
    kind: "use bloc",
    label: "Use a bloc",
    group: "other",
    template: "use bloc my-bloc -> result",
    hint: "Run another bloc and get its result.",
  },
  { kind: "set", label: "Set", group: "data", template: "set total = 0", hint: "Give a name to a value." },
  {
    kind: "remember",
    label: "Remember",
    group: "data",
    template: "remember seen = result",
    hint: "Keep a value for the next run.",
  },
  { kind: "recall", label: "Recall", group: "data", template: "recall seen -> before", hint: "What was remembered last time." },
  { kind: "add", label: "Add to list", group: "data", template: "add item to items", hint: "Put a value at the end of a list." },
  { kind: "if", label: "If", group: "flow", template: "if total > 3:", hint: "Do the steps inside only when this is true." },
  { kind: "else if", label: "Else if", group: "flow", template: "else if total > 1:", hint: "Hangs from the else dot of an If." },
  { kind: "else", label: "Else", group: "flow", template: "else:", hint: "Hangs from the else dot of an If." },
  {
    kind: "for each",
    label: "For each",
    group: "flow",
    template: "for each item in items:",
    hint: "The steps inside, once for every item.",
  },
  { kind: "repeat", label: "Repeat", group: "flow", template: "repeat 3 times:", hint: "The steps inside, a number of times." },
  {
    kind: "while",
    label: "While",
    group: "flow",
    template: "while count < 10:",
    hint: "The steps inside, as long as this is true.",
  },
  { kind: "try", label: "Try", group: "flow", template: "try 2 times:", hint: "Try the steps inside again if they fail." },
  {
    kind: "if it fails",
    label: "If it fails",
    group: "flow",
    template: "if it fails:",
    hint: "Hangs from the fails dot of a Try.",
  },
  { kind: "wait", label: "Wait", group: "flow", template: "wait 5 seconds", hint: "Pause (up to 1 hour)." },
  { kind: "stop", label: "Stop", group: "flow", template: 'stop "nothing new"', hint: "End the run here." },
  {
    kind: "expect",
    label: "Expect",
    group: "flow",
    template: 'expect len(it) > 0 else "Nothing found"',
    hint: "Check the last result before going on; stops with your reason if it isn't so.",
  },
  { kind: "return", label: "Return", group: "flow", template: "return result", hint: "End and give back a value." },
  {
    kind: "fail",
    label: "Fail",
    group: "flow",
    template: 'fail "something went wrong"',
    hint: "Stop with your own error; a Try catches it ({error}).",
  },
  {
    kind: "import",
    label: "Import",
    group: "flow",
    template: "import money",
    hint: "Use another bloc's functions: money.total(…).",
  },
  {
    kind: "define",
    label: "Function",
    group: "flow",
    template: "define total(price, count):",
    hint: "Steps you can call by name.",
  },
];

export const GROUPS: Record<StepKind["group"], string> = {
  talk: "Talk to you",
  ai: "AI",
  web: "Web and skills",
  data: "Values",
  flow: "Flow",
  other: "Other",
};

const COLORS: Record<string, string> = {
  start: "#16a34a",
  talk: "#0ea5e9",
  ai: "#8b5cf6",
  web: "#f59e0b",
  data: "#64748b",
  flow: "#ec4899",
  other: "#14b8a6",
  tool: "#2563eb",
  line: "#ef4444",
};

export function colorOf(kind: string): string {
  if (kind === "start") return COLORS.start;
  if (kind === "use tool") return COLORS.tool;
  if (kind === "line") return COLORS.line;
  const step = STEPS.find((s) => s.kind === kind);
  return COLORS[step?.group ?? "other"];
}

export function labelOf(kind: string): string {
  if (kind === "start") return "Start";
  if (kind === "use tool") return "Tool";
  if (kind === "line") return "Not understood";
  if (
    ["call", "make page", "make extension", "make file", "make bloc", "teach", "schedule skill", "forget", "remove"].includes(
      kind,
    )
  )
    return kind[0].toUpperCase() + kind.slice(1);
  if (kind === "leave loop") return "Leave loop";
  if (kind === "next") return "Next";
  return STEPS.find((s) => s.kind === kind)?.label ?? kind;
}

/** Which dots a node has. "next": the step after; "body": the steps inside; "else" / "fails": branches. */
export const BODY = new Set(["if", "else if", "else", "for each", "repeat", "while", "try", "if it fails", "define"]);
export const NO_NEXT = new Set(["else if", "else", "if it fails", "define"]);

export function handlesOf(kind: string): string[] {
  const out: string[] = [];
  if (!NO_NEXT.has(kind)) out.push("next");
  if (BODY.has(kind)) out.push("body");
  if (kind === "if" || kind === "else if") out.push("else");
  if (kind === "try") out.push("fails");
  return out;
}

export const HANDLE_LABEL: Record<string, string> = { next: "then", body: "do", else: "else", fails: "if it fails" };
