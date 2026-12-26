"""A bloc as a graph of nodes, for the visual editor, and back to text.

The bloc text stays the program: the editor shows it as nodes and writes it back as text,
so a bloc made in the editor can still be read and changed by hand, and every bloc ever
written opens in the editor. Only where the nodes sit on the screen is kept on the side,
in data/blocs/<name>.layout.json.

The graph:
- a "start" node holds the bloc's name, about, inputs and "when";
- each other line is a node; its exact text is kept, so nothing is lost on the way back;
- edges join a node's handle to the next node: "next" (then do), "body" (the lines inside
  an if / for each / try…), "else" (the else if / else of an if), "fails" (if it fails);
- "define" nodes (functions) start chains of their own; "agent" nodes carry their goal,
  tools and steps as fields;
- comments are kept as notes on the node below them, blank lines as "" notes, and a comment
  at the end of a line as the node's "after", so the text written back has the same lines.
"""

import hashlib
import json
import re

from walaa.blocs import lang
from walaa.blocs.lang import (
    AGENT_LINES,
    BLOCK_PATTERNS,
    NAME_RE,
    PATTERNS,
    VAR,
    BlocError,
    check,
    nest,
    split_outside,
    strip_comment,
)

INDENT = "  "
HEADER = ("bloc", "about", "when", "input", "use service")
# Which handles each kind of node has (besides "next", which every node has but these).
BODY = {"if", "else if", "else", "for each", "repeat", "while", "try", "if it fails", "define"}
NO_NEXT = {"else if", "else", "if it fails", "define"}  # where the line after comes from the head
HANDLES = {"next", "body", "else", "fails"}
MAX_NODES = 2000


class GraphError(Exception):
    def __init__(self, node, message):
        super().__init__(message)
        self.node, self.message = node, message


def kind_of(text: str) -> str:
    for kind, pattern in BLOCK_PATTERNS:
        if re.fullmatch(pattern, text, re.IGNORECASE):
            return kind
    for kind, pattern in PATTERNS:
        if re.fullmatch(pattern, text, re.IGNORECASE):
            return kind
    return "line"  # not understood: kept as written, the check says what's wrong


def unquote(src: str) -> str:
    src = (src or "").strip()
    if len(src) >= 2 and src[0] == '"' and src[-1] == '"':
        return src[1:-1].replace('\\"', '"')
    return src


def quote(text: str) -> str:
    return '"' + str(text or "").replace("\\", "").replace('"', "'").replace("\n", " ").strip() + '"'


# ---------------------------------------------------------------------- text -> graph


def read_lines(text: str):
    """Code lines as nest() wants them, the comments and blank lines above each one ("" is a
    blank line), and the comment at the end of a line."""
    items, notes, pending, after = [], {}, [], {}
    lines = text.replace("\r\n", "\n").split("\n")
    if lines and lines[-1] == "":
        lines.pop()  # the newline that ends the last line
    for n, raw in enumerate(lines, 1):
        raw = raw.replace("\t", "    ")
        code = strip_comment(raw).rstrip()
        comment = raw[len(code) :].strip()
        if not code.strip():
            pending.append(comment)
            continue
        if comment:
            after[n] = raw[len(code) :].rstrip()  # with the spaces before it
        if pending:
            notes[n], pending = pending, []
        items.append((n, len(code) - len(code.lstrip(" ")), code.strip()))
    return items, notes, pending, after


def tool_fields(text: str) -> dict | None:
    m = re.fullmatch(r"use\s+tool\s+(\w+)\.(\w+)(?:\s+with\s+(.+?))?(?:\s*->\s*(" + VAR + r"))?", text, re.IGNORECASE)
    if not m:
        return None
    values = []
    for part in split_outside(m.group(3) or "", r","):
        k = re.fullmatch(r"(" + VAR + r")\s*=\s*(.+)", part)
        if k:
            values.append([k.group(1), k.group(2).strip()])
        elif part:
            return None  # something the form can't show: the line is edited as text
    return {"tool": m.group(1).lower(), "action": m.group(2).lower(), "values": values, "into": m.group(4) or ""}


