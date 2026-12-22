// The bloc as code: CodeMirror 6 with lang-bloc colors, completion (statements, tools and their
// values, the names set above the cursor and their parts) and the server's check as you type.
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useTheme } from "@mui/material";
import { useEffect, useRef } from "react";
import { api, type Missing, type Tool } from "../../api";
import { FUNCTIONS, STATEMENTS, fieldsOf, namesBefore, spotAt, type PartKind, type ValueShape } from "./blocLang";

const STATEMENT_WORDS = new Set(
  STATEMENTS.flatMap((s) => s.label.split(" ")).concat([
    "with",
    "in",
    "times",
    "to",
    "it",
    "fails",
    "goal",
    "can",
    "max",
    "steps",
    "model",
    "and",
    "or",
    "not",
    "is",
    "contains",
    "yes",
    "no",
    "nothing",
    "from",
    "at",
  ]),
);

/** Colors: words of the language, "text", {values} inside text, numbers, # comments, -> name. */
const blocLanguage = StreamLanguage.define<{ inText: boolean; inValue: boolean; afterArrow: boolean }>({
  name: "bloc",
  startState: () => ({ inText: false, inValue: false, afterArrow: false }),
  token(stream, state) {
    if (stream.sol()) state.afterArrow = false;
    if (state.inText && !state.inValue) {
      if (stream.match("{")) {
        state.inValue = true;
        return "brace";
      }
      if (stream.next() === '"') {
        state.inText = false;
        return "string";
      }
      while (!stream.eol() && stream.peek() !== '"' && stream.peek() !== "{") stream.next();
      return "string";
    }
    if (state.inValue && stream.match("}")) {
      state.inValue = false;
      return "brace";
    }
    if (stream.eatSpace()) return null;
    if (!state.inText && stream.match("#")) {
      stream.skipToEnd();
      return "comment";
    }
    if (!state.inValue && stream.match('"')) {
      state.inText = true;
      return "string";
    }
    if (stream.match("->")) {
      state.afterArrow = true;
      return "operator";
    }
    if (stream.match(/^\d+(\.\d+)?/)) return "number";
    if (stream.match(/^[A-Za-z_]\w*/)) {
      const word = stream.current();
      if (state.afterArrow) return "definition";
      if (!state.inValue && STATEMENT_WORDS.has(word)) return "keyword";
      if (stream.peek() === "(") return "function";
      return "variableName";
    }
    stream.next();
    return null;
  },
  tokenTable: { brace: t.brace, definition: t.definition(t.variableName), function: t.function(t.variableName) },
});

function highlight(dark: boolean) {
  return HighlightStyle.define([
    { tag: t.keyword, color: dark ? "#c4a7ff" : "#6d3fd6", fontWeight: "600" },
    { tag: t.string, color: dark ? "#8fd694" : "#2c7a39" },
    { tag: t.brace, color: dark ? "#ffb86b" : "#b25b00", fontWeight: "700" },
    { tag: t.number, color: dark ? "#ffb86b" : "#b25b00" },
    { tag: t.comment, color: dark ? "#8a8f98" : "#80868b", fontStyle: "italic" },
    { tag: t.operator, color: dark ? "#7fd4ff" : "#0b6bcb" },
    { tag: t.definition(t.variableName), color: dark ? "#7fd4ff" : "#0b6bcb", fontWeight: "600" },
    { tag: t.function(t.variableName), color: dark ? "#ffd36b" : "#8a5a00" },
    { tag: t.variableName, color: dark ? "#e6e6e6" : "#1f2328" },
  ]);
}

/** Where completion gets its lists: the tools and the values of the last run, kept fresh by the component. */
interface Sources {
  tools: Tool[];
  values: Record<string, ValueShape>;
  /** The skills, blocs and saved agents there are, for run skill / use bloc / ask agent. */
  parts: Record<PartKind, string[]>;
  /** Open "Teach a task" (or the place to make a bloc or agent) for something missing. */
  onMissing?: (m: Missing) => void;
}

