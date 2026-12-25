"""Connectors: your own tools, made from a web API without writing code.

A connector is one small JSON file in data/connectors/<name>.json that a person can read
and change:

    {
      "version": 2,
      "name": "weather",
      "title": "Weather",
      "about": "Today's weather anywhere, from Open-Meteo (free, no key)",
      "base": "https://api.open-meteo.com/v1",
      "auth": {"type": "none"},
      "actions": [
        {"name": "now", "about": "the weather now at a place",
         "method": "GET", "path": "/forecast", "kind": "read",
         "params": {"latitude": "e.g. 34.02", "longitude": "e.g. -6.83"},
         "required": ["latitude", "longitude"],
         "fixed": {"current": "temperature_2m,wind_speed_10m"}}
      ],
      "on": true
    }

Once saved it is a tool like the built-in ones: `use tool weather.now with latitude = …`
in a bloc, in the editor's list, for agents, Telegram and Claude Desktop.

Each action has a kind: read, create, update, delete or send. Without one it follows the
method (GET reads, POST creates, PUT/PATCH update, DELETE deletes); say "send" for an action
that sends something to people. You can switch each action on or off in Tools.

Version 2 added the kind. A version 1 file is moved over by itself the first time it loads
(its actions get the kind of their method; nothing else changes).

Version 3 added auth "account": the connector uses one of your accounts (Tools → Accounts) and
the permissions it names, so a Google API (Calendar, Drive…) needs no key of its own:
    "auth": {"type": "account", "account": "google",
             "scopes": ["https://www.googleapis.com/auth/calendar.readonly"]}
Only a file that uses it is saved as version 3, so the others still open in an older Walaa.

An action that reads can also answer on the Search page ("search", optional; an older Walaa
ignores it). When your search has one of its words, the rest of the search becomes its value,
and the answer shows as a card above the results ("weather Rabat", "wiki Casablanca"):
    "search": {"words": ["weather", "météo", "طقس"], "value": "name",
               "first": {"use": "places.find", "with": {"name": "{q}"},
                         "take": {"latitude": "results.0.latitude", "place": "results.0.name"}},
               "show": {"title": "Weather in {place}", "text": "…", "image": "{thumbnail.source}",
                        "url": "…", "facts": {"Now": "{current.temperature_2m} °C"},
                        "list": {"from": "items", "item": "{date}: {name}", "max": 5}},
               "titlecase": true, "example": "weather Rabat"}
{name} is the rest of your search ({q}), a value "first" took, or a part of the answer
(results.0.name: the first result's name). A line whose part is missing isn't shown. Only an
action that reads, and isn't risky or switched off, ever answers a search.

Safety, the same rules as every tool:
- An action that isn't GET (it sends, changes or deletes something) is always risky: it
  runs only after your yes, every time. A GET can be marked risky too, never the other way.
- A key (auth "header", "query", "bearer" or "basic", "user:password") is kept in the vault, set in
  Tools; it is never in the file, never shown again and never in an error message. An "account"
  connector holds no key at all: it borrows a short-lived token from your account for each call.
- Only https:// addresses, or http:// on this computer (a local service).
- Nothing is called when you install or save a connector: only when a bloc, an agent,
  Telegram, Claude Desktop or "Try it" on the Tools page uses one of its actions.
"""

import base64
import json
import re
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit

from walaa import DATA, ROOT, __version__
from walaa.tools.registry import ALIAS_RE, KINDS, TOOLS, Action, Tool, ToolError, register

CONNECTORS = DATA / "connectors"
GALLERY = ROOT / "walaa" / "tools" / "gallery"
VERSION = 3
ACCOUNT_VERSION = 3  # the first version with auth "account"
METHOD_KINDS = {"GET": "read", "POST": "create", "PUT": "update", "PATCH": "update", "DELETE": "delete"}

NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,29}$")
ACTION_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
PARAM_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,39}$")
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
AUTH_TYPES = ("none", "header", "query", "bearer", "basic", "account")
LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1", "host.docker.internal")  # the last: this computer, from Docker
MAX_ANSWER = 2_000_000  # bytes read from an answer
TIMEOUT = 20
# Wikimedia and other open APIs ask every client to say what it is and where it comes from:
# a generic name gets a 403. This says it truthfully: Walaa, a personal assistant on this computer.
USER_AGENT = f"Walaa/{__version__} (personal desktop assistant; +http://localhost:4317)"

MINE: set[str] = set()  # the tools in TOOLS that are connectors


class ConnectorError(Exception):
    """The connector file isn't right; the message says what to change."""


# ------------------------------------------------------------------ checking a connector