def agent_fields(text: str, children, notes) -> dict:
    m = re.fullmatch(r"agent\s+(.+?)(?:\s*->\s*(" + VAR + r"))?\s*:", text, re.IGNORECASE)
    fields = {
        "name": unquote(m.group(1)) if m else "",
        "into": (m.group(2) if m else "") or "",
        "goal": "",
        "can": [],
        "max": "",
        "model": "",
    }
    extra, order = [], []
    for cn, ctext, _ in children:
        extra += notes.get(cn, [])
        for kind, pattern in AGENT_LINES:
            g = re.fullmatch(pattern, ctext, re.IGNORECASE)
            if not g:
                continue
            key = "max" if kind == "max steps" else kind  # its name in the fields
            if key not in order:
                order.append(key)
            if kind == "goal":
                fields["goal"] = unquote(g.group(1))
            elif kind == "can":
                fields["can"] += [" ".join(t.lower().split()) for t in split_outside(g.group(1), r",") if t]
            elif kind == "model":
                fields["model"] = " ".join(x for x in g.groups() if x)  # "local qwen2.5:7b"
            else:
                fields["max"] = g.group(1)
            break
        else:
            fields.setdefault("lines", []).append(ctext)  # kept as written; the check explains it
    if order != [k for k in AGENT_ORDER if k in order]:
        fields["order"] = order  # not the usual order: written back as it was
    return fields, extra


AGENT_ORDER = ("goal", "can", "model", "max")
HEADER_ORDER = ("bloc", "about", "use service", "input", "when")


def graph_of(text: str) -> dict:
    """Bloc text -> {"nodes", "edges"}. Raises BlocError only when the indentation is broken."""
    items, notes, tail, after = read_lines(text)
    tree, _ = nest(items)
    nodes, edges = [], []
    owner = {}  # line number in this text -> the node it became (to follow a run of this text)
    start = {
        "id": "start",
        "kind": "start",
        "fields": {"name": "", "about": "", "when": "", "inputs": []},
        "note": [],
    }
    nodes.append(start)

    def add(kind, text, note, fields=None):
        node = {"id": f"n{len(nodes)}", "kind": kind, "text": text, "note": note}
        if fields is not None:
            node["fields"] = fields
        nodes.append(node)
        if len(nodes) > MAX_NODES:
            raise BlocError(0, f"the editor shows at most {MAX_NODES} lines")
        return node

    def link(source, handle, target):
        edges.append({"id": f"e{len(edges)}", "source": source["id"], "sourceHandle": handle, "target": target["id"]})

    header = []  # the start lines' kinds, in the file's order
    functions = []  # functions (define) still waiting for the line after them

    def chain(branch, top=False):
        """A list of lines -> the first node of its chain (and links the rest)."""
        first = prev = head = None  # head: the if / try whose else / if it fails comes next
        for n, text, children in branch:
            kind = kind_of(text)
            note = notes.get(n, [])
            if top and kind in HEADER:
                owner[n] = "start"
                if kind not in header:
                    header.append(kind)
                f = start["fields"]
                start["note"] += note + ([after[n]] if n in after else [])
                m = re.fullmatch(dict(PATTERNS)[kind], text, re.IGNORECASE)
                if kind == "bloc":
                    f["name"] = unquote(m.group(1))
                elif kind == "about":
                    f["about"] = unquote(m.group(1))
                elif kind == "when":
                    f["when"] = m.group(1).strip()
                elif kind == "use service":
                    f.setdefault("services", []).append(m.group(1))
                else:
                    rest = text[m.end(1) :].strip()  # the default, and its "one of" choices when it has them
                    f["inputs"].append([m.group(1), rest[1:].strip() if rest.startswith("=") else rest])
                continue
            if kind == "agent":
                fields, more = agent_fields(text, children, notes)
                more += [after[cn] for cn, _, _ in children if cn in after]
                node = add("agent", text, note + more, fields)
                owner.update({cn: node["id"] for cn, _, _ in children})
                children = []
            else:
                fields = tool_fields(text) if kind == "use tool" else None
                node = add(kind, text, note, fields)
            owner[n] = node["id"]
            if n in after:
                node["after"] = after[n]
            if top and kind != "define":
                for fn in functions:
                    fn["before"] = node["id"]  # written back above this line, where it was
                functions.clear()
            if children:
                link(node, "body", chain(children))
            if kind in ("else if", "else") and head is not None and head["kind"] in ("if", "else if"):
                link(head, "else", node)
                head = node
                continue
            if kind == "if it fails" and head is not None and head["kind"] == "try":
                link(head, "fails", node)
                head = None
                continue
            if kind == "define":
                if top:
                    functions.append(node)
                    head = None
                    continue  # a chain of its own
            if prev is not None:
                link(prev, "next", node)
            else:
                first = node
            prev = node
            head = node if kind in ("if", "try") else None
        return first

    first = chain(tree, top=True)
    if first is not None:
        link(start, "next", first)
    if header != [k for k in HEADER_ORDER if k in header]:
        start["fields"]["order"] = header  # not the usual order: written back as it was
    if header and len(items) > len(header) and not any(not c for v in notes.values() for c in v):
        start["fields"]["spacing"] = "none"  # no blank line anywhere: none is added either
    return {"version": 1, "nodes": nodes, "edges": edges, "endNote": tail, "lineNodes": {str(k): v for k, v in owner.items()}}