function preview(shape: ValueShape | undefined): string | undefined {
  if (!shape) return undefined;
  const count = shape.count !== undefined ? ` · ${shape.count} items` : "";
  return `Last run: ${shape.kind}${count}\n${shape.preview}`;
}

function complete(sources: Sources) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const spot = spotAt(before, line.from);
    if (!spot) return null;
    const text = ctx.state.doc.toString();
    if (spot.kind === "statement") {
      if (!spot.typed && !ctx.explicit) return null;
      return {
        from: spot.from,
        options: STATEMENTS.map((s) => snippetCompletion(s.template, { label: s.label, detail: s.about, type: "keyword" })),
        validFor: /^[a-z ]*$/,
      };
    }
    if (spot.kind === "part") {
      const names = sources.parts[spot.part];
      return {
        from: spot.from,
        options: names.map((n) => ({ label: n, type: "class", detail: spot.part })),
        validFor: /^[\w-]*$/,
      };
    }
    if (spot.kind === "tool") {
      return {
        from: spot.from,
        options: sources.tools.flatMap((tool) =>
          tool.actions.map((a): Completion => ({
            label: `${tool.name}.${a.name}`,
            detail: a.risky ? "asks you first" : tool.ready ? "" : "needs setup",
            info: `${tool.title}: ${a.about}${a.example ? `\n\n${a.example}` : ""}`,
            type: "function",
            apply: `${tool.name}.${a.name} with `,
          })),
        ),
        validFor: /^[\w.]*$/,
      };
    }
    if (spot.kind === "tool value") {
      const [toolName, actionName] = spot.tool.split(".");
      const action = sources.tools.find((x) => x.name === toolName)?.actions.find((a) => a.name === actionName);
      if (!action) return null;
      return {
        from: spot.from,
        options: Object.entries(action.params).map(([k, about]) => ({
          label: k,
          detail: action.required.includes(k) ? "needed" : "",
          info: about || undefined,
          type: "property",
          apply: `${k} = `,
        })),
        validFor: /^\w*$/,
      };
    }
    if (spot.kind === "field") {
      const fields = fieldsOf(spot.path, text, line.number, sources.values);
      if (!fields.length) return null;
      return { from: spot.from, options: fields.map((f) => ({ label: f, type: "property" })), validFor: /^\w*$/ };
    }
    // a name: what is set above this line, and the functions
    const justOpened = /\{$/.test(before);
    if (!spot.typed && !ctx.explicit && !justOpened) return null;
    const names = namesBefore(text, line.number).map((n): Completion => ({
      label: n.name,
      detail: n.line ? `${n.kind} · line ${n.line}` : n.kind,
      info: preview(sources.values[n.name]),
      type: "variable",
      boost: n.line ? 1 : -1,
    }));
    const fns = FUNCTIONS.map(([name, about]): Completion => ({
      label: name,
      detail: about,
      type: "function",
      apply: `${name}(`,
      boost: -2,
    }));
    return { from: spot.from, options: [...names, ...fns], validFor: /^\w*$/ };
  };
}

const MISSING_HOW: Record<Missing["kind"], string> = {
  skill: "Teach it",
  bloc: "Make it",
  agent: "Make it",
};

