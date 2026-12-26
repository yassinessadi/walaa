import os

import pytest

from walaa.ai import agents
from walaa.blocs import lang as bloc
from walaa.core import accounts, approvals, lists, settings, store, vault
from walaa.find import pages
from walaa.skills import schedules
from walaa.tools import connectors, ssh

HOST = "localhost:4317"
DEMO = f"http://{HOST}/demo"


def sel(name, tag="input"):
    return [f'{tag}[name="{name}"]', f"css=form > label > {tag}"]


def recording(customer="Karim B.", product="scarf", amount="990", password=False):
    """A recording of the demo form, shaped like the extension's output."""
    steps = [
        {"action": "goto", "url": DEMO + "?session=abc123#top", "host": HOST},
        {
            "action": "fill",
            "host": HOST,
            "value": customer[:3],
            "target": {"tag": "input", "label": "Customer name", "selectors": sel("customer")},
        },
        {
            "action": "fill",
            "host": HOST,
            "value": customer,
            "target": {"tag": "input", "label": "Customer name", "selectors": sel("customer")},
        },
        {
            "action": "select",
            "host": HOST,
            "value": product,
            "target": {"tag": "select", "label": "Product", "selectors": sel("product", "select")},
        },
        {
            "action": "fill",
            "host": HOST,
            "value": amount,
            "target": {"tag": "input", "label": "Amount (MAD)", "selectors": sel("amount")},
        },
    ]
    if password:
        steps.append(
            {"action": "fill", "host": HOST, "secret": True, "target": {"tag": "input", "label": "PIN", "selectors": sel("pin")}}
        )
    steps += [
        {
            "action": "click",
            "host": HOST,
            "text": "Send order",
            "target": {"tag": "button", "label": "Send order", "selectors": ['role=button[name="Send order"]']},
        },
        {"action": "navigated", "url": DEMO + "#sent", "host": HOST},
        {
            "action": "click",
            "host": HOST,
            "text": "Add another",
            "target": {"tag": "button", "label": "Add another", "selectors": ["#again"]},
        },
    ]
    return {"task": "New order", "allowedHosts": [HOST], "steps": steps}


@pytest.fixture
def rec():
    return recording


@pytest.fixture(autouse=True)
def private_settings(tmp_path, monkeypatch):
    """Tests never read or change the real keys, settings or .env."""
    monkeypatch.setattr(vault, "VAULT", tmp_path / "vault.json")
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(settings, "load_env", lambda: None)
    monkeypatch.setattr(bloc, "BLOCS", tmp_path / "blocs")
    monkeypatch.setattr(agents, "AGENTS", tmp_path / "agents")
    monkeypatch.setattr(bloc, "BLOC_RUNS", tmp_path / "blocs" / "runs")
    monkeypatch.setattr(bloc, "MADE", tmp_path / "blocs" / "made")
    monkeypatch.setattr(pages, "PAGES", tmp_path / "pages")
    from walaa.find import report

    monkeypatch.setattr(report, "REPORTS", tmp_path / "reports")
    monkeypatch.setattr(bloc, "MEMORY", tmp_path / "blocs" / "memory")
    monkeypatch.setattr(store, "TRASH", tmp_path / "trash")
    monkeypatch.setattr(approvals, "APPROVALS", tmp_path / "approvals")
    monkeypatch.setattr(lists, "LISTS", tmp_path / "lists")
    monkeypatch.setattr(lists, "NOTES", tmp_path / "notes")
    monkeypatch.setattr(schedules, "RUNS", tmp_path / "runs")
    from walaa.skills import testrun

    monkeypatch.setattr(testrun, "TESTS", tmp_path / "tests")  # never your real test results
    monkeypatch.setattr(testrun, "RUNS", tmp_path / "runs")
    monkeypatch.setattr(schedules, "TEST_FIRST", False)  # tests of the test rule turn it back on
    monkeypatch.setattr(accounts, "AUTH", tmp_path / "auth")  # no real accounts, sessions or tokens
    monkeypatch.setattr(accounts, "SCRYPT", {"n": 2**10, "r": 8, "p": 1})  # quick hashes in tests
    monkeypatch.setattr(accounts, "FAILS", {})
    monkeypatch.setattr(ssh, "SSH", tmp_path / "ssh")  # no real servers, key or known_hosts
    monkeypatch.setenv("WALAA_ENV_FILE", str(tmp_path / "walaa.env"))  # never the real .env
    monkeypatch.delenv("WALAA_TRUST_PROXY", raising=False)
    monkeypatch.delenv("WALAA_PUBLIC_HOSTS", raising=False)
    for p in settings.PROVIDERS.values():
        if p["env"]:
            monkeypatch.delenv(p["env"], raising=False)
    for var in [*vault.ENV_NAMES.values(), *(k for k in os.environ if k.startswith("CONNECTOR_") and k.endswith("_KEY"))]:
        monkeypatch.delenv(var, raising=False)
    from walaa.core import addresses

    monkeypatch.setattr(addresses, "mine_file", lambda: tmp_path / "addresses.json")  # never your real changes
    monkeypatch.setattr(connectors, "CONNECTORS", tmp_path / "connectors")
    from walaa.core import connections

    monkeypatch.setattr(connections, "ACCOUNTS", tmp_path / "accounts")  # never your real accounts
    from walaa.core import icons

    monkeypatch.setattr(icons, "MINE", tmp_path / "icons")  # never your real pictures
    from walaa.core import plugins

    monkeypatch.setattr(plugins, "PLUGINS", tmp_path / "plugins")  # never your real plugins
    from walaa.blocs import services

    monkeypatch.setattr(services, "SERVICES", tmp_path / "services")  # never your real services
    from walaa.channels import tgflags
    from walaa.tools import sheets as sheet_tool

    monkeypatch.setattr(sheet_tool, "SHEETS", tmp_path / "sheets")  # never your real sheets
    monkeypatch.setattr(tgflags, "MINE", tmp_path / "tool-aliases.json")  # never your short names
    connections.reload()
    plugins.reload()  # only the test's own connectors and plugins are tools
    yield
    connections.reload()
    plugins.reload()  # and they go away after it