def check(spec) -> dict:
    """The connector, cleaned, or ConnectorError saying what is wrong (one thing at a time)."""
    if not isinstance(spec, dict):
        raise ConnectorError('A connector is a JSON object: { "name": …, "base": …, "actions": [ … ] }')
    version = spec.get("version", 1)
    if not isinstance(version, int) or version > VERSION:
        raise ConnectorError(f"This connector was made for a newer Walaa (file version {version}): update Walaa first")
    name = str(spec.get("name") or "").strip()
    if not NAME_RE.match(name):
        raise ConnectorError("Name: 2 to 30 small letters, digits or _, starting with a letter (like my_shop)")
    if name in TOOLS and name not in MINE:
        raise ConnectorError(f"“{name}” is a built-in tool's name: choose another one")
    title = str(spec.get("title") or name).strip()[:60]
    about = str(spec.get("about") or "").strip()[:300]
    base = str(spec.get("base") or "").strip().rstrip("/")
    parts = urlsplit(base)
    if parts.scheme == "http" and parts.hostname in LOCAL_HOSTS:
        pass  # a service on this computer
    elif parts.scheme != "https" or not parts.hostname:
        raise ConnectorError("Address: it must start with https:// (or http://localhost for a service on this computer)")
    if parts.query or parts.fragment or parts.username:
        raise ConnectorError("Address: just the start of the API (https://api.example.com/v1), without ?, # or a password")

    auth = spec.get("auth") or {"type": "none"}
    if not isinstance(auth, dict) or auth.get("type", "none") not in AUTH_TYPES:
        raise ConnectorError(f"Key: the type is one of {', '.join(AUTH_TYPES)}")
    kind = auth.get("type", "none")
    clean_auth = {"type": kind}
    if kind in ("header", "query"):
        field = str(auth.get("name") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_\-]{1,60}", field):
            raise ConnectorError("Key: say the header or the ?name the API wants the key in (like X-Api-Key or api_key)")
        clean_auth["name"] = field
    if kind == "account":
        from walaa.core import connections

        try:
            p = connections.provider(str(auth.get("account") or "google"))
        except connections.AccountError as err:
            raise ConnectorError(f"Key: {err}") from None
        scopes = auth.get("scopes") or []
        least = 1 if p.builtin else 0  # some services sign in with no permission at all (GitHub's public data)
        if not isinstance(scopes, list) or not least <= len(scopes) <= 10:
            raise ConnectorError(f"Key: say which {p.title} permissions it needs (“scopes”, {least} to 10)")
        for sc in scopes:
            if not isinstance(sc, str) or not p.valid.fullmatch(sc):
                like = f" (like {next(iter(p.known))})" if p.known else ""
                raise ConnectorError(f"Key: “{sc}” isn't a {p.title} permission{like}")
        clean_auth.update(account=p.name, scopes=list(dict.fromkeys(scopes)))
    elif kind != "none":
        clean_auth["label"] = str(auth.get("label") or "API key").strip()[:60]
        clean_auth["help"] = str(auth.get("help") or "").strip()[:300]
        if auth.get("optional") is True:  # it works without the key too (the key only adds to it)
            clean_auth["optional"] = True
        if any(k in auth for k in ("value", "key", "token", "secret")):
            raise ConnectorError("Key: don't put the key itself in the file. Paste it in Tools: it is kept encrypted")

    actions = spec.get("actions")
    if not isinstance(actions, list) or not actions:
        raise ConnectorError("Actions: a connector needs at least one action")
    if len(actions) > 40:
        raise ConnectorError("Actions: at most 40")
    clean_actions, seen = [], set()
    for i, a in enumerate(actions, 1):
        if not isinstance(a, dict):
            raise ConnectorError(f"Action {i}: an object with a name, a method and a path")
        an = str(a.get("name") or "").strip()
        if not ACTION_RE.match(an):
            raise ConnectorError(f"Action {i}: its name is small letters, digits or _ (like search)")
        if an in seen:
            raise ConnectorError(f"Action {an}: two actions have this name")
        seen.add(an)
        method = str(a.get("method") or "GET").upper()
        if method not in METHODS:
            raise ConnectorError(f"Action {an}: the method is one of {', '.join(METHODS)}")
        path = str(a.get("path") or "").strip()
        if not path.startswith("/") or "://" in path or ".." in path or "?" in path or "#" in path:
            raise ConnectorError(f"Action {an}: the path starts with / and stays on the API (like /search or /items/{{id}})")
        params = a.get("params") or {}
        if not isinstance(params, dict):
            raise ConnectorError(f"Action {an}: params are value name → what it is")
        params = {str(k): str(v or "")[:200] for k, v in params.items()}
        for p in params:
            if not PARAM_RE.match(p):
                raise ConnectorError(f"Action {an}: “{p}” isn't a value name (letters, digits and _)")
        for p in re.findall(r"\{([^}]*)\}", path):
            if p not in params:
                raise ConnectorError(f"Action {an}: the path uses {{{p}}}, so add {p} to its values")
        required = [str(r) for r in (a.get("required") or [])]
        for r in required:
            if r not in params:
                raise ConnectorError(f"Action {an}: {r} is needed but isn't one of its values")
        for p in re.findall(r"\{([^}]*)\}", path):
            if p not in required:
                required.append(p)  # a value in the path is always needed
        fixed = a.get("fixed") or {}
        if not isinstance(fixed, dict) or any(not PARAM_RE.match(str(k)) for k in fixed):
            raise ConnectorError(f"Action {an}: fixed values are name → value")
        fixed = {str(k): v for k, v in fixed.items() if isinstance(v, str | int | float | bool)}
        options = a.get("options") or {}
        if not isinstance(options, dict) or any(k not in params or not isinstance(v, list) for k, v in options.items()):
            raise ConnectorError(f"Action {an}: options are value name → a list of the words it takes")
        options = {k: [str(x)[:100] for x in v if isinstance(x, str | int | float)][:100] for k, v in options.items() if v}
        kind = str(a.get("kind") or METHOD_KINDS[method]).strip().lower()
        if kind not in KINDS:
            raise ConnectorError(f"Action {an}: its kind is one of {', '.join(KINDS)}")
        hint = check_search(an, a.get("search"), params, method == "GET" and kind == "read" and not a.get("risky"))
        alias = str(a.get("alias") or "").strip().lower()
        if alias and not ALIAS_RE.match(alias):
            raise ConnectorError(f"Action {an}: its alias (a short name for /tool) is 1 to 20 small letters, digits, - or _")
        clean_actions.append(
            {
                "name": an,
                "about": str(a.get("about") or an).strip()[:200],
                "method": method,
                "path": path,
                "params": params,
                "required": required,
                "fixed": fixed,
                **({"options": options} if options else {}),
                "kind": kind,
                # anything that isn't a GET, or says it deletes or sends, always asks you first
                "risky": method != "GET" or kind in ("delete", "send") or bool(a.get("risky")),
                # "live": false: Try it waits for the button, never calls as you type (for APIs that ask that)
                **({"live": False} if a.get("live") is False else {}),
                **({"search": hint} if hint else {}),
                # the value your country goes in when none is given (Settings → Other), "all" for worldwide
                **({"country": a["country"]} if isinstance(a.get("country"), str) and a["country"] in params else {}),
                # the fields Claude gets back by default ({name: "path"}); blocs always get the whole answer
                **({"short": clean_short(an, a["short"])} if a.get("short") else {}),
                # a short name for Telegram's /tool: /tool wiki Casablanca
                **({"alias": alias} if alias else {}),
            }
        )
    icon = str(spec.get("icon") or "").strip().lower()
    if icon and not re.fullmatch(r"[a-z0-9]{1,40}", icon):
        raise ConnectorError("Icon: a logo's short name, like github (see Tools → a tool → Icon)")
    return {
        "version": ACCOUNT_VERSION if clean_auth["type"] == "account" else 2,
        "name": name,
        "title": title,
        "about": about,
        "base": base,
        "auth": clean_auth,
        "actions": clean_actions,
        "on": spec.get("on", True) is not False,
        **({"icon": icon} if icon else {}),
        **({"from": str(spec["from"])[:40]} if spec.get("from") else {}),
    }


