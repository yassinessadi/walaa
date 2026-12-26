"""Services: values set once that many blocs share (use service pictures -> pictures.folder)."""

import json

import pytest

from walaa.blocs import graph, services
from walaa.blocs import lang as bloc
from walaa.core import plugins

SHOP = {
    "title": "My shop's pictures",
    "fields": [
        {"key": "folder", "kind": "folder", "value": "pics/shop", "about": "The photos"},
        {"key": "model", "kind": "model", "value": "qwen2.5:7b"},
        {"key": "copies", "kind": "number", "value": "3"},
        {"key": "keep", "kind": "yes/no", "value": "yes"},
    ],
}
TEXT = (
    'bloc "t"\n'
    "use service shop\n"
    "input folder: folder = shop.folder\n"
    'tell me "{folder} {shop.model} {shop.copies + 1} {shop.keep}"\n'
)


def test_a_bloc_reads_the_values_of_a_service_and_an_input_can_start_from_one():
    services.save("shop", SHOP)
    got = bloc.check(TEXT)
    assert got["ok"] and not got["warnings"] and got["services"] == ["shop"]
    assert got["inputs"]["folder"] == "pics/shop"  # the Run window starts it where the service is
    told = []
    r = bloc.Run(TEXT, "t", {}, stop_event=None)
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told == ["pics/shop qwen2.5:7b 4 yes"]
    r = bloc.Run(TEXT, "t", {"folder": "pics/home"}, stop_event=None)
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told[-1].startswith("pics/home ")  # what you give wins
    services.save("shop", {**SHOP, "fields": [{**SHOP["fields"][0], "value": "pics/new"}, *SHOP["fields"][1:]]})
    r = bloc.Run(TEXT, "t", {}, stop_event=None)
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told[-1].startswith("pics/new ")  # change it once, every bloc follows
    assert services.used_by("shop") == []


def test_a_missing_service_warns_when_checked_and_stops_the_run():
    got = bloc.check(TEXT)
    assert got["ok"] and "no service “shop”" in got["warnings"][0]["message"]
    with pytest.raises(bloc.BlocError, match="no service “shop”"):
        bloc.Run(TEXT, "t", {}, stop_event=None)
    services.save("shop", {"fields": [{"key": "folder", "value": "x"}]})
    assert any("has no model" in w["message"] for w in bloc.check(TEXT)["warnings"])
    services.save("pictures", {"fields": [{"key": "folder", "value": "x"}]})
    tool = 'bloc "t"\nuse service pictures\nuse tool pictures.describe with path = pictures.folder -> seen\nreturn seen\n'
    assert not [w for w in bloc.check(tool)["warnings"] if "service" in w["message"]]  # the tool, not the service


def test_services_keep_no_secrets_and_names_stay_simple():
    with pytest.raises(services.ServiceError, match="not passwords"):
        services.save("shop", {"fields": [{"key": "api_key", "value": "x"}]})
    with pytest.raises(services.ServiceError, match="keeps for itself"):
        services.save("shop", {"fields": [{"key": "count", "value": "3"}]})
    with pytest.raises(services.ServiceError, match="small letters"):
        services.save("My Shop", SHOP)
    with pytest.raises(bloc.BlocError, match="a service's name"):
        bloc.parse('bloc "t"\nuse service shop\ninput shop = "x"\nreturn shop\n')
    with pytest.raises(bloc.BlocError, match="use a service at the top level"):
        bloc.parse('bloc "t"\nif yes:\n  use service shop\nreturn 1\n')


def test_the_editor_keeps_the_services_a_bloc_uses():
    g = graph.graph_of(TEXT)
    start = next(n for n in g["nodes"] if n["kind"] == "start")
    assert start["fields"]["services"] == ["shop"]
    assert "use service shop\ninput folder: folder = shop.folder" in graph.code_of(g)


def test_a_plugin_brings_a_service_and_yours_wins(tmp_path):
    own = plugins.PLUGINS / "shopkit" / "services"
    own.mkdir(parents=True)
    (own / "shop.json").write_text(json.dumps({**SHOP, "title": "From the plugin"}), encoding="utf-8")
    assert services.get("shop")["plugin"] == "shopkit" and services.values_of("shop")["copies"] == 3
    services.save("shop", {**SHOP, "title": "Mine"})
    assert [s["title"] for s in services.all_services()] == ["Mine"]
    assert services.delete("shop") and services.get("shop")["title"] == "From the plugin"
    assert not services.delete("shop")  # a plugin's own stays while the plugin is installed
    with pytest.raises(plugins.PluginError, match="services/bad.json"):
        plugins.check(
            {
                "plugin.json": b'{"name": "kit", "tools": []}',
                "services/bad.json": b'{"fields": [{"key": "password", "value": "x"}]}',
            }
        )


GLOBAL = 'bloc "g"\ninput folder: folder = shop.folder\ntell me "{folder} {shop.model}"\n'


def test_every_service_is_known_to_every_bloc_without_use_service():
    assert not bloc.check(GLOBAL)["ok"]  # no service shop on this computer: shop is an unknown name
    services.save("shop", SHOP)
    got = bloc.check(GLOBAL)
    assert got["ok"] and not got["warnings"] and got["services"] == ["shop"]
    assert got["inputs"]["folder"] == "pics/shop"  # the Run window starts it where the service is
    told = []
    r = bloc.Run(GLOBAL, "g", {}, stop_event=None)
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told == ["pics/shop qwen2.5:7b"]
    assert bloc.check(TEXT)["ok"]  # “use service” still works
    # a name of the bloc's own wins: an input called shop is that input, not the service
    own = 'bloc "o"\ninput shop = "mine"\ntell me "{shop}"\n'
    got = bloc.check(own)
    assert got["ok"] and got["services"] == []
    # a tool with the same name as a service isn't the service
    services.save("pictures", {"fields": [{"key": "folder", "value": "x"}]})
    tool = 'bloc "t"\nuse tool pictures.describe with path = "a.png" -> seen\nreturn seen\n'
    assert bloc.check(tool)["services"] == []
    assert services.read_in("# shop.folder in a comment\nset x = 1\n") == []


def test_used_by_finds_blocs_that_read_a_service_without_use_service():
    services.save("shop", SHOP)
    bloc.save_text("global-reader", GLOBAL)
    bloc.save_text("says-it", TEXT)
    bloc.save_text("other", 'bloc "x"\ntell me "hi"\n')
    assert services.used_by("shop") == ["global-reader", "says-it"]
