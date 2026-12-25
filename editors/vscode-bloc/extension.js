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
const STATEMENTS = KNOWN.statements;
const FUNCTIONS = KNOWN.functions;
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
  // name. → nothing known for sure: let VS Code's words help
  if (/[A-Za-z_]\w*\.\w*$/.test(before)) return items;

  // in an expression or {…}: the names above, and the functions
  for (const [name, about] of namesBefore(doc, pos.line)) {
    const it = new vscode.CompletionItem(name, vscode.CompletionItemKind.Variable);
    it.detail = about;
    items.push(it);
  }
  for (const f of FUNCTIONS) {
    const it = new vscode.CompletionItem(f.name, vscode.CompletionItemKind.Function);
    it.detail = f.about;
    it.insertText = new vscode.SnippetString(`${f.name}(\${1})`);
    items.push(it);
  }
  return items;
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

  const first = vscode.workspace.textDocuments.find((d) => d.languageId === "bloc");
  reload(first).then(() => vscode.workspace.textDocuments.forEach((d) => check(d)));
}

function deactivate() {
  stop();
}

module.exports = { activate, deactivate, snippetOf, namesBefore };
