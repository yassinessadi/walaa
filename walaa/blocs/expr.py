"""Expressions of the Bloc language (docs/BLOC.md).

    set total = (price + shipping) * 1.2
    if len(offers) > 3 and not sold:
    tell me "Cheapest: {round(offers.cheapest.price * 0.9)} MAD"
    set names = [first(a), upper(b), "x"]
    set offer = {title: "PS5", price: 300, tags: ["used"]}
    set cheap = filter(offers, o => o.price < 300)
    set titles = offers.map(o => upper(o.title))
    for each n in range(1, 10):

Parsed by hand (no eval): numbers, "text with {expressions}", yes / no, nothing, names,
lists [a, b], records {name: value}, calls f(x), value.f(x) (the same as f(value, x)),
module.f(x) (a function of an imported bloc), small functions x => … and (a, b) => …,
a.b, a[1] (counting from 1), - + * / % ^, comparisons (is, is not, =, ==, !=, >, <, >=, <=,
contains, in, is empty), and, or, not, ( ).

A bare name is the variable with that name; when there's no such variable it is just
that word, so old blocs like `if {word} is hello:` keep working. Inside {braces} a name
must be a variable: a misspelt {name} is an error, caught when the bloc is checked.
"""

import math
import random
import re
from datetime import datetime, timedelta

MAX_LIST = 10_000
MAX_TEXT = 200_000

TOKEN_RE = re.compile(
    r"""
    (?P<space>\s+)
  | (?P<num>\d+(?:\.\d+)?(?![\w]))
  | (?P<str>"(?:\\.|[^"\\])*")
  | (?P<brace>\{)
  | (?P<op>=>|>=|<=|==|!=|[-+*/%^()\[\],.<>=:])
  | (?P<name>[A-Za-z_\u00C0-\uFFFF][\w\u00C0-\uFFFF]*)
""",
    re.VERBOSE,
)
KEYWORDS = {"and", "or", "not", "is", "contains", "in", "empty", "yes", "no", "true", "false", "nothing", "none"}
PATH_RE = re.compile(r"[A-Za-z_]\w*(?:\.\w+)*")


class ExprError(Exception):
    """A mistake in how an expression is written (found before running)."""


def tokens(src: str):
    out, i = [], 0
    while i < len(src):
        if src[i] == "{":  # a {…} part: find its closing brace, outside quotes
            depth, j, quoted = 0, i, False
            while j < len(src):
                ch = src[j]
                if ch == '"' and src[j - 1] != "\\":
                    quoted = not quoted
                elif not quoted and ch == "{":
                    depth += 1
                elif not quoted and ch == "}":
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            if j >= len(src):
                raise ExprError("a “{” isn't closed")
            out.append(("brace", src[i + 1 : j].strip()))
            i = j + 1
            continue
        if src[i] == '"':  # a text: a quote inside one of its {…} parts doesn't end it
            j, depth, inner = i + 1, 0, False
            while j < len(src):
                ch = src[j]
                if ch == "\\":
                    j += 2
                    continue
                if depth and ch == '"':
                    inner = not inner
                elif not inner and ch == "{":
                    depth += 1
                elif not inner and ch == "}" and depth:
                    depth -= 1
                elif ch == '"' and not depth:
                    break
                j += 1
            if j >= len(src):
                raise ExprError("a quote isn't closed")
            out.append(("str", src[i : j + 1]))
            i = j + 1
            continue
        m = TOKEN_RE.match(src, i)
        if not m:
            if src[i] == '"':
                raise ExprError("a quote isn't closed")
            raise ExprError(f"I can't read “{src[i : i + 12]}”")
        kind = m.lastgroup
        text = m.group(kind)
        i = m.end()
        if kind == "space":
            continue
        if kind == "name" and text.lower() in KEYWORDS:
            out.append(("kw", text.lower()))
        else:
            out.append((kind, text))
    return out