TEMPLATE = re.compile(r"\{([A-Za-z0-9_.\-]{1,80})\}")
SHOW_LINES = ("title", "text", "image", "url")


def _template(an: str, where: str, v) -> str:
    if not isinstance(v, str) or len(v) > 300:
        raise ConnectorError(f"Action {an}: search → {where} is a line of text (at most 300 letters)")
    return v


def check_search(an: str, hint, params: dict, reads: bool) -> dict | None:
    """An action's "search" (how it answers on the Search page), cleaned; None when it has none."""
    if hint in (None, {}, ""):
        return None
    if not reads:
        raise ConnectorError(f"Action {an}: only an action that reads (a GET, not risky) can answer a search")
    if not isinstance(hint, dict):
        raise ConnectorError(f"Action {an}: search is an object with its words and what to show")
    words = hint.get("words")
    if not isinstance(words, list) or not 1 <= len(words) <= 20:
        raise ConnectorError(f"Action {an}: search → words is a list of 1 to 20 words (like weather, météo)")
    words = [" ".join(str(w).lower().split())[:40] for w in words if str(w).strip()]
    value = str(hint.get("value") or "")
    if value and value not in params:
        raise ConnectorError(f"Action {an}: search → value is one of its values ({', '.join(params) or 'it has none'})")
    out: dict = {"words": list(dict.fromkeys(words)), **({"value": value} if value else {})}
    first = hint.get("first")
    if first:
        use = str((first or {}).get("use") or "") if isinstance(first, dict) else ""
        if not re.fullmatch(r"[a-z][a-z0-9_]{1,29}\.[a-z][a-z0-9_]{0,39}", use):
            raise ConnectorError(f"Action {an}: search → first → use is a tool and its action, like places.find")
        given, take = first.get("with") or {}, first.get("take") or {}
        if not isinstance(given, dict) or not isinstance(take, dict) or not take:
            raise ConnectorError(f"Action {an}: search → first needs “with” (its values) and “take” (what to keep)")
        out["first"] = {
            "use": use,
            "with": {str(k)[:40]: _template(an, f"first → with → {k}", v) for k, v in list(given.items())[:10]},
            "take": {str(k)[:40]: _template(an, f"first → take → {k}", v) for k, v in list(take.items())[:10]},
        }
    show = hint.get("show") or {}
    if not isinstance(show, dict):
        raise ConnectorError(f"Action {an}: search → show says what the card shows (title, text, facts…)")
    clean_show: dict = {k: _template(an, f"show → {k}", show[k]) for k in SHOW_LINES if show.get(k)}
    facts = show.get("facts") or {}
    if not isinstance(facts, dict) or len(facts) > 12:
        raise ConnectorError(f"Action {an}: search → show → facts is at most 12 “label”: “{{value}}” lines")
    if facts:
        clean_show["facts"] = {str(k)[:40]: _template(an, f"facts → {k}", v) for k, v in facts.items()}
    listed = show.get("list")
    if listed:
        if not isinstance(listed, dict) or not listed.get("item"):
            raise ConnectorError(f"Action {an}: search → show → list needs “item”, the line for each one")
        clean_show["list"] = {
            "from": str(listed.get("from") or "")[:80],
            "item": _template(an, "list → item", listed["item"]),
            "max": max(1, min(int(listed.get("max") or 5), 20)) if str(listed.get("max", 5)).isdigit() else 5,
        }
    if not clean_show:
        raise ConnectorError(f"Action {an}: search → show needs at least a title or a text")
    out["show"] = clean_show
    if hint.get("titlecase"):
        out["titlecase"] = True
    example = " ".join(str(hint.get("example") or "").split())[:60]
    if example:
        out["example"] = example  # shown on the Search page: "weather Rabat"
    return out


