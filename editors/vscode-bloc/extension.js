// Bloc (Walaa) for VS Code: errors and warnings as you type, completion, hover help and formatting.
//
// The checking and formatting are Walaa's own (python -m walaa bloc serve, walaa/blocs/service.py),
// so this editor says exactly what the Blocs page and the server say. The service only reads: it
// never runs, saves or changes a bloc, and never calls an AI. Plain JavaScript, no packages.

const vscode = require("vscode");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");

const KNOWN = require("./statements.json");
const SIGNATURES = require("./signatures.json"); // the values each function takes ("x?" may be left out)
const FUNCTIONS = KNOWN.functions;
// steps the web editor's list leaves out
const STATEMENTS = KNOWN.statements.concat([
  { label: "if it fails", about: "after a try: what to do when it failed ({error} says why)", template: "if it fails:\n  ${}" },
  { label: "remove", about: "take a value out of a list", template: "remove ${value} from ${list}" },
  { label: "forget", about: "forget a remembered value", template: "forget ${name}" },
  { label: "call", about: "call your function and keep what it gives", template: "call ${name}(${}) -> ${result}" },
  { label: "repeat until", about: "repeat until it is so", template: "repeat until ${condition}:\n  ${}" },
]);
const WORDS = [
  ["and", "both are so"],
  ["or", "one of them is so"],
  ["not", "the opposite"],
  ["is", "the same (any case)"],
  ["is not", "not the same"],
  ["contains", "has this text or item"],
  ["in", "is one of"],
  ["is empty", "nothing in it"],
  ["is not empty", "something in it"],
  ["yes", "true"],
  ["no", "false"],
  ["nothing", "no value"],
];
// what "find … -> offers" gives, and what each offer has
const FOUND = ["count", "first", "last", "cheapest", "priced", "results", "summary"];
const OFFER = [
  "title",
  "price",
  "currency",
  "price_text",
  "seller",
  "location",
  "rating",
  "reviews",
  "condition",
  "url",
  "description",
  "notes",
];
const LIST = ["count", "first", "last"];
const TIMEOUT_MS = 15000;

let service = null; // { proc, pending: Map, next, buffer }
let symbols = { tools: [], skills: [], blocs: [], agents: [] };
let output = null;
let diagnostics = null;
let failedAt = 0; // when the service last failed to start: wait before trying again

// ------------------------------------------------------------------ the Walaa service

function walaaFolder(doc) {
  const set = vscode.workspace.getConfiguration("bloc").get("walaaFolder");
  if (set) return set;
  const isWalaa = (dir) => fs.existsSync(path.join(dir, "walaa", "__main__.py"));
  for (const f of vscode.workspace.workspaceFolders || []) if (isWalaa(f.uri.fsPath)) return f.uri.fsPath;
  let dir = doc && doc.uri.scheme === "file" ? path.dirname(doc.uri.fsPath) : null;
  while (dir && path.dirname(dir) !== dir) {
    if (isWalaa(dir)) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

function pythonOf(folder) {
  const set = vscode.workspace.getConfiguration("bloc").get("python");
  if (set) return set;
  for (const p of [path.join(folder, ".venv", "Scripts", "python.exe"), path.join(folder, ".venv", "bin", "python")])
    if (fs.existsSync(p)) return p;
  return process.platform === "win32" ? "python" : "python3";
}

function start(doc) {
  if (service) return service;
  if (Date.now() - failedAt < 30000) return null; // Python is missing or broken: don't try at every key
  const folder = walaaFolder(doc);
  if (!folder) {
    output.appendLine("No Walaa folder found: open the Walaa folder, or set bloc.walaaFolder in Settings.");
    return null;
  }
  const python = pythonOf(folder);
  output.appendLine(`Starting the Bloc service: ${python} -m walaa bloc serve (in ${folder})`);
  const proc = cp.spawn(python, ["-m", "walaa", "bloc", "serve"], {
    cwd: folder,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    windowsHide: true,
  });
  const s = { proc, pending: new Map(), next: 1, buffer: "" };
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    s.buffer += chunk;
    let nl;
    while ((nl = s.buffer.indexOf("\n")) >= 0) {
      const line = s.buffer.slice(0, nl);
      s.buffer = s.buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let answer;
      try {
        answer = JSON.parse(line);
      } catch {
        output.appendLine(`(not an answer) ${line.slice(0, 200)}`);
        continue;
      }
      const waiting = s.pending.get(answer.id);
      if (waiting) {
        s.pending.delete(answer.id);
        clearTimeout(waiting.timer);
        answer.error ? waiting.reject(new Error(answer.error)) : waiting.resolve(answer);
      }
    }
  });
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (t) => output.append(t));
  proc.on("error", (err) => {
    failedAt = Date.now();
    output.appendLine(`The Bloc service couldn't start: ${err.message}. Set bloc.python in Settings.`);
  });
  proc.on("exit", (code) => {
    output.appendLine(`The Bloc service stopped (${code}).`);
    for (const w of s.pending.values()) {
      clearTimeout(w.timer);
      w.reject(new Error("the Bloc service stopped"));
    }
    if (service === s) service = null;
  });
  service = s;
  return s;
}

