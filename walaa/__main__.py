"""Walaa command line.

python -m walaa server
python -m walaa stop           (stops this data folder's server, only it)
python -m walaa list
python -m walaa skill data/recordings/first.json data/recordings/second.json --name new-order [--no-ai]
python -m walaa run new-order -v customer_name="Karim B." -v amount_mad=990
python -m walaa schedule add new-order --cron "0 9 * * 1-5" -v customer_name="Karim B."
python -m walaa schedule list | remove <id>
python -m walaa approvals [list] | approve <id> | skip <id> | stop <id>
python -m walaa mcp            (started by Claude Desktop, not by hand)
"""

import argparse
import json
import sys

from walaa import RECORDINGS, ROOT, SKILLS

# Exit codes of "run": 0 done, 1 stopped, 2 failed, 3 waiting for you.
EXIT_CODES = {"done": 0, "dry-run": 0, "tested": 0, "shown": 0, "stopped": 1, "failed": 2, "waiting": 3}


def cmd_list(_args):
    recs = sorted(RECORDINGS.glob("*.json"))
    print(f"Recordings ({len(recs)})")
    for f in recs:
        r = json.loads(f.read_text(encoding="utf-8"))
        print(f"  data/recordings/{f.name}  ·  {r.get('task')}  ·  {len(r['steps'])} steps")
    skills = []
    for f in sorted(SKILLS.glob("*/skill.json")):
        skills.append(json.loads(f.read_text(encoding="utf-8")))
    print(f"\nSkills ({len(skills)})")
    for s in skills:
        print(f"  {s['name']}  ·  {s['task']}  ·  {len(s['steps'])} steps, {len(s['variables'])} variables")


def parse_vars(parser, items) -> dict:
    values = {}
    for item in items:
        if "=" not in item:
            parser.error(f'-v needs NAME=VALUE, got "{item}"')
        k, v = item.split("=", 1)
        values[k] = v
    return values


def server_running() -> bool:
    import urllib.request

    try:
        with urllib.request.urlopen("http://127.0.0.1:4317/health", timeout=0.5) as r:
            return r.status == 200
    except OSError:
        return False


def stop_server(wait_s: float = 15.0) -> str:
    """Stop the Walaa server of this data folder, and only it: the process that holds data/server.lock
    (core/lock.py writes its id there). Returns what happened, in a line."""
    import os
    import signal
    import time

    from walaa import DATA
    from walaa.core.lock import AlreadyRunning, DataLock

    lock = DataLock(DATA / "server.lock")
    try:
        lock.acquire()
    except AlreadyRunning:
        pid = lock.owner()
    else:
        lock.release()
        return "Walaa isn't running."
    if not pid.isdigit():
        return "Walaa is running, but its process id isn't readable: close its window to stop it."
    os.kill(int(pid), signal.SIGTERM)
    end = time.monotonic() + wait_s
    while time.monotonic() < end:
        try:
            lock.acquire()
        except AlreadyRunning:
            time.sleep(0.3)
            continue
        lock.release()
        return f"Walaa stopped (process {pid})."
    return f"Walaa (process {pid}) didn't stop in {wait_s:g} s: close its window."


def cmd_schedule(parser, args):
    from walaa.skills import schedules

    if args.schedule_command == "add":
        try:
            entry = schedules.add(args.skill, args.cron, parse_vars(parser, args.var), not args.show, args.wait, args.in_chrome)
        except schedules.ScheduleError as err:
            raise SystemExit(f"✗ {err}")
        print(f'✓ Scheduled "{entry["skill"]}" at "{entry["cron"]}" · id {entry["id"]}')
        print(f"  Next run: {schedules.next_run(entry['cron']):%a %d %b %Y %H:%M}")
        print(f"  If a step needs your OK, it waits up to {entry['waitMinutes']} min for: python -m walaa approvals")
        if entry.get("inChrome"):
            print("  It runs in your Chrome: keep Chrome open, with the Walaa extension.")
        if not server_running():
            print("  ! The Walaa server isn't running. Schedules only run while it is: python -m walaa server")
    elif args.schedule_command == "remove":
        try:
            entry = schedules.remove(args.id)
        except schedules.ScheduleError as err:
            raise SystemExit(f"✗ {err}")
        print(f'✓ Removed schedule {entry["id"]} ({entry["skill"]} at "{entry["cron"]}")')
    else:
        items = schedules.load()
        print(f"Schedules ({len(items)})")
        for s in items:
            try:
                nxt = f"{schedules.next_run(s['cron']):%a %d %b %H:%M}"
            except schedules.ScheduleError:
                nxt = "invalid cron"
            last = s.get("lastRun")
            last = f" · last: {last['status']} {last['at'][:16].replace('T', ' ')} UTC" if last else ""
            values = " ".join(f'{k}="{v}"' for k, v in s.get("values", {}).items())
            where = "  (in your Chrome)" if s.get("inChrome") else ""
            print(f'  {s["id"]}  {s["skill"]}  "{s["cron"]}"  next: {nxt}{last}{where}')
            if values:
                print(f"          {values}")
        if items and not server_running():
            print("\n  ! The Walaa server isn't running, so nothing will run: python -m walaa server")