# ------------------------------------------------------------------ calling an action


def clean_short(an: str, short) -> dict:
    if not isinstance(short, dict) or not short or len(short) > 30:
        raise ConnectorError(f"Action {an}: short is name → path in the answer (at most 30)")
    out = {}
    for k, v in short.items():
        if not PARAM_RE.match(str(k)) or not isinstance(v, str) or not re.fullmatch(r"[\w.-]{1,120}", v):
            raise ConnectorError(f"Action {an}: short “{k}” should be a name → a path like content_urls.desktop.page")
        out[str(k)] = v
    return out


WMO = {
    0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "light freezing drizzle", 57: "freezing drizzle",
    61: "light rain", 63: "rain", 65: "heavy rain", 66: "light freezing rain", 67: "freezing rain",
    71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers",
    82: "violent showers", 85: "light snow showers", 86: "snow showers", 95: "thunderstorm",
    96: "thunderstorm with light hail", 99: "thunderstorm with hail",
}  # fmt: skip


def with_weather_words(x):
    """Open-Meteo's weather_code (a number) gets its words next to it: weather = "clear sky"."""
    if isinstance(x, dict):
        for k, v in list(x.items()):
            with_weather_words(v)
            if k == "weather_code" and "weather" not in x:
                if isinstance(v, int):
                    x["weather"] = WMO.get(v, f"code {v}")
                elif isinstance(v, list):
                    x["weather"] = [WMO.get(c, f"code {c}") if isinstance(c, int) else None for c in v]
    elif isinstance(x, list):
        for v in x:
            with_weather_words(v)
    return x


def key_name(name: str) -> str:
    return f"connector:{name}"


def request_of(spec: dict, action: dict, values: dict, secret: str | None) -> dict:
    """The request an action makes: method, url, query, body, headers, and "shown", the
    address as you may see it (a key in the address is shown as •••, never its value)."""
    values = {k: v for k, v in values.items() if v not in (None, "")}
    country = action.get("country")  # the value that takes your country (Settings → Other) when none is given
    if country:
        if str(values.get(country, "")).strip().lower() in ("all", "world", "*", "any"):
            values.pop(country)  # worldwide, on purpose
        elif country not in values:
            from walaa.core import settings

            if mine := settings.load()["ui"].get("country"):
                values[country] = mine
    path = action["path"]
    for p in re.findall(r"\{([^}]*)\}", path):
        path = path.replace("{" + p + "}", quote(str(values.pop(p, "")), safe=""))
    data = {**action.get("fixed", {}), **values}
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    query: dict = {}
    auth = spec["auth"]
    if auth["type"] == "header":
        headers[auth["name"]] = secret or ""
    elif auth["type"] in ("bearer", "account"):
        headers["Authorization"] = f"Bearer {secret or ''}"
    elif auth["type"] == "basic":  # the key is "user:password" (WooCommerce: consumer key:consumer secret)
        headers["Authorization"] = "Basic " + base64.b64encode((secret or "").encode("utf-8")).decode("ascii")
    elif auth["type"] == "query":
        query[auth["name"]] = secret or ""
    method = action["method"]
    if method in ("GET", "DELETE"):
        query.update({k: str(v) for k, v in data.items()})
        body = None
    else:
        body = data
    url = spec["base"] + path
    shown_query = {k: ("•••" if auth["type"] == "query" and k == auth["name"] else v) for k, v in query.items()}
    shown = url + ("?" + urlencode(shown_query) if shown_query else "")
    return {"method": method, "url": url, "query": query, "body": body, "headers": headers, "shown": shown}