/** The server's check, shown on the line it is about; what the bloc uses but isn't there yet is a warning. */
function check(sources: { current: Sources }) {
  return linter(
    async (view) => {
      const text = view.state.doc.toString();
      if (!text.trim()) return [];
      try {
        const r = await api.checkBloc(text);
        const lineAt = (n: number) => view.state.doc.line(Math.min(Math.max(n, 1), view.state.doc.lines));
        const out = r.errors.map((e): Diagnostic => {
          const l = lineAt(e.line);
          return { from: l.from, to: l.to, severity: "error", message: e.message };
        });
        for (const m of r.missing ?? []) {
          const l = lineAt(m.line);
          const at = l.text.search(new RegExp(`\\b${m.name.replace(/[-]/g, "\\-")}\\b`));
          const from = at >= 0 ? l.from + at : l.from;
          const to = at >= 0 ? from + m.name.length : l.to;
          out.push({
            from,
            to,
            severity: "warning",
            message:
              `No ${m.kind} called “${m.name}” yet: the bloc stops here when it runs.` +
              (m.kind === "skill" ? " Teach it once in Chrome and Walaa makes the skill." : ""),
            actions: [
              ...m.close.slice(0, 2).map((c) => ({
                name: `Use ${c}`,
                apply: (v: EditorView, f: number, t: number) => v.dispatch({ changes: { from: f, to: t, insert: c } }),
              })),
              ...(sources.current.onMissing ? [{ name: MISSING_HOW[m.kind], apply: () => sources.current.onMissing?.(m) }] : []),
            ],
          });
        }
        return out;
      } catch {
        return [];
      }
    },
    { delay: 500 },
  );
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  tools: Tool[];
  values: Record<string, ValueShape>;
  parts: Record<PartKind, string[]>;
  onMissing?: (m: Missing) => void;
  autoFocus?: boolean;
  minHeight?: number;
}

/** A code editor for one bloc. The text is yours until you press “Use this text”. */
export default function BlocCode({ value, onChange, tools, values, parts, onMissing, autoFocus, minHeight = 220 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const sources = useRef<Sources>({ tools, values, parts, onMissing });
  const changed = useRef(onChange);
  const theme = useRef(new Compartment());
  const muiTheme = useTheme();
  const dark = muiTheme.palette.mode === "dark";
  sources.current = { tools, values, parts, onMissing };
  changed.current = onChange;

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          bracketMatching(),
          closeBrackets(),
          indentUnit.of("  "),
          EditorView.lineWrapping,
          blocLanguage,
          autocompletion({ override: [(ctx) => complete(sources.current)(ctx)], activateOnTyping: true, icons: true }),
          lintGutter(),
          check(sources),
          placeholder('bloc "My bloc"   (Ctrl+Space shows what you can write)'),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...historyKeymap, indentWithTab, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) changed.current(u.state.doc.toString());
          }),
          theme.current.of([]),
        ],
      }),
    });
    view.current = v;
    if (autoFocus) v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
    // created once; the text is kept in the editor itself after that
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // follow the app's light or dark colors
  useEffect(() => {
    const p = muiTheme.palette;
    view.current?.dispatch({
      effects: theme.current.reconfigure([
        syntaxHighlighting(highlight(dark)),
        EditorView.theme(
          {
            "&": { fontSize: "13px", backgroundColor: p.background.paper, color: p.text.primary, minHeight: `${minHeight}px` },
            ".cm-scroller": { fontFamily: "'JetBrains Mono', ui-monospace, monospace", lineHeight: "1.6" },
            ".cm-gutters": { backgroundColor: p.background.paper, color: p.text.disabled, borderRight: `1px solid ${p.divider}` },
            ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: p.action.hover },
            ".cm-content": { caretColor: p.primary.main },
            "&.cm-focused": { outline: `2px solid ${p.primary.main}`, outlineOffset: "-1px" },
            ".cm-tooltip": { border: `1px solid ${p.divider}`, backgroundColor: p.background.paper, color: p.text.primary },
            ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: p.primary.main, color: p.primary.contrastText },
            ".cm-completionDetail": { opacity: 0.75, fontStyle: "normal", marginLeft: "8px" },
            ".cm-completionInfo": { whiteSpace: "pre-wrap", maxWidth: "380px" },
          },
          { dark },
        ),
      ]),
    });
  }, [dark, muiTheme.palette, minHeight]);

  // a new text from outside (a different bloc, or the AI wrote one)
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return (
    <div ref={host} dir="ltr" style={{ borderRadius: 8, overflow: "hidden", border: `1px solid ${muiTheme.palette.divider}` }} />
  );
}