# ---------------------------------------------------------------------- graph -> text


def header_lines(f: dict) -> list:
    out = {k: [] for k in HEADER_ORDER}
    if (f.get("name") or "").strip():
        out["bloc"].append(f"bloc {quote(f['name'])}")
    if (f.get("about") or "").strip():
        out["about"].append(f"about {quote(f['about'])}")
    for name in f.get("services") or []:
        name = str(name or "").strip()
        if name:
            if not re.fullmatch(VAR, name):
                raise GraphError("start", f"a service's name is one word, like pictures (not “{name}”)")
            out["use service"].append(f"use service {name}")
    for pair in f.get("inputs") or []:
        name, default = (list(pair) + ["", ""])[:2]
        name = str(name or "").strip()
        if not name:
            continue
        if not re.fullmatch(VAR, name):
            raise GraphError("start", f"an input name is one word, like price_limit (not “{name}”)")
        default = str(default or "").strip()
        if default.startswith(":"):  # a kind: input save: yes/no = no
            out["input"].append(f"input {name}{default}")
        elif re.match(r"(one\s+of|about)\s", default, re.IGNORECASE):  # no default: the first choice
            out["input"].append(f"input {name} {default}")
        else:
            out["input"].append(f"input {name} = {default}" if default else f"input {name}")
    when = " ".join(str(f.get("when") or "").split())
    if when:
        out["when"].append(f"when {when}")
    kept = [k for k in f.get("order") or [] if k in out]  # the file's order, when it had its own
    return [line for k in dict.fromkeys(kept + list(HEADER_ORDER)) for line in out[k]]