function ask(op, body = {}, doc) {
  const s = start(doc);
  if (!s) return Promise.reject(new Error("the Bloc service isn't running (see Output → Bloc (Walaa))"));
  const id = s.next++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.pending.delete(id);
      reject(new Error(`the Bloc service didn't answer ${op}`));
    }, TIMEOUT_MS);
    s.pending.set(id, { resolve, reject, timer });
    s.proc.stdin.write(JSON.stringify({ id, op, ...body }) + "\n", "utf8");
  });
}

function stop() {
  if (service) {
    try {
      service.proc.stdin.end();
      service.proc.kill();
    } catch {
      /* already gone */
    }
    service = null;
  }
}

async function reload(doc) {
  try {
    symbols = await ask("symbols", {}, doc);
    output.appendLine(
      `Loaded ${symbols.tools.length} tools, ${symbols.skills.length} skills, ${symbols.blocs.length} blocs, ${symbols.agents.length} agents.`,
    );
  } catch (err) {
    output.appendLine(`Couldn't load the tools: ${err.message}`);
  }
}

// ------------------------------------------------------------------ errors and warnings

const timers = new Map();

function lineRange(doc, n) {
  const line = doc.lineAt(Math.min(Math.max(n - 1, 0), doc.lineCount - 1));
  const from = line.firstNonWhitespaceCharacterIndex;
  return new vscode.Range(line.lineNumber, from, line.lineNumber, Math.max(line.text.length, from + 1));
}

async function check(doc) {
  if (doc.languageId !== "bloc") return;
  try {
    const r = await ask("check", { text: doc.getText(), path: doc.uri.scheme === "file" ? doc.uri.fsPath : "" }, doc);
    const list = [];
    for (const e of r.errors) {
      const d = new vscode.Diagnostic(lineRange(doc, e.line), e.message, vscode.DiagnosticSeverity.Error);
      d.source = "bloc";
      list.push(d);
    }
    for (const w of r.warnings) {
      const d = new vscode.Diagnostic(lineRange(doc, w.line), w.message, vscode.DiagnosticSeverity.Warning);
      d.source = "bloc";
      list.push(d);
    }
    diagnostics.set(doc.uri, list);
    return r;
  } catch (err) {
    output.appendLine(`Check failed: ${err.message}`);
  }
}

function later(doc) {
  if (doc.languageId !== "bloc") return;
  clearTimeout(timers.get(doc.uri.toString()));
  timers.set(
    doc.uri.toString(),
    setTimeout(() => check(doc), 350),
  );
}

// ------------------------------------------------------------------ what a bloc names

/** Names set above this line: inputs, set, loop names, "-> name" results, define parameters. */
function namesBefore(doc, lineNo) {
  const names = new Map([
    ["result", "the bloc's result"],
    ["error", "what went wrong (in if it fails)"],
  ]);
  for (let i = 0; i < lineNo; i++) {
    const t = doc.lineAt(i).text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    let m;
    if ((m = t.match(/^\s*input\s+([A-Za-z_]\w*)/))) names.set(m[1], "an input");
    if ((m = t.match(/^\s*set\s+([A-Za-z_]\w*)/))) names.set(m[1], `set on line ${i + 1}`);
    if ((m = t.match(/^\s*for each\s+([A-Za-z_]\w*)\s+in\b/))) names.set(m[1], `the loop on line ${i + 1}`);
    if ((m = t.match(/^\s*recall\s+[A-Za-z_]\w*\s*->\s*([A-Za-z_]\w*)/))) names.set(m[1], `recalled on line ${i + 1}`);
    if ((m = t.match(/->\s*([A-Za-z_]\w*)\s*:?\s*$/))) names.set(m[1], `the result of line ${i + 1}`);
    if ((m = t.match(/^\s*define\s+[A-Za-z_]\w*\s*\(([^)]*)\)/)))
      for (const p of m[1]
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean))
        names.set(p, "a value of the function");
  }
  return names;
}