def cmd_approvals(args):
    from walaa.core import approvals

    if args.decision in (None, "list"):
        pending = approvals.list_all("pending")
        print(f"Waiting for you ({len(pending)})")
        for a in pending:
            why = f" ({a['reason']})" if a.get("reason") else ""
            print(f"  {a['id']}  {a['skill']} · step {a['step']}/{a['total']}: {a['description']}{why}")
            print(f"            asked {a['createdAt'][:16].replace('T', ' ')} UTC · expires {a['expiresAt'][11:16]} UTC")
        if pending:
            print("\n  Answer with: python -m walaa approvals approve <id>   (or skip / stop)")
        return
    if not args.id:
        raise SystemExit(f"✗ Which one? python -m walaa approvals {args.decision} <id>")
    try:
        a = approvals.decide(args.id, args.decision, by="cli")
    except KeyError:
        raise SystemExit(f'✗ No approval "{args.id}". See them with: python -m walaa approvals')
    except approvals.NotPending as err:
        raise SystemExit(f"✗ Too late: {err}.")
    except approvals.PasswordNeeded as err:
        raise SystemExit(f"✗ Not from here: {err}.")
    print(f"✓ {a['status'].capitalize()}: {a['skill']} · step {a['step']}: {a['description']}")


def cmd_bloc(parser, args):
    from pathlib import Path

    from walaa.blocs import lang as bloc

    if args.bloc_command == "serve":  # for code editors: editors/vscode-bloc
        from walaa.blocs import service

        service.serve()
        return
    if args.bloc_command == "list":
        for b in bloc.list_blocs():
            print(
                f"  {b['name']}  ·  {b['title']}"
                + (f"  ·  {b['when']}" if b["when"] else "")
                + ("" if b["ok"] else "  ·  ✗ error")
            )
        return
    if not args.target:
        parser.error("give a bloc name or a .bloc file")
    path = Path(args.target)
    is_file = path.suffix == ".bloc" and path.is_file()
    if is_file:
        bloc.LIBRARY_DIRS.append(path.resolve().parent)  # import finds the blocs next to it
    text = path.read_text(encoding="utf-8") if is_file else bloc.load_text(args.target)
    if text is None:
        raise SystemExit(f"✗ No bloc called {args.target}")
    if args.bloc_command == "format":  # the tidy text on stdout; nothing is changed
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdout.write(bloc.format_text(text))
        return
    info = bloc.check(text)
    if not info["ok"]:
        e = info["errors"][0]
        raise SystemExit(f"✗ line {e['line']}: {e['message']}")
    if args.bloc_command == "check":
        print(f"✓ {info.get('name') or args.target} looks right" + (f" · runs {info['when']}" if info["when"] else ""))
        return
    name = path.stem if path.suffix == ".bloc" else args.target
    record = bloc.execute(bloc.slug(name), parse_vars(parser, args.var), source="cli", text=text)
    for line in record["lines"]:
        print(line)
    print(
        f"\n{'✓' if record['status'] == 'done' else '✗'} {record['status']}"
        + (f": {record.get('error')}" if record.get("error") else "")
    )
    sys.exit(0 if record["status"] == "done" else 2)