class Parser:
    def __init__(self, src, strict=False):
        self.toks, self.i, self.strict = tokens(src), 0, strict

    def peek(self, k=0):
        return self.toks[self.i + k] if self.i + k < len(self.toks) else (None, None)

    def take(self, kind=None, text=None):
        tok = self.peek()
        if tok[0] is None or (kind and tok[0] != kind) or (text and tok[1] != text):
            want = text or kind or "more"
            got = tok[1] if tok[0] else "the end"
            raise ExprError(f"expected “{want}” but found “{got}”")
        self.i += 1
        return tok

    def at(self, kind, *texts):
        tok = self.peek()
        return tok[0] == kind and (not texts or tok[1] in texts)

    def parse(self):
        if not self.toks:
            raise ExprError("a value is missing")
        node = self.or_()
        if self.peek()[0] is not None:
            raise ExprError(f"I didn't expect “{self.peek()[1]}” here")
        return node

    def lambda_ahead(self) -> int:
        """How many tokens the value names of a small function take (x => …, (a, b) => …), or 0."""
        if self.at("name") and self.peek(1) == ("op", "=>"):
            return 1
        if not self.at("op", "("):
            return 0
        if self.peek(1) == ("op", ")"):  # () => …
            return 2 if self.peek(2) == ("op", "=>") else 0
        k = 1
        while self.peek(k)[0] == "name":
            k += 1
            if self.peek(k) == ("op", ","):
                k += 1
            elif self.peek(k) == ("op", ")"):
                return k + 1 if self.peek(k + 1) == ("op", "=>") else 0
            else:
                return 0
        return 0

    def or_(self):
        size = self.lambda_ahead()
        if size:
            params = [t for kind, t in self.toks[self.i : self.i + size] if kind == "name"]
            if len(set(params)) != len(params):
                raise ExprError("a small function has each value name once")
            self.i += size + 1  # the names and "=>"
            return ("fn", params, self.or_())
        node = self.and_()
        while self.at("kw", "or"):
            self.take()
            node = ("or", node, self.and_())
        return node

    def and_(self):
        node = self.not_()
        while self.at("kw", "and"):
            self.take()
            node = ("and", node, self.not_())
        return node

    def not_(self):
        if self.at("kw", "not"):
            self.take()
            return ("not", self.not_())
        return self.compare()

    def compare(self):
        left = self.sum()
        if self.at("kw", "is"):
            self.take()
            negate = False
            if self.at("kw", "not"):
                self.take()
                negate = True
            if self.at("kw", "empty"):
                self.take()
                return ("empty", left, negate)
            return ("cmp", "is not" if negate else "is", left, self.sum())
        if self.at("kw", "not") and self.peek(1) == ("kw", "in"):
            self.take()
            self.take()
            return ("not", ("cmp", "in", left, self.sum()))
        if self.at("kw", "contains", "in"):
            op = self.take()[1]
            return ("cmp", op, left, self.sum())
        if self.at("op", "=", "==", "!=", ">", "<", ">=", "<="):
            op = self.take()[1]
            op = {"=": "is", "==": "is", "!=": "is not"}.get(op, op)
            return ("cmp", op, left, self.sum())
        return left

    def sum(self):
        node = self.term()
        while self.at("op", "+", "-"):
            node = ("bin", self.take()[1], node, self.term())
        return node

    def term(self):
        node = self.power()
        while self.at("op", "*", "/", "%"):
            node = ("bin", self.take()[1], node, self.power())
        return node

    def power(self):
        node = self.unary()
        if self.at("op", "^"):
            self.take()
            return ("bin", "^", node, self.power())  # 2 ^ 3 ^ 2 is 2 ^ 9
        return node

    def unary(self):
        if self.at("op", "-"):
            self.take()
            return ("neg", self.unary())
        if self.at("op", "+"):
            self.take()
            return self.unary()
        return self.postfix(self.primary())

    def postfix(self, node):
        while True:
            if self.at("op", "."):
                self.take()
                kind, text = self.peek()
                if kind not in ("name", "num", "kw"):
                    raise ExprError("expected a name after “.”")
                self.take()
                if self.at("op", "("):  # value.upper(), offers.map(o => o.price), money.total(3)
                    node = ("method", node, text, self.args())
                else:
                    node = ("get", node, text)
            elif self.at("op", "["):
                self.take()
                index = self.or_()
                self.take("op", "]")
                node = ("index", node, index)
            else:
                return node

    def args(self):
        self.take("op", "(")
        args = []
        if not self.at("op", ")"):
            args.append(self.or_())
            while self.at("op", ","):
                self.take()
                args.append(self.or_())
        self.take("op", ")")
        return args

    def primary(self):
        kind, text = self.peek()
        if kind == "num":
            self.take()
            return ("num", float(text) if "." in text else int(text))
        if kind == "str":
            self.take()
            return ("str", text[1:-1].replace('\\"', '"').replace("\\n", "\n"))
        if kind == "brace":
            self.take()
            if PATH_RE.fullmatch(text):
                return ("ref", text)
            entries = record_entries(text)
            if entries is not None:
                return ("record", entries)
            return ("group", Parser(text, strict=True).parse())
        if kind == "kw" and text in ("yes", "true", "no", "false"):
            self.take()
            return ("const", text in ("yes", "true"))
        if kind == "kw" and text in ("nothing", "none"):
            self.take()
            return ("const", None)
        if kind == "name":
            self.take()
            if self.at("op", "("):
                return ("call", text, self.args())
            return ("name", text, self.strict)
        if self.at("op", "("):
            self.take()
            node = self.or_()
            self.take("op", ")")
            return node
        if self.at("op", "["):
            self.take()
            items = []
            if not self.at("op", "]"):
                items.append(self.or_())
                while self.at("op", ","):
                    self.take()
                    if self.at("op", "]"):
                        break  # a comma at the end is fine
                    items.append(self.or_())
            self.take("op", "]")
            return ("list", items)
        raise ExprError(f"I didn't expect “{text}” here" if kind else "a value is missing")