def line_of(node: dict) -> str:
    """The line a node writes. Nodes with fields (from the editor's forms) are written from them."""
    kind, f = node.get("kind"), node.get("fields")
    if kind == "use tool" and isinstance(f, dict) and f.get("tool") and f.get("action"):
        if not re.fullmatch(r"\w+", str(f["tool"])) or not re.fullmatch(r"\w+", str(f["action"])):
            raise GraphError(node["id"], "choose a tool and an action")
        values = []
        for pair in f.get("values") or []:
            k, v = (list(pair) + ["", ""])[:2]
            k, v = str(k or "").strip(), " ".join(str(v or "").split())
            if not k and not v:
                continue
            if not re.fullmatch(VAR, k) or not v:
                raise GraphError(node["id"], f"each value is a name and what it is (check “{k or v}”)")
            values.append(f"{k} = {v}")
        line = f"use tool {f['tool']}.{f['action']}"
        if values:
            line += " with " + ", ".join(values)
        into = str(f.get("into") or "").strip()
        if into:
            if not re.fullmatch(VAR, into):
                raise GraphError(node["id"], f"“{into}” isn't a name for the result: one word, like videos")
            line += f" -> {into}"
        return line
    # one line; the spaces inside it stay (a message's "  {r.about}" is the user's)
    text = re.sub(r"\s*\n\s*", " ", str(node.get("text") or "")).strip()
    if not text:
        raise GraphError(node["id"], "this node is empty: write what it does, or delete it")
    return text


def agent_lines(node: dict) -> list:
    f = node.get("fields") or {}
    name = (f.get("name") or "").strip()
    if not name:
        raise GraphError(node["id"], "give the agent a name, like “researcher”")
    into = (f.get("into") or "").strip()
    if into and not re.fullmatch(VAR, into):
        raise GraphError(node["id"], f"“{into}” isn't a name for the answer: one word, like answer")
    head = f"agent {quote(name)}" + (f" -> {into}" if into else "") + ":"
    part = {}
    if (f.get("goal") or "").strip():
        part["goal"] = f"goal {quote(f['goal'])}"
    can = [" ".join(str(t).lower().split()) for t in f.get("can") or [] if str(t).strip()]
    if can:
        part["can"] = "can " + ", ".join(dict.fromkeys(can))
    model = " ".join(str(f.get("model") or "").split())
    if model:
        part["model"] = f"model {model}"
    if str(f.get("max") or "").strip():
        part["max"] = f"max steps {int(f['max']) if str(f['max']).strip().isdigit() else f['max']}"
    kept = [k for k in f.get("order") or [] if k in AGENT_ORDER]  # the file's order, when it had its own
    body = [part[k] for k in dict.fromkeys(kept + list(AGENT_ORDER)) if k in part]
    body += [str(x) for x in f.get("lines") or []]
    if not body:
        raise GraphError(node["id"], "the agent needs a goal and the tools it can use")
    return [head] + [INDENT + b for b in body]


def note_line(c) -> str:
    """A note as the line it writes: "" stays a blank line, anything else is a comment."""
    c = str(c or "").rstrip()
    if not c.strip():
        return ""
    return c if c.lstrip().startswith("#") else "# " + c


def with_after(line: str, node: dict) -> str:
    after = str(node.get("after") or "").rstrip()
    if not after.strip():
        return line
    if after[0] in " \t" and after.lstrip().startswith("#"):
        return line + after  # as it was written
    after = after.strip()
    return f"{line}  {after if after.startswith('#') else '# ' + after}"