def cmd_extension(args):
    """The Chrome extension: its state, or a .zip for the Chrome Web Store (you publish it)."""
    from pathlib import Path

    from walaa.core import extension

    if args.extension_command == "status":
        s = extension.status()
        seen = "connected" if s["connected"] else "not seen lately"
        print(f"Extension here: {s['version'] or 'not in this install'} · in Chrome: {s['installed'] or 'never seen'} ({seen})")
        p = s["policy"]
        print(f"May teach: {'yes' if p['teach'] else 'no'} · may read a page: {'yes' if p['read'] else 'no'}")
        print(f"Sites: {', '.join(p['sites']) or 'any you allow in Chrome'} · Chrome allows: {', '.join(s['granted']) or 'none'}")
        return 0
    try:
        name, data = extension.package(for_store=True)
    except extension.ExtensionError as err:
        print(f"✗ {err}")
        return 1
    folder = Path(args.folder) if args.folder else ROOT / "dist"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)
    print(f"✓ {folder / name} ({len(data) // 1024} KB): upload it in the Chrome Web Store Developer Dashboard")
    print(f"  The listing texts: {extension.STORE / 'LISTING.md'} and PRIVACY.md")
    return 0


def cmd_plugin(parser, args):
    from pathlib import Path

    from walaa.core import plugins

    try:
        what = args.plugin_command
        if what == "new":
            if not args.target:
                parser.error("give the new plugin's name: walaa plugin new my_plugin")
            root = plugins.scaffold(Path(args.folder or "."), args.target, args.title or "")
            print(f"✓ A new plugin in {root}\n  Change plugin.json, the connector and the bloc, then: walaa plugin check {root}")
        elif what == "make":
            if not args.target:
                parser.error("give the plugin's name: walaa plugin make my_plugin --connector x --bloc y --skill z")
            data = plugins.make(args.target, args.title or "", "", args.connector, args.bloc, args.skill)
            out = Path(args.folder or ".") / f"{args.target}-1.0.0.zip"
            out.write_bytes(data)
            print(f"✓ {out} ({len(data) // 1024 + 1} KB): share it, or install it with walaa plugin install {out}")
        elif what == "check":
            p = plugins.preview(Path(args.target or "."))
            print(f"✓ {p['title']} {p['release']} ({p['name']}) reads well")
            print_plugin(p)
            for c in p["conflicts"]:
                print(f"  ! here it would replace your {c}")
        elif what == "pack":
            file_name, data = plugins.pack(Path(args.target or "."))
            out = Path(args.folder or ".") / file_name
            out.write_bytes(data)
            print(f"✓ {out} ({len(data) // 1024 + 1} KB)")
        elif what == "install":
            if not args.target:
                parser.error("give a plugin folder or .zip: walaa plugin install shop_helper-1.0.0.zip")
            target = Path(args.target)
            source = target if target.exists() else None
            if source is None:
                rec = plugins.install_from_gallery(args.target, replace=args.update)
            else:
                print_plugin(plugins.preview(source))
                rec = plugins.install(source, replace=args.update)
            print(f"✓ {rec['title']} {rec['release']} is installed (a server that is running picks it up when it starts again)")
        elif what == "remove":
            rec = plugins.remove(args.target or "")
            print(f"✓ {rec['title']} removed: what it added is in the trash")
        else:  # list
            found = plugins.installed()
            for rec in found:
                print(f"{rec['name']:<24} {rec['release']:<10} {'on ' if rec.get('on', True) else 'off'}  {rec['title']}")
            if not found:
                print("No plugins yet. Try: walaa plugin install weather_report")
            ready = [g for g in plugins.gallery() if not g.get("installed") and not g.get("error")]
            if ready:
                print("\nIn the store: " + ", ".join(g["name"] for g in ready))
    except plugins.PluginError as err:
        print(f"✗ {err}")
        sys.exit(2)


def print_plugin(p: dict):
    adds = [f"{len(p[k])} {k}" for k in ("connectors", "blocs", "skills", "tools") if p.get(k)]
    print("  adds: " + ", ".join(adds))
    r = p["reach"]
    print("  calls: " + (", ".join(r["hosts"]) or "no web address"))
    if r["keys"]:
        print("  needs keys for: " + ", ".join(r["keys"]))
    if r["accounts"]:
        print("  uses your accounts: " + ", ".join(r["accounts"]))
    if r["sites"]:
        print("  its skills work on: " + ", ".join(r["sites"]))
    if r["risky"]:
        print("  asks you first before: " + ", ".join(r["risky"]))