def parse(src: str, strict=False):
    return Parser(src, strict).parse()


def split_top(text: str, sep: str) -> list:
    """Split on a character only where it isn't inside quotes or brackets."""
    parts, depth, quoted, start = [], 0, False, 0
    for i, ch in enumerate(text):
        if ch == '"' and (i == 0 or text[i - 1] != "\\"):
            quoted = not quoted
        elif not quoted and ch in "{([":
            depth += 1
        elif not quoted and ch in "})]":
            depth -= 1
        elif not quoted and depth == 0 and ch == sep:
            parts.append(text[start:i])
            start = i + 1
    parts.append(text[start:])
    return parts


RECORD_KEY = re.compile(r'\s*(?:([A-Za-z_\u00C0-\uFFFF][\w\u00C0-\uFFFF]*)|"((?:\\.|[^"\\])*)")\s*$')


def record_entries(text: str):
    """{title: "PS5", "the price": 300} -> [(key, node)]; None when it isn't a record ({x + 1})."""
    if not text.strip():
        return []  # {} is an empty record
    out = []
    for part in split_top(text, ","):
        if not part.strip():
            continue  # a comma at the end is fine
        bits = split_top(part, ":")
        if len(bits) < 2:
            return None
        key = RECORD_KEY.match(bits[0])
        if not key:
            return None
        out.append((key.group(1) or key.group(2), Parser(":".join(bits[1:]), strict=True).parse()))
    keys = [k for k, _ in out]
    if len(set(keys)) != len(keys):
        raise ExprError("a record has each name once")
    return out


def braces(raw: str):
    """The {…} parts of a text: [(start, end, inside)]."""
    out, i = [], 0
    while True:
        i = raw.find("{", i)
        if i < 0:
            return out
        depth, j, quoted = 0, i, False
        while j < len(raw):
            ch = raw[j]
            if ch == '"' and raw[j - 1] != "\\":
                quoted = not quoted
            elif not quoted and ch == "{":
                depth += 1
            elif not quoted and ch == "}":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        if j >= len(raw):
            return out  # a lone "{" in a text is just a character
        out.append((i, j + 1, raw[i + 1 : j].strip()))
        i = j + 1


