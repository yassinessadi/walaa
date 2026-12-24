"""The "Back in stock" example: sold-out words first, in English, French and Arabic, then the
words of a page you can buy from; neither is "I can't tell", never a false "back in stock"."""

import pytest

from tests.test_chains import You, example, run
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc

TEXT = example("Page watch")


class Shop(You):
    def __init__(self, page):
        super().__init__()
        self.page, self.kept = page, {}

    def read_page(self, url):
        return self.page

    def remember(self, name, value):
        self.kept[name] = value

    def recall(self, name):
        return self.kept.get(name)


@pytest.mark.parametrize(
    ("page", "told", "said"),
    [
        ("Samsung A15 – EN RUPTURE DE STOCK – Épuisé", [], "Still sold out (the page says “rupture de stock”)"),
        ("This item is not in stock", [], "Still sold out (the page says “not in stock”)"),
        ("هذا المنتج غير متوفر حاليا", [], "Still sold out (the page says “غير متوفر”)"),
        ("PS5 Slim 4 990 DH · Ajouter au panier", ["Back in stock (the page says “ajouter au panier”): {url}"], None),
        ("PS5 Slim, 4 990 DH", [], "I can't tell: the page says neither sold out nor in stock. Open it: {url}"),
    ],
)
def test_it_reads_the_page_right(page, told, said):
    shop = Shop(page)
    url = "https://shop.example/ps5"
    (status, _), r = run(TEXT, shop, {"url": url})
    assert status == "done", r.lines
    assert shop.told == [t.format(url=url) for t in told]
    if said:
        assert r.lines[-1] == "■ " + said.format(url=url)


def test_the_example_warns_about_its_example_address():
    info = bloc.check(TEXT)
    assert info["ok"] and any("example value" in w["message"] for w in info["warnings"])


def test_a_schedule_waits_while_an_input_has_its_example_value(env, capsys):  # noqa: F811
    from walaa.skills import schedules

    c = env["client"]
    c.put("/blocs/watch", json={"text": TEXT})
    c.put("/blocs/real", json={"text": TEXT.replace("https://example.com/product", "https://shop.ma/ps5")})
    assert [t["name"] for t in schedules.bloc_triggers()] == ["real"]
    listed = {b["name"]: b for b in c.get("/blocs").json()}
    assert listed["watch"]["nextRun"] is None and "change url" in listed["watch"]["scheduleWaits"]
    assert listed["real"]["nextRun"]
    schedules.run_bloc_job("watch")
    assert "not run on its schedule: change url first" in capsys.readouterr().out