/** The functions this bloc defines: name → its values. */
function defines(doc) {
  const found = new Map();
  for (let i = 0; i < doc.lineCount; i++) {
    const m = doc.lineAt(i).text.match(/^\s*define\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/);
    if (m)
      found.set(m[1], {
        line: i,
        params: m[2]
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      });
  }
  return found;
}

/** The names of a record written as {a: 1, "the b": 2}: only its own, not those of records inside it. */
function recordKeys(text) {
  const open = text.indexOf("{");
  if (open < 0) return [];
  // the record's own level, each text written as "<n>" (a comma or colon inside a text is no new name)
  let flat = "";
  const texts = [];
  let depth = 0;
  let quoted = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quoted !== null) {
      if (ch === "\\") quoted += text[++i] || "";
      else if (ch === '"') {
        if (depth === 1) flat += `"${texts.push(quoted) - 1}"`;
        quoted = null;
      } else quoted += ch;
      continue;
    }
    if (ch === '"') quoted = "";
    else if ("{[(".includes(ch)) depth++;
    else if ("}])".includes(ch)) depth--;
    if (ch !== '"' && (depth === 1 || (depth === 0 && ch === "}"))) flat += ch;
    if (depth === 0) break;
  }
  return [...flat.matchAll(/[{,]\s*(?:([A-Za-z_]\w*)|"(\d+)")\s*:/g)].map((m) => m[1] || texts[Number(m[2])]);
}

const SAME_LIST = "filter|sort_by|sort|take|skip|reverse|unique|where|slice";

/** What a written value looks like: { fields, item } (item: what one of a list looks like), or null. */
function shapeOfValue(doc, expr, lineNo, depth) {
  const e = expr.trim();
  let m;
  if (e.startsWith("{")) return { fields: recordKeys(e) };
  if (e.startsWith("[")) {
    const inside = e.slice(1).trimStart();
    return { fields: LIST, item: inside.startsWith("{") ? { fields: recordKeys(inside) } : null };
  }
  const call = callOf(e);
  if (call && new RegExp(`^(?:${SAME_LIST})$`).test(call.name)) return shapeOfValue(doc, call.args[0], lineNo, depth + 1);
  if (call && /^(?:first|last|first_where)$/.test(call.name)) {
    const list = shapeOfValue(doc, call.args[0], lineNo, depth + 1);
    return list && list.item;
  }
  // map(list, x => {a: …}): a list of those records
  if (call && call.name === "map" && call.args[1] && (m = call.args[1].match(/=>\s*(\{.*)$/)))
    return { fields: LIST, item: { fields: recordKeys(m[1]) } };
  if ((m = e.match(new RegExp(`^([A-Za-z_]\\w*)\\.(?:${SAME_LIST})\\(`)))) return shapeOf(doc, m[1], lineNo, depth + 1);
  if ((m = e.match(/^([A-Za-z_]\w*)\s*\[[^\]]*\]$/))) {
    const list = shapeOf(doc, m[1], lineNo, depth + 1);
    return list && list.item;
  }
  if ((m = e.match(/^([A-Za-z_][\w.]*)$/))) return shapeOfPath(doc, m[1], lineNo, depth + 1);
  return null;
}