def parse_text(raw: str):
    """A text with {…} parts -> [str | node]. Raises ExprError for a bad {…}."""
    parts, last = [], 0
    for start, end, inside in braces(raw):
        if PATH_RE.fullmatch(inside):
            node = ("ref", inside)
        else:
            try:
                node = parse(inside, strict=True)
            except ExprError:
                if ":" in inside or inside.startswith('"') or not inside:
                    continue  # JSON or CSS in a text ({"a": 1}, {color: red}): kept as it is
                raise
        parts.append(raw[last:start])
        parts.append(node)
        last = end
    parts.append(raw[last:])
    return [p for p in parts if p != ""]


def names_in(node, out=None, calls=None):
    """Strict variable names (inside {braces}) and function names an expression uses."""
    out = [] if out is None else out
    calls = [] if calls is None else calls
    if isinstance(node, tuple):
        kind = node[0]
        if kind == "ref":
            out.append(node[1].split(".")[0])
        elif kind == "name" and node[2]:
            out.append(node[1])
        elif kind == "str":
            try:
                for part in parse_text(node[1]):
                    if isinstance(part, tuple):
                        names_in(part, out, calls)
            except ExprError:
                pass
        elif kind == "call":
            calls.append(node[1])
            for a in node[2]:
                names_in(a, out, calls)
        elif kind == "record":
            for _, v in node[1]:
                names_in(v, out, calls)
        elif kind == "fn":  # its own value names are known inside it
            inner, more = names_in(node[2])
            out.extend(n for n in inner if n not in node[1])
            calls.extend(more)
        elif kind == "method":
            base = node[1]
            names_in(base, out, calls)
            if base[0] != "name":  # name.total() may be an imported bloc's: checked when it is imported
                calls.append(node[2])
            for a in node[3]:
                names_in(a, out, calls)
        else:
            for x in node[1:]:
                if isinstance(x, (tuple, list)):
                    names_in(x, out, calls)
    elif isinstance(node, list):
        for x in node:
            names_in(x, out, calls)
    return out, calls


# ====================================================================== built-in functions


def _num(ctx, v, what="it"):
    from walaa.blocs.lang import as_number

    n = as_number(v)
    if n is None:
        raise ctx.error(f"“{ctx.show(v)[:40]}” isn't a number ({what})")
    return n


def _list(ctx, v):
    if isinstance(v, dict) and isinstance(v.get("results"), list):
        return v["results"]
    if isinstance(v, list):
        return v
    if isinstance(v, str):
        items = v.splitlines() if "\n" in v.strip() else v.split(",")
        return [x.strip() for x in items if x.strip()]
    if v is None or v == "":
        return []
    return [v]


def _tidy(n):
    if isinstance(n, float):
        n = round(n, 10)
        if n.is_integer():
            return int(n)
    return n


def _range(ctx, a, b=None, step=1):
    a, b = (1, _num(ctx, a)) if b is None else (_num(ctx, a), _num(ctx, b))
    step = _num(ctx, step) or 1
    count = int((b - a) / step) + 1 if (b - a) * step >= 0 else 0
    if count > MAX_LIST:
        raise ctx.error(f"range makes at most {MAX_LIST} numbers")
    return [_tidy(a + i * step) for i in range(max(0, count))]


def _date(ctx, days=0):
    return (datetime.now() + timedelta(days=_num(ctx, days))).strftime("%Y-%m-%d")


def _price(ctx, text):
    from walaa.find.pages import price_in

    found = price_in(ctx.show(text))
    return _tidy(found[0]) if found else ""


def _split(ctx, text, sep=","):
    return [x.strip() for x in ctx.show(text).split(ctx.show(sep) or ",") if x.strip()]


def _sort(ctx, v, field=None):
    items = list(_list(ctx, v))
    key_of = (lambda x: ctx.attr(x, ctx.show(field))) if field is not None else (lambda x: x)
    from walaa.blocs.lang import as_number

    def key(x):
        k = key_of(x)
        n = as_number(k)
        return (0, n, "") if n is not None else (1, 0, ctx.show(k).lower())

    return sorted(items, key=key)


