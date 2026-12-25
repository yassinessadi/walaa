"""The Arabic interface on the server side: translations, the language setting, Telegram."""

import ast
import json
import re

from tests.test_remote import FakeAPI, bot, env, msg, pair  # noqa: F401 (fixtures)
from tests.test_server import client  # noqa: F401 (fixture)
from walaa.channels import telegram, tgflags
from walaa.core import i18n, settings
from walaa.web import server

AR = json.loads((i18n.FOLDER / "ar.json").read_text(encoding="utf-8"))


def arabic():
    settings.update("ui", language="ar")


def test_english_by_default_and_missing_words_stay_english():
    assert i18n.language() == "en"
    assert i18n.translate("Sign in first") == "Sign in first"
    arabic()
    assert i18n.language() == "ar"
    assert i18n.translate("Sign in first") == "سجّل الدخول أولاً"
    assert i18n.translate("Something nobody translated") == "Something nobody translated"
    assert i18n.tr("Only the owner can do this") == "المالك وحده يستطيع فعل هذا"


def test_a_message_with_values_keeps_them():
    arabic()
    assert i18n.translate("No list called My anime") == "لا توجد قائمة باسم My anime"
    assert i18n.tr("No list called {name}", name="x") == "لا توجد قائمة باسم x"
    # a value that is itself a known message is translated too
    assert i18n.translate("Something went wrong: Sign in first") == "حدث خطأ: سجّل الدخول أولاً"


def test_a_broken_language_setting_falls_back_to_english():
    settings.update("ui", language="xx")
    assert i18n.language() == "en"


def test_the_file_is_readable_and_keeps_every_value():
    slots = re.compile(r"\{(\w+)\}")
    for en, ar in AR.items():
        if en.startswith("_"):
            continue
        assert ar.strip(), en
        assert sorted(slots.findall(en)) == sorted(slots.findall(ar)), en


def test_the_owner_chooses_the_language(client):  # noqa: F811
    assert client.get("/health").json()["language"] == "en"
    assert client.put("/settings/language", json={"language": "ar"}).status_code == 200
    assert client.get("/health").json()["language"] == "ar"
    assert client.put("/settings/language", json={"language": "klingon"}).status_code == 422
    r = client.get("/inspect/runs/nope")
    assert r.status_code == 404
    assert r.json()["detail"] == "لا يوجد تشغيل بهذا الاسم"


def test_telegram_speaks_arabic(bot):  # noqa: F811
    pair(bot)
    arabic()
    bot.handle(msg("/help", mid=2))
    text = bot.api.last()
    assert "هذا ما أستطيع فعله:" in text
    assert "/status – ما يعمل الآن وما ينتظرك" in text
    bot.handle(msg("/nothing-like-this", mid=3))
    assert bot.api.last().startswith("لا أعرف /nothing-like-this.")
    settings.update("ui", language="en")
    bot.handle(msg("/help", mid=4))
    assert bot.api.last().startswith("Here's what I can do:")


def test_telegram_buttons_speak_arabic():
    arabic()
    rows = telegram.said([[{"text": "✓ Approve", "callback_data": "ap:1:approve"}], [{"text": "Skip this step"}]])
    assert rows[0][0] == {"text": "✓ موافقة", "callback_data": "ap:1:approve"}
    assert rows[1][0]["text"] == "تخطَّ هذه الخطوة"


def test_every_help_line_and_command_has_arabic():
    lines = [line for line in telegram.HELP.split("\n") if line.strip()]
    missing = [line for line in lines if line not in AR]
    missing += [d for _, d in telegram.COMMANDS if d not in AR]
    missing += [line for line in tgflags.about_lines() + ["Options:", "Examples:"] if line not in AR]  # /find --help
    assert missing == []


def test_every_whole_telegram_message_has_arabic():
    """The fixed texts the bot sends (not the ones made of values) all have a translation."""
    tree = ast.parse(telegram.__file__ and open(telegram.__file__, encoding="utf-8").read())
    texts = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and getattr(node.func, "attr", "") == "send" and node.args:
            a = node.args[0]
            if isinstance(a, ast.Constant) and isinstance(a.value, str):
                texts.update(x for x in a.value.split("\n") if x.strip())
    assert len(texts) > 15
    arabic()
    missing = [x for x in texts if telegram.say(x) == x]
    assert missing == []


def test_server_helper_translates_details():
    arabic()
    assert server.translate("Sign in first") == "سجّل الدخول أولاً"
    assert server.translate({"not": "text"}) == {"not": "text"}