def call_api(spec: dict, action: dict, values: dict):
    import httpx

    from walaa.core import vault

    auth = spec["auth"]
    secret = None
    if auth["type"] == "account":
        from walaa.core import connections

        try:
            secret = connections.access_token(auth["account"], auth["scopes"])
        except connections.AccountError as err:
            raise ToolError(f"{spec['title']}: {err}") from None
    elif auth["type"] != "none":
        secret = vault.get(key_name(spec["name"]))
        if not secret:
            raise ToolError(f"{spec['title']} needs its {auth.get('label', 'key')}: paste it in Tools")
    req = request_of(spec, action, values, secret)
    method, url, query, body, headers = req["method"], req["url"], req["query"], req["body"], req["headers"]
    try:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=False) as client:
            with client.stream(method, url, params=query or None, json=body, headers=headers) as r:
                raw = b""
                for chunk in r.iter_bytes():
                    raw += chunk
                    if len(raw) > MAX_ANSWER:
                        raise ToolError(f"{spec['title']} answered with more than 2 MB: ask for less")
                status, kind = r.status_code, r.headers.get("content-type", "")
    except httpx.HTTPError as err:
        # the error names the host, never the address with a key in it
        raise ToolError(f"couldn't reach {urlsplit(url).hostname}: {type(err).__name__}") from None
    text = raw.decode("utf-8", errors="replace")
    if status == 401 and auth["type"] == "account":
        from walaa.core import connections

        connections.forget_token(auth["account"])
    if status >= 400:
        raise ToolError(f"{spec['title']} said {status}: {text[:300].strip() or 'no details'}")
    if "json" in kind or text[:1] in "[{":
        try:
            return with_weather_words(json.loads(text))
        except ValueError:
            pass
    return text[:20_000]


# ------------------------------------------------------------------ files and the tool list


def path_of(name: str) -> Path:
    if not NAME_RE.match(name or ""):
        raise ConnectorError("No such connector")
    return CONNECTORS / f"{name}.json"


def status_of(spec: dict):
    """Ready when it is on, and (for an "account" connector) when the account allowed what it needs."""

    def status() -> tuple[bool, str]:
        if not spec.get("on", True):
            return False, "it is turned off in Tools"
        if spec["auth"]["type"] == "account":
            from walaa.core import connections

            return connections.has(spec["auth"]["account"], spec["auth"]["scopes"])
        if spec["auth"]["type"] != "none" and not spec["auth"].get("optional"):
            from walaa.core import vault

            if not vault.info(key_name(spec["name"])):
                return False, f"it needs its {spec['auth'].get('label', 'API key')}: paste it in Tools → {spec['title']}"
        return True, ""

    return status


def to_tool(spec: dict) -> Tool:
    tool = Tool(
        spec["name"],
        spec["title"],
        spec["about"] or f"Your connector to {urlsplit(spec['base']).hostname}",
        status_of(spec),
        key=None
        if spec["auth"]["type"] in ("none", "account")
        else {
            "name": key_name(spec["name"]),
            "label": spec["auth"].get("label", "API key"),
            "help": spec["auth"].get("help", ""),
            "optional": bool(spec["auth"].get("optional")),
        },
    )
    if spec["auth"]["type"] == "account":
        tool.account = (spec["auth"]["account"], tuple(spec["auth"]["scopes"]))
    from walaa.core import icons

    # its logo: the one its file names, or the brand with its name (github, shopify…)
    tool.icon = spec.get("icon") or (spec["name"] if icons.brand(spec["name"]) else "")
    for a in spec["actions"]:
        tool.add(
            Action(
                a["name"],
                a["about"],
                a["params"],
                lambda values, a=a: call_api(spec, a, values),
                tuple(a["required"]),
                a["risky"],
                preview=lambda values, a=a: request_of(spec, a, values, None)["shown"],
                kind=a.get("kind", ""),
                options=a.get("options") or {},
                search=a.get("search"),
                live=a["method"] == "GET" and not a["risky"] and a.get("live", True),
                short=(lambda result, a=a: shorten(a["short"], result)) if a.get("short") else None,
                alias=a.get("alias", ""),
            )
        )
    return tool


SHORT_TEXT = 1500  # a long text (a release's notes) is cut here in the short answer


