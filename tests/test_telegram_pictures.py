"""/find … --images sends the results' pictures; without it a 📷 Pictures button sends them later."""

import pytest

from tests.test_remote import bot, button, env, msg, pair  # noqa: F401 (fixtures)
from walaa.channels import telegram, tgflags
from walaa.core import settings
from walaa.find import finder

FOUND = {
    "summary": "Two lamps",
    "bestPick": "https://shop.example/b",
    "results": [
        {
            "title": "Lamp A",
            "url": "https://shop.example/a",
            "price": 120,
            "currency": "MAD",
            "image": "https://img.example/a.jpg",
        },
        {"title": "مصباح ب", "url": "https://shop.example/b", "price_text": "90 درهم", "image": "https://img.example/b.jpg"},
        {"title": "Lamp C", "url": "https://shop.example/c", "image": "/finds/picture/x/image"},  # not a web address: left out
    ],
}


@pytest.fixture
def searching(bot, monkeypatch):  # noqa: F811
    pair(bot)
    monkeypatch.setattr(settings, "can_search", lambda: True)
    monkeypatch.setattr(finder, "search", lambda req: dict(FOUND, results=[dict(r) for r in FOUND["results"]]))
    monkeypatch.setattr(bot, "background", lambda fn, *a: fn(*a))
    return bot


def test_the_flag_is_taken_out_of_the_words():
    find = tgflags.COMMANDS["find"]
    assert tgflags.parse("desk lamp --images", find) == ("desk lamp", {"images": True})
    assert tgflags.parse("--pics مصباح مكتب", find) == ("مصباح مكتب", {"images": True})
    assert tgflags.parse("lamp-images for sale", find) == ("lamp-images for sale", {})


def test_find_with_images_sends_an_album(searching):
    searching.handle(msg("/find desk lamp --images"))
    albums = [p for m, p in searching.api.calls if m == "sendMediaGroup"]
    assert len(albums) == 1
    media = albums[0]["media"]
    assert [m["media"] for m in media] == ["https://img.example/b.jpg", "https://img.example/a.jpg"]  # best pick first
    assert media[0]["caption"].startswith("⭐ مصباح ب — 90 درهم") and "1." not in media[0]["caption"]
    assert any(p["text"].startswith("🔎 Searching for “desk lamp”") for p in searching.api.sent())


def test_without_the_flag_a_button_sends_them_later(searching):
    searching.handle(msg("/find desk lamp"))
    assert not any(m == "sendMediaGroup" for m, _ in searching.api.calls)
    last = searching.api.sent()[-1]
    data = last["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
    assert data.startswith("pics:")
    searching.handle(button(data))
    assert any(m == "sendMediaGroup" for m, _ in searching.api.calls)
    searching.handle(button("pics:../../secrets"))
    assert searching.api.calls[-1][1].get("text") == "That search is gone. Search again."


def test_pictures_telegram_cant_open_are_sent_one_by_one(searching):
    def api(method, **params):
        searching.api.calls.append((method, params))
        if method == "sendMediaGroup" or (method == "sendPhoto" and params["photo"].endswith("a.jpg")):
            raise telegram.TelegramError("wrong file identifier/HTTP URL specified")
        return {"message_id": 7} if method == "sendMessage" else True

    searching.api = api
    searching.api.calls = []
    searching.api.sent = lambda: [p for m, p in api.calls if m == "sendMessage"]
    searching.handle(msg("/find desk lamp --images"))
    photos = [p["photo"] for m, p in api.calls if m == "sendPhoto"]
    assert photos == ["https://img.example/b.jpg", "https://img.example/a.jpg"]
    assert "couldn't open 1 of the 2 pictures" in api.sent()[-1]["text"]