def cmd_eval(args):
    from walaa.ai import evals

    if args.last:
        for r in evals.last_reports():
            print(f"{r['file']}: {r['passed']}/{r['total']} ({r['score']}%) · {r['byLanguage']} · {r['byCheck']}")
        return
    from walaa.core import settings

    if not settings.ai_ready():
        sys.exit("The test set needs an AI: connect one in Settings → AI.")
    print("Each request is written by your AI (it costs one or two calls each); every tool is faked: nothing is sent.")
    report = evals.evaluate(only=set(args.task) or None, languages=set(args.lang) or None)
    path = evals.save(report)
    print(f"\n{report['passed']}/{report['total']} passed ({report['score']}%)")
    print("By check:", ", ".join(f"{k} {v}" for k, v in report["byCheck"].items()))
    print("By language:", ", ".join(f"{k} {v}" for k, v in report["byLanguage"].items()))
    print(f"Saved: {path}")


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Windows consoles, for ✓ and Arabic text
        if stream.encoding and stream.encoding.lower() not in ("utf-8", "utf8"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(prog="walaa", description="Show Walaa a task once; it does it for you.")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("server", help="start the local server the Chrome extension talks to")
    p.add_argument("--port", type=int, default=4317)
    p.add_argument("--host", default=None, help="the address to listen on (default 127.0.0.1; 0.0.0.0 inside Docker)")
    p.add_argument("--no-scheduler", action="store_true", help="don't run scheduled skills")
    p.add_argument("--no-build", action="store_true", help="don't build the app (frontend/) even if its code changed")
    p.add_argument("--open", action="store_true", help="open the app in your browser once the server is ready")

    sub.add_parser("stop", help="stop the Walaa server of this data folder (only that one)")
    sub.add_parser("list", help="show recordings and skills")

    p = sub.add_parser("skill", help="turn one or two recordings into a skill")
    p.add_argument("recordings", nargs="+", help="one or two recording files")
    p.add_argument("--name", help="short name for the skill")
    p.add_argument("--no-ai", action="store_true", help="don't ask Claude; keep the rule-based skill")

    p = sub.add_parser("run", help="run a skill")
    p.add_argument("name", help="skill name (or a path to skill.json)")
    p.add_argument("-v", "--var", action="append", default=[], metavar="NAME=VALUE", help="set a variable; repeat for more")
    p.add_argument("--headless", action="store_true", help="run without showing the browser")
    p.add_argument("--dry-run", action="store_true", help="show the steps, do nothing")
    p.add_argument("--chromium", action="store_true", help="use Playwright's Chromium instead of your Chrome")
    p.add_argument(
        "--wait-approvals",
        type=float,
        default=0,
        metavar="MINUTES",
        help="with nobody at the keyboard, wait this long for an OK given with 'walaa approvals'",
    )
    p.add_argument("--source", default="cli", help=argparse.SUPPRESS)
    p.add_argument("--log-id", default=None, help=argparse.SUPPRESS)
    p.add_argument("--from", dest="start_at", type=int, default=1, metavar="STEP", help="go on from this step")
    p.add_argument("--from-url", dest="start_url", default=None, help="the page to open first when going on")
    p.add_argument("--ask-each", action="store_true", help="ask for your OK before every step")
    p.add_argument("--in-chrome", action="store_true", help="run it in your own Chrome, with the Walaa extension")
    p.add_argument(
        "--engine",
        choices=["auto", "chrome", "background"],
        default=None,
        help="where it runs (default: the skill's own choice; skills made before engines: background)",
    )
    p.add_argument(
        "--teach-after", type=int, default=None, metavar="STEP", help="after this step, wait for you to show what comes next"
    )
    p.add_argument("--test", action="store_true", help="a test run: stop before anything that sends, check each step")
    p.add_argument("--show-step", type=int, default=None, metavar="STEP", help="in a test, show this step again")

    p = sub.add_parser("signin", help="open Walaa's browser on a site so you sign in yourself, once")
    p.add_argument("url", help="the site, like https://mail.google.com")
    p.add_argument("--chromium", action="store_true", help="use Playwright's Chromium instead of your Chrome")

    p = sub.add_parser("batch", help="repeat a skill for each row of a table (CSV or Excel)")
    p.add_argument("name", help="the skill")
    p.add_argument("file", help="the table: a .csv or .xlsx file, first line = column names")
    p.add_argument(
        "--use", action="append", default=[], metavar="VALUE=COLUMN", help="which column fills a value (default: by their names)"
    )
    p.add_argument("--in-chrome", action="store_true", help="run each row in your own Chrome, with the Walaa extension")
    p.add_argument("--headless", action="store_true", help="hide the browser")
    p.add_argument("--wait-approvals", type=int, default=30, metavar="MINUTES", help="how long each row waits for your OK")

    p = sub.add_parser("show", help="teach a task in Walaa's browser, without the extension")
    p.add_argument("url", help="where the task starts, like https://www.youtube.com")
    p.add_argument("--task", default="", help="the task's name")
    p.add_argument("--host", action="append", default=[], help="a site the task uses (repeat for more)")
    p.add_argument("--chromium", action="store_true", help="use Playwright's Chromium instead of your Chrome")

    p = sub.add_parser("try", help="let Walaa try a task itself in its browser, from your words")
    p.add_argument("url", help="where the task starts, like https://www.youtube.com")
    p.add_argument("--describe", required=True, help="the task, in your own words")
    p.add_argument("--task", default="", help="the task's name")
    p.add_argument("--host", action="append", default=[], help="a site the task uses (repeat for more)")
    p.add_argument("--chromium", action="store_true", help="use Playwright's Chromium instead of your Chrome")
    p.add_argument(
        "--no-look", action="store_true", help="don't show the AI a picture of the page (it only does with a local model)"
    )
    p.add_argument("--in-chrome", action="store_true", help="try it in your own Chrome, with the Walaa extension (0.12.0+)")

    p = sub.add_parser("schedule", help="run skills at set times (while the server is running)")
    ssub = p.add_subparsers(dest="schedule_command", required=True)
    sp = ssub.add_parser("add", help="add a schedule")
    sp.add_argument("skill")
    sp.add_argument("--cron", required=True, help='minute hour day month weekday, e.g. "0 9 * * 1-5" = weekdays at 9:00')
    sp.add_argument("-v", "--var", action="append", default=[], metavar="NAME=VALUE")
    sp.add_argument("--show", action="store_true", help="show the browser window (default: hidden)")
    sp.add_argument("--wait", type=int, default=60, metavar="MINUTES", help="how long to wait for your OK (default 60)")
    sp.add_argument("--in-chrome", action="store_true", help="run it in your own Chrome, with the Walaa extension")
    ssub.add_parser("list", help="show schedules and their next run")
    sp = ssub.add_parser("remove", help="remove a schedule")
    sp.add_argument("id")

    p = sub.add_parser("approvals", help="see and answer steps waiting for your OK")
    p.add_argument("decision", nargs="?", choices=["list", "approve", "skip", "stop"])
    p.add_argument("id", nargs="?")

    sub.add_parser("mcp", help="the Claude Desktop connector (Claude Desktop starts it)")

    p = sub.add_parser("bloc", help="Bloc scripts (docs/BLOC.md): run or check one")
    p.add_argument("bloc_command", choices=["run", "check", "list", "format", "serve"])
    p.add_argument("target", nargs="?", help="a bloc name, or a path to a .bloc file")
    p.add_argument("-v", "--var", action="append", default=[], metavar="NAME=VALUE", help="set an input")

    p = sub.add_parser("extension", help="the Chrome extension: status, or pack a .zip for the Chrome Web Store")
    p.add_argument("extension_command", choices=["status", "pack"])
    p.add_argument("--folder", help="pack: where to write the .zip (default: dist/)")

    p = sub.add_parser("plugin", help="plugins (docs/PLUGINS.md): make, check, pack, install, list, remove")
    p.add_argument("plugin_command", choices=["new", "make", "check", "pack", "install", "list", "remove"])
    p.add_argument("target", nargs="?", help="a plugin's name, folder or .zip")
    p.add_argument("--folder", help="where to write (new, make, pack); default: here")
    p.add_argument("--title", help="the plugin's title (new, make)")
    p.add_argument("--connector", action="append", default=[], help="make: one of your connectors to put in it")
    p.add_argument("--bloc", action="append", default=[], help="make: one of your blocs to put in it")
    p.add_argument("--skill", action="append", default=[], help="make: one of your skills to put in it")
    p.add_argument("--update", action="store_true", help="install: replace an older release of the same plugin")

    p = sub.add_parser(
        "eval", help="the test set: real shop-owner requests, written into blocs by your AI and run with every tool faked"
    )
    p.add_argument("--task", action="append", default=[], help="only this task (see walaa/ai/eval_tasks.json)")
    p.add_argument("--lang", action="append", default=[], help="only this language: en, ar")
    p.add_argument("--last", action="store_true", help="show the last reports instead")

    args = parser.parse_args(argv)

    if args.command == "server":
        from walaa.web.server import serve

        serve(args.port, scheduler=not args.no_scheduler, host=args.host, build=not args.no_build, open_app=args.open)
    elif args.command == "stop":
        print(stop_server())
    elif args.command == "list":
        cmd_list(args)
    elif args.command == "skill":
        if len(args.recordings) > 2:
            parser.error("give one or two recordings")
        from walaa.skills.build import make_skill

        make_skill(args.recordings, args.name, use_ai=not args.no_ai)
    elif args.command == "run":
        overrides = parse_vars(parser, args.var)
        from walaa import engines
        from walaa.skills.runner import load_skill

        skill = load_skill(args.name)
        try:
            engine, why = (
                (engines.get("background"), "")
                if args.dry_run
                else engines.choose(skill, "chrome" if args.in_chrome else args.engine, resume=args.start_at > 1)
            )
        except engines.EngineError as err:
            print(f"✗ {err}", flush=True)
            if not args.dry_run:
                engines.refused(skill, args.log_id, args.source, str(err), test=args.test or args.show_step is not None)
            sys.exit(EXIT_CODES["failed"])
        if why:
            print(f"ℹ {why}", flush=True)
        status = engine.run_skill(
            args.name,
            overrides,
            headless=args.headless,
            dry_run=args.dry_run,
            use_chromium=args.chromium,
            wait_approvals_s=args.wait_approvals * 60,
            source=args.source,
            log_id=args.log_id,
            start_at=args.start_at,
            start_url=args.start_url,
            ask_each=args.ask_each,
            teach_after=args.teach_after,
            test=args.test or args.show_step is not None,
            show_step=args.show_step,
        )
        sys.exit(EXIT_CODES.get(status, 2))
    elif args.command == "signin":
        from walaa.skills.runner import sign_in

        sign_in(args.url, args.chromium)
    elif args.command == "batch":
        import base64
        from pathlib import Path

        from walaa.skills import batch
        from walaa.skills.runner import load_skill

        skill = load_skill(args.name)
        try:
            table = batch.table_from_file(args.file, base64.b64encode(Path(args.file).read_bytes()).decode())
            mapping = batch.suggest(skill, table["columns"])
            for pair in args.use:
                var, _, col = pair.partition("=")
                mapping[var.strip()] = col.strip() or None
            print("Values from the table: " + (", ".join(f"{k} ← {v}" for k, v in mapping.items() if v) or "none"))
            b = batch.create(
                skill, table["rows"], mapping, args.in_chrome, not args.headless, args.wait_approvals, table["columns"]
            )
        except (batch.BatchError, OSError) as err:
            parser.error(str(err))
        b = batch.run(b["id"])
        sys.exit(0 if b["status"] == "done" else 1)
    elif args.command == "show":
        from walaa.skills.runner import show_task

        sys.exit(0 if show_task(args.url, args.task, args.host, args.chromium) else 1)
    elif args.command == "try":
        from walaa.skills.attempt import try_in_chrome, try_task

        if args.in_chrome:
            got = try_in_chrome(args.describe, args.task, args.url, args.host)
        else:
            got = try_task(args.describe, args.task, args.url, args.host, args.chromium, look=False if args.no_look else None)
        sys.exit(0 if got else 1)
    elif args.command == "schedule":
        cmd_schedule(parser, args)
    elif args.command == "approvals":
        cmd_approvals(args)
    elif args.command == "bloc":
        cmd_bloc(parser, args)
    elif args.command == "extension":
        if cmd_extension(args):
            sys.exit(1)
    elif args.command == "plugin":
        cmd_plugin(parser, args)
    elif args.command == "eval":
        cmd_eval(args)
    elif args.command == "mcp":
        from walaa.channels.mcp_server import main as mcp_main

        mcp_main()


if __name__ == "__main__":
    main()