/** "name(a, b(c), d)" as { name, args: ["a", "b(c)", "d"] }, when that is the whole expression. */
function callOf(e) {
  const m = e.match(/^([A-Za-z_]\w*)\s*\(/);
  if (!m) return null;
  const args = [];
  let depth = 0;
  let quoted = false;
  let from = m[0].length;
  for (let i = from; i < e.length; i++) {
    const ch = e[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if ("([{".includes(ch)) depth++;
    else if (ch === "," && depth === 0) {
      args.push(e.slice(from, i).trim());
      from = i + 1;
    } else if (")]}".includes(ch)) {
      if (depth === 0) {
        if (ch !== ")" || e.slice(i + 1).trim()) return null;
        args.push(e.slice(from, i).trim());
        return { name: m[1], args };
      }
      depth--;
    }
  }
  return null;
}

/** What a name holds on this line, from the step above that last set it: { fields, item } or null. */
function shapeOf(doc, name, lineNo, depth = 0) {
  if (depth > 6) return null;
  for (let i = Math.min(lineNo, doc.lineCount) - 1; i >= 0; i--) {
    const t = doc.lineAt(i).text;
    let m;
    if ((m = t.match(/^\s*(?:set|input)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/)) && m[1] === name)
      return shapeOfValue(doc, m[2], i, depth);
    if ((m = t.match(/^\s*for each\s+([A-Za-z_]\w*)\s+in\s+(.+?):\s*(#.*)?$/)) && m[1] === name) {
      const list = shapeOfValue(doc, m[2], i, depth);
      return list && list.item;
    }
    if ((m = t.match(/->\s*([A-Za-z_]\w*)\s*:?\s*(#.*)?$/)) && m[1] === name)
      return /^\s*find\s/.test(t) ? { fields: FOUND, item: { fields: OFFER } } : null;
  }
  return null;
}

/** offers.first.title: follow the parts. */
function shapeOfPath(doc, pathText, lineNo, depth = 0) {
  const [base, ...parts] = pathText.split(".");
  let shape = shapeOf(doc, base, lineNo, depth);
  for (const p of parts) {
    if (!shape) return null;
    if (["first", "last", "cheapest"].includes(p)) shape = shape.item || null;
    else if (["results", "priced"].includes(p)) shape = { fields: LIST, item: shape.item };
    else return null;
  }
  return shape;
}

/** The function call the cursor is in: { name, commas } (commas = which value, from 0), or null. */
function callAt(before, known) {
  const stack = [];
  let quoted = false;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
      else if (ch === "{") {
        stack.push({ kind: "text" });
        quoted = false;
      }
      continue;
    }
    if (ch === "#") break;
    if (ch === '"') quoted = true;
    else if (ch === "(") {
      const m = before.slice(0, i).match(/(\.)?([A-Za-z_]\w*)\s*$/);
      stack.push(m && known(m[2]) ? { kind: "call", name: m[2], method: !!m[1], commas: 0 } : { kind: "group" });
    } else if (ch === "[" || ch === "{") stack.push({ kind: "group" });
    else if (ch === ")" || ch === "]") stack.pop();
    else if (ch === "}") {
      const top = stack.pop();
      if (top && top.kind === "text") quoted = true;
    } else if (ch === "," && stack.length && stack[stack.length - 1].kind === "call") stack[stack.length - 1].commas++;
  }
  if (quoted) return null;
  for (let j = stack.length - 1; j >= 0; j--) if (stack[j].kind === "call") return stack[j];
  return null;
}

/** The line and column where a name is first given its value (a define anywhere, else the last set above). */
function whereSet(doc, name, lineNo) {
  const d = defines(doc).get(name);
  if (d) return { line: d.line, column: doc.lineAt(d.line).text.indexOf(name) };
  const sets = (t) =>
    new RegExp(
      `^\\s*(?:input\\s+${name}\\b|set\\s+${name}\\s*=|for each\\s+${name}\\s+in\\b)|->\\s*${name}\\s*:?\\s*(#.*)?$|^\\s*define\\s+\\w+\\s*\\([^)]*\\b${name}\\b`,
    ).test(t);
  const at = (i) => {
    const t = doc.lineAt(i).text;
    const m = t.match(/->\s*/);
    const col = m && t.slice(m.index).includes(name) ? t.indexOf(name, m.index) : t.indexOf(name);
    return { line: i, column: Math.max(col, 0) };
  };
  for (let i = Math.min(lineNo, doc.lineCount - 1); i >= 0; i--) if (sets(doc.lineAt(i).text)) return at(i);
  for (let i = 0; i < doc.lineCount; i++) if (sets(doc.lineAt(i).text)) return at(i);
  return null;
}

function signatureLabel(name, params) {
  return `${name}(${params.join(", ")})`;
}

function tool(name) {
  const [t, a] = name.split(".");
  const found = symbols.tools.find((x) => x.name === t);
  return found ? { tool: found, action: found.actions.find((x) => x.name === a) } : null;
}

/** The CodeMirror template of the web editor ("${name}") as a VS Code snippet ("${1:name}"). */
function snippetOf(template) {
  let n = 0;
  return new vscode.SnippetString(
    template.replace(/\$\{([^}]*)\}/g, (_, inner) => (inner ? `\${${++n}:${inner.replace(/[$}\\]/g, "\\$&")}}` : `\$${++n}`)),
  );
}

function insideBraces(before) {
  // in "…{here" of a string, or outside strings: expressions
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (ch === '"' && before[i - 1] !== "\\") quoted = !quoted;
    else if (quoted && ch === "{") depth++;
    else if (quoted && ch === "}") depth = Math.max(0, depth - 1);
  }
  return { quoted, inBraces: quoted && depth > 0 };
}

function completions(doc, pos) {
  const before = doc.lineAt(pos.line).text.slice(0, pos.character);
  const items = [];
  const { quoted, inBraces } = insideBraces(before);
  if (quoted && !inBraces) return items; // plain text in quotes: nothing to offer

  // at the start of a line: the statements
  if (/^\s*[\p{L}_ ]*$/u.test(before) && !/^\s*(use tool|run skill|use bloc|ask agent|import)\s/.test(before)) {
    for (const s of STATEMENTS) {
      const it = new vscode.CompletionItem(s.label, vscode.CompletionItemKind.Keyword);
      it.detail = s.about;
      it.insertText = snippetOf(s.template);
      it.range = new vscode.Range(pos.line, before.length - before.trimStart().length, pos.line, pos.character);
      it.filterText = s.label;
      items.push(it);
    }
    return items;
  }

  let m;
  // use tool youtube.search with query = …, here
  if ((m = before.match(/^\s*use tool\s+([A-Za-z_]\w*\.[A-Za-z_]\w*)\s+with\s+(.*)$/))) {
    const found = tool(m[1]);
    const given = new Set([...m[2].matchAll(/([A-Za-z_]\w*)\s*=/g)].map((x) => x[1]));
    const afterEquals = /=\s*[^,]*$/.test(m[2]);
    if (found && found.action && !afterEquals) {
      for (const [k, about] of Object.entries(found.action.params)) {
        if (given.has(k)) continue;
        const it = new vscode.CompletionItem(k, vscode.CompletionItemKind.Field);
        it.detail = (found.action.required.includes(k) ? "needed · " : "") + (about || "any value");
        it.insertText = new vscode.SnippetString(`${k} = \${1}`);
        items.push(it);
      }
      return items;
    }
  }
  // use tool here
  if ((m = before.match(/^\s*use tool\s+([\w.]*)$/))) {
    for (const t of symbols.tools)
      for (const a of t.actions) {
        const it = new vscode.CompletionItem(`${t.name}.${a.name}`, vscode.CompletionItemKind.Function);
        it.detail = `${t.title}${t.ready ? "" : " (not ready)"}${a.risky ? " · asks you first" : ""}`;
        it.documentation = new vscode.MarkdownString(toolHelp(t, a));
        const needed = a.required.map((k, i) => `${k} = \${${i + 1}}`).join(", ");
        it.insertText = new vscode.SnippetString(
          `${t.name}.${a.name}${needed ? ` with ${needed}` : ""} -> \${${a.required.length + 1}:result}`,
        );
        it.range = new vscode.Range(pos.line, pos.character - m[1].length, pos.line, pos.character);
        items.push(it);
      }
    return items;
  }
  // run skill / use bloc / import / ask agent here
  if ((m = before.match(/^\s*(run skill|use bloc|import|ask agent)\s+([\w-]*)$/))) {
    const list =
      m[1] === "run skill"
        ? symbols.skills.map((s) => [s.name, s.task, s.variables])
        : m[1] === "ask agent"
          ? symbols.agents.map((a) => [a, "a saved agent", []])
          : symbols.blocs.map((b) => [b, "a bloc", []]);
    for (const [name, about, vars] of list) {
      const it = new vscode.CompletionItem(name, vscode.CompletionItemKind.Module);
      it.detail = about;
      if (m[1] === "run skill" && vars.length)
        it.insertText = new vscode.SnippetString(`${name} with ${vars.map((v, i) => `${v} = \${${i + 1}}`).join(", ")}`);
      items.push(it);
    }
    return items;
  }
  // offers.  offer.  cart.first.  → what it has, then the functions that work on it (x.f(y) is f(x, y))
  if ((m = before.match(/([A-Za-z_][\w.]*)\.(\w*)$/)) && !/^\s*import\s/.test(before)) {
    const shape = shapeOfPath(doc, m[1], pos.line);
    for (const f of (shape && shape.fields) || []) {
      const it = new vscode.CompletionItem(f, vscode.CompletionItemKind.Field);
      it.detail = FOUND.includes(f) && shape.fields === FOUND ? "part of what find gave" : `part of ${m[1]}`;
      it.sortText = `0${f}`;
      items.push(it);
    }
    for (const f of FUNCTIONS) {
      const rest = (SIGNATURES[f.name] || []).slice(1);
      if (!(SIGNATURES[f.name] || []).length) continue;
      const it = new vscode.CompletionItem(f.name, vscode.CompletionItemKind.Method);
      it.detail = `${m[1]}.${f.name}(${rest.join(", ")}) · ${f.about}`;
      it.insertText = new vscode.SnippetString(rest.length ? `${f.name}(\${1})` : f.name);
      it.sortText = `1${f.name}`;
      items.push(it);
    }
    return items;
  }

  // in an expression or {…}: the names above, your functions, the built-in ones and the words
  for (const [name, about] of namesBefore(doc, pos.line)) {
    const it = new vscode.CompletionItem(name, vscode.CompletionItemKind.Variable);
    it.detail = about;
    const shape = shapeOf(doc, name, pos.line);
    if (shape && shape.fields.length) it.documentation = `Has: ${shape.fields.join(", ")}`;
    it.sortText = `0${name}`;
    items.push(it);
  }
  for (const [name, d] of defines(doc)) {
    const it = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
    it.detail = `${signatureLabel(name, d.params)} · your function (line ${d.line + 1})`;
    it.insertText = new vscode.SnippetString(`${name}(${d.params.map((p, i) => `\${${i + 1}:${p}}`).join(", ")})`);
    it.sortText = `1${name}`;
    items.push(it);
  }
  for (const f of FUNCTIONS) {
    const it = new vscode.CompletionItem(f.name, vscode.CompletionItemKind.Function);
    it.detail = `${signatureLabel(f.name, SIGNATURES[f.name] || [])} · ${f.about}`;
    it.insertText = new vscode.SnippetString(`${f.name}(\${1})`);
    it.sortText = `2${f.name}`;
    items.push(it);
  }
  for (const [word, about] of WORDS) {
    const it = new vscode.CompletionItem(word, vscode.CompletionItemKind.Keyword);
    it.detail = about;
    it.sortText = `3${word}`;
    items.push(it);
  }
  return items;
}

// ------------------------------------------------------------------ the values a function takes

function signatureHelp(doc, pos) {
  const before = doc.lineAt(pos.line).text.slice(0, pos.character);
  const mine = defines(doc);
  const call = callAt(before, (name) => mine.has(name) || name in SIGNATURES);
  if (!call) return null;
  const own = mine.get(call.name);
  const params = own ? own.params : SIGNATURES[call.name];
  const fn = FUNCTIONS.find((f) => f.name === call.name);
  const label = signatureLabel(call.name, params);
  const sig = new vscode.SignatureInformation(label, own ? `Your function, line ${own.line + 1}` : fn && fn.about);
  let at = call.name.length + 1;
  sig.parameters = params.map((p) => {
    const info = new vscode.ParameterInformation([at, at + p.length], p.endsWith("?") ? "may be left out" : undefined);
    at += p.length + 2;
    return info;
  });
  const help = new vscode.SignatureHelp();
  help.signatures = [sig];
  help.activeSignature = 0;
  // offers.filter(…): offers is the first value already
  let active = call.commas + (call.method ? 1 : 0);
  const many = params.findIndex((p) => p.includes("..."));
  if (many >= 0 && active > many) active = many;
  help.activeParameter = Math.min(active, Math.max(params.length - 1, 0));
  return help;
}

// ------------------------------------------------------------------ go to where it is set, and the outline

function definition(doc, pos) {
  const range = doc.getWordRangeAtPosition(pos, /[A-Za-z_]\w*/);
  if (!range) return null;
  const word = doc.getText(range);
  const line = doc.lineAt(pos.line).text;
  if (/^\s*use tool\s/.test(line) || FUNCTIONS.some((f) => f.name === word && !defines(doc).has(word))) return null;
  const at = whereSet(doc, word, pos.line);
  return at ? new vscode.Location(doc.uri, new vscode.Position(at.line, at.column)) : null;
}

function outline(doc) {
  const found = [];
  const add = (name, detail, kind, i) => {
    const r = doc.lineAt(i).range;
    found.push(new vscode.DocumentSymbol(name, detail, kind, r, r));
  };
  for (let i = 0; i < doc.lineCount; i++) {
    const t = doc.lineAt(i).text;
    let m;
    if ((m = t.match(/^bloc\s+"([^"]*)"/))) add(m[1] || "bloc", "bloc", vscode.SymbolKind.Module, i);
    else if ((m = t.match(/^when\s+(.+)$/))) add(`when ${m[1].trim()}`, "runs on its own", vscode.SymbolKind.Event, i);
    else if ((m = t.match(/^\s*input\s+([A-Za-z_]\w*)/))) add(m[1], "input", vscode.SymbolKind.Variable, i);
    else if ((m = t.match(/^\s*define\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)))
      add(`${m[1]}(${m[2].trim()})`, "function", vscode.SymbolKind.Function, i);
    else if ((m = t.match(/^\s*agent\s+"([^"]*)"/))) add(m[1], "agent", vscode.SymbolKind.Class, i);
    else if ((m = t.match(/^(for each|repeat|while|try|if)\b(.*?):?\s*$/)))
      add(`${m[1]}${m[2]}`.slice(0, 60), "", vscode.SymbolKind.Struct, i);
  }
  return found;
}

// ------------------------------------------------------------------ hover help

function toolHelp(t, a) {
  const params = Object.entries(a.params)
    .map(([k, v]) => `- \`${k}\`${a.required.includes(k) ? " (needed)" : ""}${v ? `: ${v}` : ""}`)
    .join("\n");
  return [
    `**${t.title}: ${a.name}** — ${a.about}`,
    a.risky ? "\n⚠ Asks you first, every time it runs." : "",
    t.ready ? "" : `\nNot ready: ${t.why}`,
    params ? `\n\nValues:\n${params}` : "",
  ].join("");
}

function hover(doc, pos) {
  const line = doc.lineAt(pos.line).text;
  const toolRange = doc.getWordRangeAtPosition(pos, /[A-Za-z_]\w*\.[A-Za-z_]\w*/);
  if (toolRange && /^\s*use tool\s/.test(line)) {
    const found = tool(doc.getText(toolRange));
    if (found && found.action) return new vscode.Hover(new vscode.MarkdownString(toolHelp(found.tool, found.action)), toolRange);
  }
  const wordRange = doc.getWordRangeAtPosition(pos, /[A-Za-z_]\w*/);
  if (!wordRange) return null;
  const word = doc.getText(wordRange);
  const fn = FUNCTIONS.find((f) => f.name === word);
  if (fn && line.slice(wordRange.end.character).trimStart().startsWith("("))
    return new vscode.Hover(`**${fn.name}()** — ${fn.about}`, wordRange);
  const start = line.trimStart();
  const st = STATEMENTS.slice()
    .sort((a, b) => b.label.length - a.label.length)
    .find((s) => start.startsWith(s.label) && wordRange.start.character < line.length - start.length + s.label.length);
  if (st) return new vscode.Hover(`**${st.label}** — ${st.about}`, wordRange);
  const skill =
    /^\s*run skill\s/.test(line) && symbols.skills.find((s) => s.name === doc.getText(doc.getWordRangeAtPosition(pos, /[\w-]+/)));
  if (skill)
    return new vscode.Hover(`**Skill ${skill.name}** — ${skill.task}\n\nValues: ${skill.variables.join(", ") || "none"}`);
  const own = defines(doc).get(word);
  if (own) return new vscode.Hover(`**${signatureLabel(word, own.params)}** — your function (line ${own.line + 1})`, wordRange);
  const names = namesBefore(doc, pos.line + 1);
  if (names.has(word)) {
    const shape = shapeOf(doc, word, pos.line + 1);
    const has = shape && shape.fields.length ? `\n\nHas: ${shape.fields.map((f) => `\`${f}\``).join(", ")}` : "";
    const each =
      shape && shape.item && shape.item.fields.length
        ? `\n\nEach one has: ${shape.item.fields.map((f) => `\`${f}\``).join(", ")}`
        : "";
    return new vscode.Hover(new vscode.MarkdownString(`**${word}** — ${names.get(word)}${has}${each}`), wordRange);
  }
  return null;
}

// ------------------------------------------------------------------ the extension

function activate(context) {
  output = vscode.window.createOutputChannel("Bloc (Walaa)");
  diagnostics = vscode.languages.createDiagnosticCollection("bloc");
  const selector = { language: "bloc" };
  const typing = () => vscode.workspace.getConfiguration("bloc").get("checkWhileTyping");

  context.subscriptions.push(
    output,
    diagnostics,
    vscode.workspace.onDidOpenTextDocument((d) => check(d)),
    vscode.workspace.onDidChangeTextDocument((e) => typing() && later(e.document)),
    vscode.workspace.onDidSaveTextDocument((d) => {
      check(d);
      if (d.languageId === "bloc") reload(d); // a new bloc or skill name is offered at once
    }),
    vscode.workspace.onDidCloseTextDocument((d) => diagnostics.delete(d.uri)),
    vscode.languages.registerCompletionItemProvider(selector, { provideCompletionItems: completions }, " ", ".", "{", "(", ","),
    vscode.languages.registerHoverProvider(selector, { provideHover: hover }),
    vscode.languages.registerSignatureHelpProvider(selector, { provideSignatureHelp: signatureHelp }, "(", ","),
    vscode.languages.registerDefinitionProvider(selector, { provideDefinition: definition }),
    vscode.languages.registerDocumentSymbolProvider(selector, { provideDocumentSymbols: outline }),
    vscode.languages.registerDocumentFormattingEditProvider(selector, {
      async provideDocumentFormattingEdits(doc) {
        try {
          const r = await ask("format", { text: doc.getText() }, doc);
          if (r.text === doc.getText()) return [];
          const all = new vscode.Range(0, 0, doc.lineCount, 0);
          return [vscode.TextEdit.replace(all, r.text)];
        } catch (err) {
          vscode.window.showWarningMessage(`Bloc: couldn't format (${err.message})`);
          return [];
        }
      },
    }),
    vscode.commands.registerCommand("bloc.check", async () => {
      const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
      if (!doc || doc.languageId !== "bloc") return vscode.window.showInformationMessage("Open a .bloc file first.");
      const r = await check(doc);
      if (!r) return;
      if (r.ok && !r.warnings.length)
        vscode.window.showInformationMessage(`✓ ${r.name || "This bloc"} looks right${r.when ? ` · runs ${r.when}` : ""}`);
      else if (r.ok)
        vscode.window.showWarningMessage(`${r.name || "This bloc"} runs, with ${r.warnings.length} warning(s): see Problems.`);
      else vscode.window.showErrorMessage(`Line ${r.errors[0].line}: ${r.errors[0].message}`);
    }),
    vscode.commands.registerCommand("bloc.reload", () =>
      reload(vscode.window.activeTextEditor && vscode.window.activeTextEditor.document),
    ),
    vscode.commands.registerCommand("bloc.restart", () => {
      stop();
      failedAt = 0;
      const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
      reload(doc).then(() => doc && check(doc));
    }),
    { dispose: stop },
  );

  // Walaa's language changed (a git pull, a new release): start a fresh service, so the checks are today's
  const code = vscode.workspace.createFileSystemWatcher("**/walaa/blocs/*.py");
  let fresh = null;
  const restart = () => {
    clearTimeout(fresh);
    fresh = setTimeout(() => {
      output.appendLine("Walaa's Bloc language changed: starting the service again.");
      stop();
      failedAt = 0;
      const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
      reload(doc).then(() => vscode.workspace.textDocuments.forEach((d) => check(d)));
    }, 1500);
  };
  context.subscriptions.push(code, code.onDidChange(restart), code.onDidCreate(restart));

  const first = vscode.workspace.textDocuments.find((d) => d.languageId === "bloc");
  reload(first).then(() => vscode.workspace.textDocuments.forEach((d) => check(d)));
}

function deactivate() {
  stop();
}

module.exports = { activate, deactivate, snippetOf, namesBefore, shapeOf, shapeOfPath, recordKeys, callAt, whereSet, defines };