def shorten(fields: dict, result):
    """The answer with only the fields that matter, {name: "path.in.answer"}; a list (or a
    {"results": […]}-like answer under "items" = path) is shortened item by item."""

    def get(x, path):
        for part in path.split("."):
            if isinstance(x, list) and part.isdigit():
                x = x[int(part)] if int(part) < len(x) else None
            elif isinstance(x, dict):
                x = x.get(part)
            else:
                return None
        return x[:SHORT_TEXT] + "…" if isinstance(x, str) and len(x) > SHORT_TEXT else x

    fields = dict(fields)
    items = fields.pop("items", "")
    one = lambda x: {k: v for k, v in ((k, get(x, p)) for k, p in fields.items()) if v not in (None, "")}  # noqa: E731
    if items:
        result = get(result, items) if isinstance(result, dict) else result
    return [one(x) for x in result] if isinstance(result, list) else one(result) if isinstance(result, dict) else result


def load_all() -> list[dict]:
    """Every connector file, checked. A broken file is listed with what's wrong, not loaded."""
    out = []
    if not CONNECTORS.is_dir():
        return out
    for f in sorted(CONNECTORS.glob("*.json")):
        try:
            spec = json.loads(f.read_text(encoding="utf-8"))
            if spec.get("name") != f.stem:
                raise ConnectorError(f"the file is {f.name} but its name says “{spec.get('name')}”")
            clean = check(spec)
            if spec.get("version", 1) < clean["version"]:
                from walaa.core.store import write_json

                write_json(f, clean)  # moved over to the new version, once
            out.append({"ok": True, **with_gallery_search(clean)})
        except (ValueError, ConnectorError) as err:
            out.append({"ok": False, "name": f.stem, "title": f.stem, "error": str(err)})
    return out


def reload() -> list[dict]:
    """Put the connectors in the tool list again (after one is saved, changed or deleted)."""
    for name in list(MINE):
        TOOLS.pop(name, None)
    MINE.clear()
    found = load_all()
    for spec in found:
        if spec["ok"] and spec["name"] not in TOOLS:
            register(to_tool(spec))
            MINE.add(spec["name"])
    return found


def save(spec: dict) -> dict:
    clean = check(spec)
    from walaa.core.store import write_json

    write_json(path_of(clean["name"]), clean)
    reload()
    return clean


def set_on(name: str, on: bool) -> dict:
    p = path_of(name)
    if not p.is_file():
        raise ConnectorError("No such connector")
    spec = json.loads(p.read_text(encoding="utf-8"))
    spec["on"] = bool(on)
    return save(spec)


def delete(name: str) -> bool:
    """To the trash (its key stays in the vault until you remove it, so restoring works)."""
    from walaa.core.store import to_trash

    p = path_of(name)
    if not p.is_file():
        return False
    to_trash(p, "connector", name)
    reload()
    return True


# ------------------------------------------------------------------ the gallery


def gallery() -> list[dict]:
    """Ready connectors you can install with one click (walaa/tools/gallery/*.json)."""
    from walaa.core import icons

    installed = {c["name"] for c in load_all()}
    out = []
    for f in sorted(GALLERY.glob("*.json")):
        raw = json.loads(f.read_text(encoding="utf-8"))
        spec = check(raw)
        spec["category"] = str(raw.get("category") or "More")  # its shelf in the store
        spec["installed"] = spec["name"] in installed
        spec["needsKey"] = spec["auth"]["type"] not in ("none", "account")
        spec["account"] = spec["auth"].get("account", "")
        logo = icons.brand(spec.get("icon") or spec["name"])
        spec["logo"] = {"kind": "brand", **logo} if logo else None
        out.append(spec)
    return out


def with_gallery_search(spec: dict) -> dict:
    """A connector installed from the gallery before its actions could answer a search gets the
    gallery's "search" for the actions that have none (only in memory: its file stays yours)."""
    f = GALLERY / f"{spec['name']}.json"
    if spec.get("from") != "gallery" or not f.is_file():
        return spec
    try:
        gallery_actions = {a["name"]: a for a in check(json.loads(f.read_text(encoding="utf-8")))["actions"]}
    except (ValueError, ConnectorError):
        return spec
    theirs = {n: a.get("search") for n, a in gallery_actions.items()}
    actions = [
        {**a, "search": theirs[a["name"]]}
        if not a.get("search") and theirs.get(a["name"]) and a["params"].keys() >= set(_needs(theirs[a["name"]]))
        else a
        for a in spec["actions"]
    ]
    for a in actions:  # and the gallery's "your country" value (Maps: countrycodes) and short answer
        theirs_a = gallery_actions.get(a["name"]) or {}
        if theirs_a.get("country") and not a.get("country") and theirs_a["country"] in a["params"]:
            a["country"] = theirs_a["country"]
        if theirs_a.get("short") and not a.get("short") and theirs_a.get("path") == a.get("path"):
            a["short"] = theirs_a["short"]
    return {**spec, "actions": actions}