def code_of(graph: dict, line_nodes: list | None = None) -> str:
    """{"nodes", "edges"} -> bloc text. Raises GraphError (with the node) when the graph isn't a program.
    line_nodes, when given, gets the id of the node that wrote each line (to show a check error on it)."""
    nodes = graph.get("nodes") or []
    if len(nodes) > MAX_NODES:
        raise GraphError(None, f"the editor shows at most {MAX_NODES} lines")
    by_id = {}
    for n in nodes:
        if not isinstance(n, dict) or not isinstance(n.get("id"), str):
            raise GraphError(None, "a node has no id")
        if n["id"] in by_id:
            raise GraphError(n["id"], "two nodes have the same id")
        by_id[n["id"]] = n
        if (
            n["id"] != "start"
            and n.get("kind") not in ("agent", "start")
            and not (n.get("kind") == "use tool" and n.get("fields"))
        ):
            n["kind"] = kind_of(" ".join(str(n.get("text") or "").split()))  # the text says what it is
    start = by_id.get("start")
    if start is None:
        raise GraphError(None, "the start node is missing")
    out_of, into = {}, {}
    for e in graph.get("edges") or []:
        s, t, h = e.get("source"), e.get("target"), e.get("sourceHandle") or "next"
        if s not in by_id or t not in by_id:
            continue  # an edge to a deleted node
        if h not in HANDLES:
            raise GraphError(s, f"unknown connection “{h}”")
        if t == "start":
            raise GraphError(s, "nothing connects into Start")
        if (s, h) in out_of:
            raise GraphError(s, "one connection goes out of each dot: remove the extra one")
        if t in into:
            raise GraphError(t, "this node has two arrows coming in: a step follows one step only")
        out_of[(s, h)], into[t] = t, s
        kind = by_id[s].get("kind")
        allowed = (
            {"next"}
            | ({"body"} if kind in BODY else set())
            | ({"else"} if kind in ("if", "else if") else set())
            | ({"fails"} if kind == "try" else set())
        )
        if kind in NO_NEXT:
            allowed.discard("next")
        if h not in allowed:
            raise GraphError(s, f"a “{kind}” node has no “{h}” connection")
        tkind = by_id[t].get("kind")
        if h == "else" and tkind not in ("else if", "else"):
            raise GraphError(t, "the else of an “if” goes to an “else if” or “else” node")
        if h == "fails" and tkind != "if it fails":
            raise GraphError(t, "the “if it fails” connection goes to an “if it fails” node")
        if tkind in ("else if", "else") and h != "else":
            raise GraphError(t, f"an “{tkind}” node hangs from the else of an “if”")
        if tkind == "if it fails" and h != "fails":
            raise GraphError(t, "an “if it fails” node hangs from a “try”")
        if tkind == "define":
            raise GraphError(t, "a function (define) starts on its own: nothing connects into it")

    seen = set()
    # A graph read from text keeps its blank lines; one made in the editor gets the usual ones.
    spaced = not any(not str(c or "").strip() for n in nodes for c in n.get("note") or [])
    spaced = spaced and (start or {}).get("fields", {}).get("spacing") != "none"

    above = {}  # line -> the functions written above it (where they were in the file)
    for n in nodes:
        if n.get("kind") == "define" and n.get("before") in by_id:
            above.setdefault(n["before"], []).append(n["id"])

    def walk(node_id, depth, main=False):
        lines = []
        while node_id is not None:
            for fn in above.pop(node_id, []) if main else []:
                if fn not in seen:
                    lines += walk(fn, 0)
            if node_id in seen:
                raise GraphError(node_id, "these steps go round in a circle: use repeat, while or for each to loop")
            seen.add(node_id)
            node = by_id[node_id]
            pad = INDENT * depth
            mine = [note_line(c) for c in node.get("note") or []]
            code = agent_lines(node) if node.get("kind") == "agent" else [line_of(node)]
            mine += [with_after(code[0], node)] + code[1:]
            lines += [(pad + x if x else "", node_id) for x in mine]
            body = out_of.get((node_id, "body"))
            if node.get("kind") in BODY:
                if body is None:
                    raise GraphError(node_id, "connect at least one step inside (the “do” dot)")
                lines += walk(body, depth + 1)
            elif body is not None:
                raise GraphError(node_id, "only if, for each, repeat, while, try and define have steps inside")
            branch = out_of.get((node_id, "else")) or out_of.get((node_id, "fails"))
            if branch is not None:
                lines += walk(branch, depth)
            node_id = out_of.get((node_id, "next"))
        return lines

    text = [(note_line(c), "start") for c in start.get("note") or []]
    text += [(x, "start") for x in header_lines(start.get("fields") or {})]
    first = out_of.get(("start", "next"))
    body = walk(first, 0, main=True) if first else []
    seen.add("start")
    for n in nodes:  # functions: chains of their own, after the main steps
        if n.get("kind") == "define" and n["id"] not in seen:
            body += ([("", None)] if spaced else []) + walk(n["id"], 0)
    left = [n["id"] for n in nodes if n["id"] not in seen]
    if left:
        raise GraphError(left[0], "this step isn't connected: join it to the steps above, or delete it")
    if text and body and spaced:
        text.append(("", None))
    text += body
    text += [(note_line(c), None) for c in graph.get("endNote") or []]
    while text and not text[-1][0]:
        text.pop()
    if line_nodes is not None:
        line_nodes[:] = [owner for _, owner in text]
    return "\n".join(x for x, _ in text) + "\n"


