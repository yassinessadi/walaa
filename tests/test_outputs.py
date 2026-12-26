"""Where a run's outputs went, and taking its values out: CSV/JSON, a sheet, a note, a list."""

import json

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.blocs import outputs
from walaa.tools import sheets

BLOC = """bloc "Deals"
use tool sheet.add_row with sheet = "deals", title = "PS5", price = 300
use tool sheet.add_row with sheet = "deals", title = "=cmd", price = 280
use tool sheet.read with sheet = "deals" -> offers
set words = ["a", "b"]
use tool notes.write with note = "deals", text = "two offers"
use tool lists.add with list = "to-buy", items = offers
return "done"
"""


def test_rows_csv_and_list_items():
    found = {"summary": "2", "results": [{"title": "A", "price": 1}, {"title": "B", "url": "u"}]}
    assert outputs.rows_of(found) == found["results"]
    assert outputs.rows_of(["x", 2]) == [{"value": "x"}, {"value": 2}]
    assert outputs.rows_of({"a": 1}) == [{"a": 1}] and outputs.rows_of("hi") == [{"value": "hi"}]
    text = outputs.to_csv(found["results"] + [{"title": "=SUM(A1)", "note": "مرحبا"}])
    assert text.startswith("\ufefftitle,price,url,note") and "'=SUM(A1)" in text and "مرحبا" in text
    assert outputs.titles_of(["x"]) == ["x"] and outputs.titles_of([{"name": "n", "y": 1}])[0]["title"] == "n"
    big = {"small": 1, "huge": "x" * (outputs.MAX_VALUE + 1), "f": len, "_hidden": 2}
    assert outputs.data_of(big) == {"small": 1}


def test_a_run_says_where_its_outputs_went(env, monkeypatch, tmp_path):
    monkeypatch.setattr(sheets, "SHEETS", tmp_path / "sheets")
    c = env["client"]
    assert c.put("/blocs/deals", json={"text": BLOC}).status_code == 200
    record = bloc.execute("deals")
    assert record["status"] == "done", record.get("error")
    kinds = [(o["kind"], o["label"], o["link"]) for o in record["outputs"]]
    assert kinds == [
        ("sheet", "Sheet “deals”", "/sheets/deals/download"),
        ("sheet", "Sheet “deals”", "/sheets/deals/download"),
        ("note", "Note “deals”", "/app/notes/deals"),
        ("list", "List “to-buy”", "/app/lists/to-buy"),
    ]
    assert any(line.startswith("📤 Sheet “deals”") for line in record["lines"])
    assert record["data"]["offers"][0] == {"title": "PS5", "price": "300"} and record["data"]["words"] == ["a", "b"]

    now = c.get("/blocs/runs/now").json()
    assert now["running"] == [] and now["ended"][0]["id"] == record["id"] and len(now["ended"][0]["outputs"]) == 4

    got = c.get(f"/blocs/runs/{record['id']}/export/offers.csv")
    assert got.status_code == 200 and "attachment" in got.headers["content-disposition"]
    assert got.content.decode("utf-8").startswith("\ufefftitle,price") and "'=cmd" in got.content.decode("utf-8")  # stays text
    assert json.loads(c.get(f"/blocs/runs/{record['id']}/export/words.json").content) == ["a", "b"]
    assert c.get(f"/blocs/runs/{record['id']}/export/nope.csv").status_code == 404
    assert c.get(f"/blocs/runs/{record['id']}/export/words.exe").status_code == 400

    sheet = c.get("/sheets/deals/download")
    assert sheet.status_code == 200 and "PS5" in sheet.content.decode("utf-8-sig")
    assert [(x["name"], x["rows"]) for x in c.get("/sheets").json()] == [("deals", 2)]


def test_export_a_value_to_a_sheet_note_or_list(env, monkeypatch, tmp_path):
    monkeypatch.setattr(sheets, "SHEETS", tmp_path / "sheets")
    c = env["client"]
    c.put("/blocs/deals", json={"text": BLOC})
    run_id = bloc.execute("deals")["id"]
    out = c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "sheet", "target": "kept"}).json()
    assert out["kind"] == "sheet" and out["link"] == "/sheets/kept/download" and out["exported"] == "offers"
    c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "sheet", "target": "kept"})
    assert {x["name"]: x["rows"] for x in c.get("/sheets").json()}["kept"] == 4  # added to it
    c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "sheet", "target": "kept", "mode": "replace"})
    assert {x["name"]: x["rows"] for x in c.get("/sheets").json()}["kept"] == 2
    note = c.post(f"/blocs/runs/{run_id}/export", json={"name": "words", "to": "note", "target": "my words"}).json()
    assert note["link"] == "/app/notes/my-words"
    listed = c.post(f"/blocs/runs/{run_id}/export", json={"name": "words", "to": "list", "target": "letters"}).json()
    assert listed["link"] == "/app/lists/letters" and listed["detail"] == "2 added"
    no_bot = c.post(f"/blocs/runs/{run_id}/export", json={"name": "words", "to": "telegram"})
    assert no_bot.status_code == 400 and "Telegram" in no_bot.json()["detail"]
    record = bloc.run_state(run_id)
    assert [o.get("exported") for o in record["outputs"]][-4:] == ["offers", "offers", "words", "words"]
    assert c.post("/blocs/runs/nothing/export", json={"name": "x", "to": "note"}).status_code == 404


def test_a_sheet_can_be_deleted_to_the_trash(env, monkeypatch, tmp_path):
    from walaa.core import store

    monkeypatch.setattr(sheets, "SHEETS", tmp_path / "sheets")
    monkeypatch.setattr(store, "TRASH", tmp_path / "trash")
    sheets.save_table("old deals", [{"name": "مكتب", "price": "100"}])
    c = env["client"]
    assert [x["name"] for x in c.get("/sheets").json()] == ["old deals"]
    assert c.delete("/sheets/old deals").json() == {"deleted": "old deals"}
    assert c.get("/sheets").json() == []
    kept = store.list_trash()
    assert [(i["kind"], i["label"]) for i in kept] == [("sheet", "old deals")]
    assert "مكتب" in (tmp_path / "trash" / kept[0]["id"] / "old deals.csv").read_text(encoding="utf-8-sig")
    assert c.delete("/sheets/old deals").status_code == 404
    assert c.delete("/sheets/..%2Fsecrets").status_code in (400, 404)