def _unique(ctx, v):
    seen, out = set(), []
    for x in _list(ctx, v):
        k = ctx.show(x).strip().lower()
        if k not in seen:
            seen.add(k)
            out.append(x)
    return out


def _round(ctx, v, digits=0):
    return _tidy(round(_num(ctx, v), int(_num(ctx, digits))))


def _pick(ctx, v, field):
    return [ctx.attr(x, ctx.show(field)) for x in _list(ctx, v)]


def _where(ctx, v, field, wanted):
    """The items whose field contains the wanted text (or equals the wanted number)."""
    from walaa.blocs.lang import as_number

    out = []
    for x in _list(ctx, v):
        got = ctx.attr(x, ctx.show(field)) if not isinstance(x, str) else x
        if as_number(wanted) is not None and as_number(got) is not None:
            if as_number(got) == as_number(wanted):
                out.append(x)
        elif ctx.show(wanted).lower() in ctx.show(got).lower():
            out.append(x)
    return out


class Function:
    """A small function written in a bloc (o => o.price), with the values it saw where it was made."""

    def __init__(self, params, body, scope):
        self.params, self.body, self.scope = params, body, scope

    def __repr__(self):
        return f"({', '.join(self.params)}) => …"


def _apply(ctx, f, *args):
    return ctx.apply(f, list(args))


def _map(ctx, v, f):
    return [_apply(ctx, f, x) for x in _list(ctx, v)]


def _filter(ctx, v, f):
    return [x for x in _list(ctx, v) if ctx.truthy(_apply(ctx, f, x))]


def _reduce(ctx, v, f, start=None):
    items = _list(ctx, v)
    acc, rest = (start, items) if start is not None else ((items[0], items[1:]) if items else (None, []))
    for x in rest:
        acc = _apply(ctx, f, acc, x)
    return acc


def _sort_by(ctx, v, f):
    from walaa.blocs.lang import as_number

    def key(x):
        k = _apply(ctx, f, x)
        n = as_number(k)
        return (0, n, "") if n is not None else (1, 0, ctx.show(k).lower())

    return sorted(_list(ctx, v), key=key)


def _group_by(ctx, v, f):
    out: dict = {}
    for x in _list(ctx, v):
        out.setdefault(ctx.show(_apply(ctx, f, x)), []).append(x)
    return out


def _first_where(ctx, v, f):
    return next((x for x in _list(ctx, v) if ctx.truthy(_apply(ctx, f, x))), None)


def _record(ctx, v, what="it"):
    if not isinstance(v, dict):
        raise ctx.error(f"“{ctx.show(v)[:40]}” isn't a record ({what})")
    return v


def _slice(ctx, v, start, end=None):
    seq = v if isinstance(v, str) else _list(ctx, v)
    a = int(_num(ctx, start))
    b = len(seq) if end is None else int(_num(ctx, end))
    a = a - 1 if a > 0 else max(0, len(seq) + a)  # counting from 1, like [1]; -2 is the second last
    b = b if b >= 0 else len(seq) + b + 1
    return seq[a:b]


def _index_of(ctx, v, wanted):
    if isinstance(v, str):
        return v.lower().find(ctx.show(wanted).lower()) + 1  # 0: not there
    for i, x in enumerate(_list(ctx, v), 1):
        if ctx.compare("is", x, wanted):
            return i
    return 0


def _flatten(ctx, v):
    out = []
    for x in _list(ctx, v):
        out.extend(x if isinstance(x, list) else [x])
    return out


def _type_of(ctx, v):
    if v is None:
        return "nothing"
    if isinstance(v, bool):
        return "yes/no"
    if isinstance(v, (int, float)):
        return "number"
    if isinstance(v, str):
        return "text"
    if isinstance(v, list):
        return "list"
    if isinstance(v, Function) or (isinstance(v, str) and ctx.is_function(v)):
        return "function"
    return "record"


def _to_json(ctx, v):
    import json

    return json.dumps(v, ensure_ascii=False, default=str)


def _from_json(ctx, text):
    import json

    try:
        return json.loads(ctx.show(text))
    except ValueError as e:
        raise ctx.error(f"that isn't JSON: {e}") from None