def _needs(hint: dict) -> list:
    return [hint["value"]] if hint.get("value") else []


def install(name: str) -> dict:
    f = GALLERY / f"{name}.json"
    if not NAME_RE.match(name or "") or not f.is_file():
        raise ConnectorError("No such connector in the gallery")
    spec = json.loads(f.read_text(encoding="utf-8"))
    if path_of(name).exists():
        raise ConnectorError(f"“{name}” is installed already")
    return save({**spec, "from": "gallery"})


# ------------------------------------------------------------------ from an OpenAPI (Swagger) file

MAX_SPEC = 5_000_000
OPENAPI_METHODS = ("get", "post", "put", "patch", "delete")


def _snake(text: str, limit: int) -> str:
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", str(text or ""))
    s = re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")
    if s and not s[0].isalpha():
        s = "a_" + s
    return s[:limit].rstrip("_")


def parse_document(text: str) -> dict:
    """An OpenAPI file as JSON, or YAML when PyYAML happens to be installed."""
    text = (text or "").strip()
    try:
        doc = json.loads(text)
    except ValueError:
        try:
            import yaml  # optional: not a Walaa dependency
        except ImportError:
            raise ConnectorError("That isn't JSON. Paste the OpenAPI file as JSON (most API docs offer openapi.json)") from None
        try:
            doc = yaml.safe_load(text)
        except yaml.YAMLError as err:
            raise ConnectorError(f"That YAML can't be read: {str(err)[:120]}") from None
    if not isinstance(doc, dict) or not (doc.get("openapi") or doc.get("swagger")):
        raise ConnectorError("That isn't an OpenAPI or Swagger file (it has no “openapi” or “swagger” line)")
    return doc


def fetch_document(url: str) -> str:
    """Download an OpenAPI file: a public https:// address, or http:// on this computer (a company's own API)."""
    import httpx

    parts = urlsplit(url)
    local = parts.scheme == "http" and parts.hostname in LOCAL_HOSTS
    if not local:
        from walaa.find.websearch import public_url

        if parts.scheme != "https" or not public_url(url):
            raise ConnectorError("The address must be a public https:// one (or http://localhost for your own API)")
    try:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=False, headers={"User-Agent": USER_AGENT}) as client:
            with client.stream("GET", url) as r:
                raw = b""
                for chunk in r.iter_bytes():
                    raw += chunk
                    if len(raw) > MAX_SPEC:
                        raise ConnectorError("That file is bigger than 5 MB")
                if r.status_code >= 300:
                    raise ConnectorError(f"{parts.hostname} answered {r.status_code}")
    except httpx.HTTPError as err:
        raise ConnectorError(f"couldn't reach {parts.hostname}: {type(err).__name__}") from None
    return raw.decode("utf-8", errors="replace")


def _ref(doc: dict, item):
    """Follow one local $ref (#/components/schemas/Order)."""
    seen = 0
    while isinstance(item, dict) and isinstance(item.get("$ref"), str) and item["$ref"].startswith("#/") and seen < 10:
        node = doc
        for part in item["$ref"][2:].split("/"):
            node = node.get(part.replace("~1", "/").replace("~0", "~"), {}) if isinstance(node, dict) else {}
        item, seen = node, seen + 1
    return item if isinstance(item, dict) else {}


def google_scopes(scheme: dict) -> list:
    """The Google permissions an OAuth 2 scheme lists, when it signs in at Google (at most 10)."""
    from walaa.core import connections

    out = []
    for flow in (scheme.get("flows") or {}).values() if "flows" in scheme else [scheme]:
        if not isinstance(flow, dict) or "accounts.google.com" not in str(flow.get("authorizationUrl") or ""):
            continue
        out += [sc for sc in flow.get("scopes") or {} if connections.GOOGLE.valid.fullmatch(str(sc))]
    return list(dict.fromkeys(out))[:10]