def check_graph(graph: dict) -> dict:
    """The text the graph writes and what the bloc checker says about it."""
    owners = []
    try:
        code = code_of(graph, owners)
    except GraphError as err:
        return {
            "ok": False,
            "code": None,
            "check": None,
            "node": err.node,
            "error": err.message,
            "kinds": {},
            "lines": {},
            "lineNodes": [],
        }
    result = check(code)
    node = None
    for e in result["errors"]:
        if 1 <= e.get("line", 0) <= len(owners):
            node = owners[e["line"] - 1]
            break
    kinds = {n["id"]: n.get("kind") for n in graph.get("nodes") or [] if isinstance(n, dict)}
    # the line each tool node writes, for "edit as text"
    lines = {n["id"]: line_of(n) for n in graph.get("nodes") or [] if isinstance(n, dict) and n.get("kind") == "use tool"}
    return {
        "ok": result["ok"],
        "code": code,
        "check": result,
        "node": node,
        "error": None,
        "kinds": kinds,
        "lines": lines,
        "lineNodes": owners,  # the node that wrote each line: line n is lineNodes[n - 1]
    }


# ---------------------------------------------------------------------- where the nodes sit


def layout_path(name: str):
    if not NAME_RE.match(name or ""):
        raise BlocError(0, "a bloc name uses lowercase letters, digits and dashes")
    return lang.BLOCS / f"{name}.layout.json"  # read each time: tests point it elsewhere


def text_hash(text: str) -> str:
    return hashlib.sha256(text.replace("\r\n", "\n").encode("utf-8")).hexdigest()[:16]


def save_layout(name: str, code: str, graph: dict) -> None:
    positions = {}
    for n in graph.get("nodes") or []:
        p = n.get("position") if isinstance(n, dict) else None
        if isinstance(p, dict) and all(isinstance(p.get(k), (int, float)) for k in ("x", "y")):
            positions[n["id"]] = [round(p["x"]), round(p["y"])]
    path = layout_path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"version": 1, "hash": text_hash(code), "positions": positions}), encoding="utf-8")
    tmp.replace(path)


def load_layout(name: str, text: str) -> dict:
    """Saved positions, only if the bloc wasn't changed by hand since (else the ids moved)."""
    try:
        data = json.loads(layout_path(name).read_text(encoding="utf-8"))
    except (OSError, ValueError, BlocError):
        return {}
    if not isinstance(data, dict) or data.get("hash") != text_hash(text):
        return {}
    return {k: v for k, v in (data.get("positions") or {}).items() if isinstance(v, list) and len(v) == 2}


def delete_layout(name: str) -> None:
    try:
        layout_path(name).unlink(missing_ok=True)
    except (OSError, BlocError):
        pass


def open_bloc(text: str, name: str | None = None) -> dict:
    """The graph of a bloc, with saved positions when there are any (the editor places the rest)."""
    graph = graph_of(text)
    positions = load_layout(name, text) if name else {}
    for n in graph["nodes"]:
        if n["id"] in positions:
            x, y = positions[n["id"]]
            n["position"] = {"x": x, "y": y}
    graph["check"] = check(text)
    return graph