def _matches(ctx, text, pattern):
    """Whether a text matches a pattern (a regular expression), on at most 10,000 characters."""
    t, p = ctx.show(text)[:10_000], ctx.show(pattern)
    if len(p) > 200:
        raise ctx.error("a pattern can be at most 200 characters")
    try:
        return re.search(p, t, re.IGNORECASE) is not None
    except re.error as e:
        raise ctx.error(f"that pattern doesn't work: {e}") from None


def _a_date(ctx, v):
    try:
        return datetime.strptime(ctx.show(v).strip()[:10], "%Y-%m-%d")
    except ValueError:
        raise ctx.error(f"“{ctx.show(v)[:20]}” isn't a date like 2026-12-24") from None


def _format(ctx, v, digits=0):
    n = _num(ctx, v)
    d = int(_num(ctx, digits))
    return f"{n:,.{d}f}"


FUNCTIONS = {
    # text
    "len": (1, 1, lambda ctx, v: len(_list(ctx, v)) if not isinstance(v, str) else len(v)),
    "count": (1, 1, lambda ctx, v: len(_list(ctx, v))),
    "upper": (1, 1, lambda ctx, v: ctx.show(v).upper()),
    "lower": (1, 1, lambda ctx, v: ctx.show(v).lower()),
    "trim": (1, 1, lambda ctx, v: ctx.show(v).strip()),
    "replace": (3, 3, lambda ctx, v, a, b: ctx.show(v).replace(ctx.show(a), ctx.show(b))),
    "split": (1, 2, _split),
    "join": (1, 2, lambda ctx, v, sep=", ": ctx.show(sep).join(ctx.show(x) for x in _list(ctx, v))),
    "lines": (1, 1, lambda ctx, v: [x.strip() for x in ctx.show(v).splitlines() if x.strip()]),
    "words": (1, 1, lambda ctx, v: ctx.show(v).split()),
    "starts": (2, 2, lambda ctx, v, p: ctx.show(v).lower().startswith(ctx.show(p).lower())),
    "ends": (2, 2, lambda ctx, v, p: ctx.show(v).lower().endswith(ctx.show(p).lower())),
    "short": (
        2,
        2,
        lambda ctx, v, n: (lambda t, k: t if len(t) <= k else t[: max(0, k - 1)] + "…")(ctx.show(v), int(_num(ctx, n))),
    ),
    "text": (1, 1, lambda ctx, v: ctx.show(v)),
    "number": (1, 1, lambda ctx, v: _tidy(_num(ctx, v))),
    "price": (1, 1, _price),  # the first price in a text: "PS5 – 3 900 DH" -> 3900
    # numbers
    "round": (1, 2, _round),
    "floor": (1, 1, lambda ctx, v: math.floor(_num(ctx, v))),
    "ceil": (1, 1, lambda ctx, v: math.ceil(_num(ctx, v))),
    "abs": (1, 1, lambda ctx, v: _tidy(abs(_num(ctx, v)))),
    "min": (1, 99, lambda ctx, *a: _tidy(min(_num(ctx, x) for x in (_list(ctx, a[0]) if len(a) == 1 else a)))),
    "max": (1, 99, lambda ctx, *a: _tidy(max(_num(ctx, x) for x in (_list(ctx, a[0]) if len(a) == 1 else a)))),
    "sum": (1, 1, lambda ctx, v: _tidy(sum(_num(ctx, x) for x in _list(ctx, v)))),
    "average": (1, 1, lambda ctx, v: _tidy(sum(_num(ctx, x) for x in _list(ctx, v)) / max(1, len(_list(ctx, v))))),
    "random": (2, 2, lambda ctx, a, b: random.randint(int(_num(ctx, a)), int(_num(ctx, b)))),
    # lists
    "list": (0, 99, lambda ctx, *a: list(a)),
    "range": (1, 3, _range),
    "first": (1, 1, lambda ctx, v: (_list(ctx, v) or [""])[0]),
    "last": (1, 1, lambda ctx, v: (_list(ctx, v) or [""])[-1]),
    "take": (2, 2, lambda ctx, v, n: _list(ctx, v)[: max(0, int(_num(ctx, n)))]),
    "skip": (2, 2, lambda ctx, v, n: _list(ctx, v)[max(0, int(_num(ctx, n))) :]),
    "sort": (1, 2, _sort),
    "reverse": (1, 1, lambda ctx, v: list(reversed(_list(ctx, v)))),
    "unique": (1, 1, _unique),
    "pick": (2, 2, _pick),  # pick(offers, "price") -> the prices
    "where": (3, 3, _where),  # where(offers, "title", "slim") -> the offers whose title has "slim"
    "any": (1, 1, lambda ctx, v: random.choice(_list(ctx, v)) if _list(ctx, v) else ""),
    # time
    "today": (0, 1, _date),  # today() 2026-12-21, today(1) tomorrow, today(-7) a week ago
    "now": (0, 0, lambda ctx: datetime.now().strftime("%H:%M")),
    "weekday": (0, 0, lambda ctx: datetime.now().strftime("%A")),
    "hour": (0, 0, lambda ctx: datetime.now().hour),
    "add_days": (2, 2, lambda ctx, d, n: (_a_date(ctx, d) + timedelta(days=_num(ctx, n))).strftime("%Y-%m-%d")),
    "days_between": (2, 2, lambda ctx, a, b: (_a_date(ctx, b) - _a_date(ctx, a)).days),
    # small functions: map(offers, o => o.price), or offers.map(o => o.price)
    "map": (2, 2, _map),
    "filter": (2, 2, _filter),
    "reduce": (2, 3, _reduce),  # reduce(prices, (total, p) => total + p, 0)
    "sort_by": (2, 2, _sort_by),
    "group_by": (2, 2, _group_by),  # a record: each key -> the items with it
    "first_where": (2, 2, _first_where),
    "every": (2, 2, lambda ctx, v, f: all(ctx.truthy(_apply(ctx, f, x)) for x in _list(ctx, v))),
    "some": (2, 2, lambda ctx, v, f: any(ctx.truthy(_apply(ctx, f, x)) for x in _list(ctx, v))),
    "count_where": (2, 2, lambda ctx, v, f: sum(1 for x in _list(ctx, v) if ctx.truthy(_apply(ctx, f, x)))),
    "apply": (1, 10, _apply),  # apply(f, 1, 2): call a function you were given
    # records
    "keys": (1, 1, lambda ctx, r: list(_record(ctx, r))),
    "values": (1, 1, lambda ctx, r: list(_record(ctx, r).values())),
    "has": (2, 2, lambda ctx, r, k: isinstance(r, dict) and ctx.show(k) in r),
    "get": (2, 3, lambda ctx, r, k, default=None: _record(ctx, r).get(ctx.show(k), default)),
    "merge": (2, 10, lambda ctx, *rs: {k: v for r in rs for k, v in _record(ctx, r).items()}),
    "without": (2, 2, lambda ctx, r, k: {a: b for a, b in _record(ctx, r).items() if a != ctx.show(k)}),
    "pairs": (1, 1, lambda ctx, r: [{"key": k, "value": v} for k, v in _record(ctx, r).items()]),
    # more on lists and text
    "slice": (2, 3, _slice),  # slice(items, 2, 4): the 2nd to the 4th
    "index_of": (2, 2, _index_of),  # where it is, from 1 (0: not there)
    "flatten": (1, 1, _flatten),
    "repeat_text": (2, 2, lambda ctx, t, n: ctx.show(t) * max(0, min(int(_num(ctx, n)), 10_000 // max(1, len(ctx.show(t)))))),
    "title": (1, 1, lambda ctx, v: ctx.show(v).title()),
    "matches": (2, 2, _matches),  # matches(phone, "^\\+212")
    "format": (1, 2, _format),  # format(3900.5, 2) -> 3,900.50
    "sqrt": (1, 1, lambda ctx, v: _tidy(math.sqrt(max(0, _num(ctx, v))))),
    "power": (2, 2, lambda ctx, a, b: arith("^", a, b, ctx)),
    # values
    "type_of": (1, 1, _type_of),
    "to_json": (1, 1, _to_json),
    "from_json": (1, 1, _from_json),
    "default": (2, 2, lambda ctx, v, d: d if v in (None, "", [], {}) else v),  # default(name, "friend")
}


# ====================================================================== evaluating


def evaluate(node, ctx):
    kind = node[0]
    if kind in ("num", "const"):
        return node[1]
    if kind == "str":
        return ctx.interp(node[1])
    if kind == "ref":
        return ctx.lookup(node[1])
    if kind == "group":
        return evaluate(node[1], ctx)
    if kind == "name":
        return ctx.var(node[1], node[2])
    if kind == "list":
        return [evaluate(x, ctx) for x in node[1]]
    if kind == "get":
        return ctx.attr(evaluate(node[1], ctx), node[2])
    if kind == "index":
        return ctx.index(evaluate(node[1], ctx), evaluate(node[2], ctx))
    if kind == "neg":
        return _tidy(-_num(ctx, evaluate(node[1], ctx)))
    if kind == "not":
        return not ctx.truthy(evaluate(node[1], ctx))
    if kind == "and":
        return ctx.truthy(evaluate(node[1], ctx)) and ctx.truthy(evaluate(node[2], ctx))
    if kind == "or":
        return ctx.truthy(evaluate(node[1], ctx)) or ctx.truthy(evaluate(node[2], ctx))
    if kind == "empty":
        v = evaluate(node[1], ctx)
        empty = v in (None, "", [], {}) or (isinstance(v, dict) and v.get("results") == [])
        return not empty if node[2] else empty
    if kind == "cmp":
        return ctx.compare(node[1], evaluate(node[2], ctx), evaluate(node[3], ctx))
    if kind == "bin":
        return arith(node[1], evaluate(node[2], ctx), evaluate(node[3], ctx), ctx)
    if kind == "call":
        args = [evaluate(a, ctx) for a in node[2]]
        return ctx.call(node[1], args)
    if kind == "record":
        return {k: evaluate(v, ctx) for k, v in node[1]}
    if kind == "fn":
        return ctx.make_function(node[1], node[2])
    if kind == "method":
        base = node[1]
        args = [evaluate(a, ctx) for a in node[3]]
        if base[0] == "name" and ctx.is_module(base[1]):
            return ctx.call_module(base[1], node[2], args)
        return ctx.call(node[2], [evaluate(base, ctx), *args])
    raise ctx.error(f"I can't work out “{kind}”")


def arith(op, a, b, ctx):
    from walaa.blocs.lang import as_number

    na, nb = as_number(a), as_number(b)
    if op == "+":
        if na is not None and nb is not None:
            return _tidy(na + nb)
        if isinstance(a, list) or isinstance(b, list):
            return _list(ctx, a) + _list(ctx, b)
        out = ctx.show(a) + ctx.show(b)  # text + text joins them
        if len(out) > MAX_TEXT:
            raise ctx.error("that text is too long")
        return out
    if na is None or nb is None:
        bad = a if na is None else b
        raise ctx.error(f"“{ctx.show(bad)[:40]}” isn't a number, so it can't be used with {op}")
    if op == "-":
        return _tidy(na - nb)
    if op == "*":
        return _tidy(na * nb)
    if op == "^":
        if abs(nb) > 1000 or (abs(na) > 1 and abs(nb) * math.log10(abs(na)) > 300):
            raise ctx.error("that number is too big")
        return _tidy(na**nb)
    if nb == 0:
        raise ctx.error("dividing by 0")
    return _tidy(na / nb if op == "/" else na % nb)


def call_builtin(name, args, ctx):
    low, high, fn = FUNCTIONS[name]
    if not low <= len(args) <= high:
        want = f"{low}" if low == high else f"{low} to {high}"
        raise ctx.error(f"{name}() takes {want} value{'s' if high != 1 else ''}, not {len(args)}")
    out = fn(ctx, *args)
    if isinstance(out, list) and len(out) > MAX_LIST:
        raise ctx.error(f"a list can have at most {MAX_LIST} items")
    return out