def from_openapi(doc: dict, source: str = "") -> dict:
    """A draft connector from an OpenAPI 3 or Swagger 2 file: {"spec", "notes"}. Nothing is saved or called."""
    notes = []
    info = doc.get("info") or {}
    title = str(info.get("title") or "My API").strip()[:60]
    if doc.get("swagger"):
        host = doc.get("host") or urlsplit(source).netloc
        scheme = (doc.get("schemes") or ["https"])[0]
        base = f"{scheme}://{host}{doc.get('basePath') or ''}" if host else ""
    else:
        servers = [s.get("url", "") for s in doc.get("servers") or [] if isinstance(s, dict)]
        base = servers[0] if servers else ""
        if base.startswith("/") and source:
            p = urlsplit(source)
            base = f"{p.scheme}://{p.netloc}{base}"
        if len(servers) > 1:
            notes.append(
                f"It lists {len(servers)} servers; this uses the first ({base}). Change the address if you need another."
            )
        # {region} and other server variables: their default value
        first = (doc.get("servers") or [{}])[0]
        for var, v in ((first.get("variables") if isinstance(first, dict) else None) or {}).items():
            base = base.replace("{" + var + "}", str((v or {}).get("default", "")))
    base = base.rstrip("/")

    schemes = (doc.get("components") or {}).get("securitySchemes") or doc.get("securityDefinitions") or {}
    auth = {"type": "none"}
    for s in (_ref(doc, v) for v in schemes.values()):
        kind, where = s.get("type"), s.get("in")
        if kind == "apiKey" and where in ("header", "query"):
            auth = {"type": where, "name": str(s.get("name") or "X-Api-Key"), "label": f"{title} API key"}
        elif kind == "http" and str(s.get("scheme", "")).lower() in ("bearer", "basic"):
            auth = {
                "type": str(s["scheme"]).lower(),
                "label": f"{title} {'token' if s['scheme'].lower() == 'bearer' else 'user:password'}",
            }
        elif kind == "oauth2" and google_scopes(s):
            auth = {"type": "account", "account": "google", "scopes": google_scopes(s)}
            notes.append(
                "It signs in with Google: it uses your Google account (Tools → Accounts). Keep only the permissions you need."
            )
        elif kind in ("oauth2", "openIdConnect"):
            auth = {"type": "bearer", "label": f"{title} access token"}
            notes.append("It signs in with OAuth: paste an access token as its key (Walaa doesn't do that sign-in for you).")
        else:
            continue
        break

    actions, names, skipped = [], set(), 0
    for path, item in (doc.get("paths") or {}).items():
        item = _ref(doc, item)
        shared = [_ref(doc, p) for p in item.get("parameters") or []]
        for method in OPENAPI_METHODS:
            op = item.get(method)
            if not isinstance(op, dict):
                continue
            if len(actions) >= 40:
                skipped += 1
                continue
            name = _snake(op.get("operationId") or f"{method} {path.replace('{', 'by ').replace('}', '')}", 40) or method
            while name in names:
                name = f"{name[:36]}_{len(names)}"
            names.add(name)
            params, required, options = {}, [], {}
            for p in shared + [_ref(doc, p) for p in op.get("parameters") or []]:
                pname, where = str(p.get("name") or ""), p.get("in")
                if where not in ("path", "query") or not PARAM_RE.match(pname):
                    if where == "body":  # Swagger 2 puts the body here
                        for k, v in (_ref(doc, p.get("schema") or {}).get("properties") or {}).items():
                            if PARAM_RE.match(k):
                                params[k] = str(_ref(doc, v).get("description") or "")[:200]
                    continue
                params[pname] = str(p.get("description") or "")[:200]
                enum = _ref(doc, p.get("schema") or {}).get("enum") or p.get("enum")
                if isinstance(enum, list) and enum:
                    options[pname] = [str(x) for x in enum]
                if p.get("required") or where == "path":
                    required.append(pname)
            body = ((op.get("requestBody") and _ref(doc, op["requestBody"]).get("content")) or {}).get("application/json") or {}
            schema = _ref(doc, body.get("schema") or {})
            for k, v in (schema.get("properties") or {}).items():
                if PARAM_RE.match(k):
                    params.setdefault(k, str(_ref(doc, v).get("description") or "")[:200])
                    if isinstance(_ref(doc, v).get("enum"), list) and _ref(doc, v)["enum"]:
                        options[k] = [str(x) for x in _ref(doc, v)["enum"]]
                    if k in (schema.get("required") or []):
                        required.append(k)
            for p in re.findall(r"\{([^}]*)\}", path):
                if p not in params:
                    params[p] = ""
            actions.append(
                {
                    "name": name,
                    "about": str(op.get("summary") or op.get("description") or name).strip().split("\n")[0][:200],
                    "method": method.upper(),
                    "path": path if path.startswith("/") else "/" + path,
                    "params": params,
                    "required": list(dict.fromkeys(required)),
                    **({"options": options} if options else {}),
                    "kind": METHOD_KINDS[method.upper()],
                }
            )
    if skipped:
        notes.append(f"A connector has at most 40 actions: {skipped} more were left out. Delete the ones you don't need.")
    if not actions:
        raise ConnectorError("That file has no paths (actions) to make a connector from")
    notes.append(
        "Check each action's kind: say “send” for one that sends something to people. Nothing is saved until you press Save."
    )
    spec = {
        "version": ACCOUNT_VERSION if auth["type"] == "account" else 2,
        "name": _snake(title, 30) if NAME_RE.match(_snake(title, 30) or "") else "my_api",
        "title": title,
        "about": str(info.get("description") or "").strip().split("\n")[0][:300],
        "base": base or "https://",
        "auth": auth,
        "actions": actions,
    }
    return {"spec": spec, "notes": notes}
