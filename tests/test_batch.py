"""Repeat for each row: one run of a skill per row of a table."""

import base64
import io

import pytest
from fastapi.testclient import TestClient

from walaa.skills import batch, runner, schedules
from walaa.skills import build as sk
from walaa.web import server


@pytest.fixture
def skill(tmp_path, monkeypatch):
    monkeypatch.setattr(batch, "BATCHES", tmp_path / "batches")
    for mod in (sk, runner, server, schedules):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
    s = {
        "version": sk.SKILL_VERSION,
        "name": "order",
        "task": "New order",
        "learnedFrom": 1,
        "createdAt": "2026-12-24T00:00:00+00:00",
        "allowedHosts": ["shop.example"],
        "variables": {"customer": {"label": "Customer name", "default": "Sara"}, "amount": {"label": "Amount", "default": "1"}},
        "warnings": [],
        "steps": [{"action": "goto", "url": "https://shop.example/", "description": "Open"}],
    }
    sk.save_skill(s)
    return s


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def test_a_csv_from_excel_with_semicolons_and_arabic():
    text = "\ufeffCustomer Name;Amount;Note\nكريم;990;\nSara;450;fragile\n;;\n"
    t = batch.table_from_file("orders.csv", b64(text.encode("utf-8")))
    assert t["columns"] == ["Customer Name", "Amount", "Note"]
    assert t["rows"] == [
        {"Customer Name": "كريم", "Amount": "990", "Note": ""},
        {"Customer Name": "Sara", "Amount": "450", "Note": "fragile"},
    ]


def test_an_excel_file():
    from openpyxl import Workbook

    wb = Workbook()
    wb.active.append(["customer", "amount"])
    wb.active.append(["Karim", 990])
    buf = io.BytesIO()
    wb.save(buf)
    t = batch.table_from_file("orders.xlsx", b64(buf.getvalue()))
    assert t["rows"] == [{"customer": "Karim", "amount": "990"}]


@pytest.mark.parametrize(
    "name, data, why",
    [("orders.pdf", b"x", "Excel"), ("orders.csv", b"only,a,header\n", "no rows"), ("big.csv", b"a\n" + b"x\n" * 501, "at most")],
)
def test_tables_it_refuses(name, data, why):
    with pytest.raises(batch.BatchError, match=why):
        batch.table_from_file(name, b64(data))


def test_columns_fill_values_by_their_names(skill):
    assert batch.suggest(skill, ["Customer Name", "AMOUNT", "Note"]) == {"customer": "Customer Name", "amount": "AMOUNT"}
    assert batch.suggest(skill, ["Client", "Total"]) == {"customer": None, "amount": None}


def rows():
    return [{"Customer": "Karim", "Total": "990"}, {"Customer": "Sara", "Total": "450"}, {"Customer": "Ali", "Total": "10"}]


def test_each_row_is_one_run_and_a_failed_row_doesnt_stop_the_others(skill):
    b = batch.create(skill, rows(), {"customer": "Customer", "amount": "Total"}, columns=["Customer", "Total"])
    seen = []

    def fake_run(entry):
        seen.append(entry["values"])
        entry["logId"] = f"order-{len(seen)}"
        status = "failed" if entry["values"]["customer"] == "Sara" else "done"
        return schedules.RunResult(status, {"read": {"order": f"#{len(seen)}"}})

    done = batch.run(b["id"], run_entry=fake_run, log=lambda _: None)
    assert seen == [
        {"customer": "Karim", "amount": "990"},
        {"customer": "Sara", "amount": "450"},
        {"customer": "Ali", "amount": "10"},
    ]
    assert [r["status"] for r in done["rows"]] == ["done", "failed", "done"] and done["status"] == "done"
    assert done["rows"][0]["read"] == {"order": "#1"} and done["rows"][0]["run"] == "order-1"
    report = batch.report_csv(b["id"])
    assert report.startswith("\ufeffCustomer,Total,result,order") and "Sara,450,failed,#2" in report
    again = batch.again(b["id"])
    assert [r["values"]["customer"] for r in again["rows"]] == ["Sara"]


def test_stop_on_a_question_ends_the_batch(skill):
    b = batch.create(skill, rows(), {"customer": "Customer"})
    statuses = iter(["done", "stopped", "done"])
    done = batch.run(b["id"], run_entry=lambda e: next(statuses), log=lambda _: None)
    assert [r["status"] for r in done["rows"]] == ["done", "stopped", "waiting"] and done["status"] == "stopped"


def test_stop_between_rows(skill):
    b = batch.create(skill, rows(), {"customer": "Customer"})

    def run_then_stop(entry):
        batch.stop(b["id"])
        return "done"

    done = batch.run(b["id"], run_entry=run_then_stop, log=lambda _: None)
    assert [r["status"] for r in done["rows"]] == ["done", "waiting", "waiting"] and done["status"] == "stopped"


def test_a_batch_needs_a_column_for_a_real_value(skill):
    with pytest.raises(batch.BatchError, match="at least one"):
        batch.create(skill, rows(), {"customer": None})
    with pytest.raises(batch.BatchError, match="Not values"):
        batch.create(skill, rows(), {"price": "Total"})
    with pytest.raises(batch.BatchError, match="No column"):
        batch.create(skill, rows(), {"customer": "Name"})


def test_over_the_api(skill, monkeypatch):
    started = []
    monkeypatch.setattr(server, "start_batch", started.append)
    client = TestClient(server.app, base_url="http://localhost:4317")
    t = client.post(
        "/skills/order/batch/table",
        json={"source": "file", "name": "o.csv", "content": b64(b"Customer name,amount\nKarim,990\n")},
    )
    assert t.status_code == 200 and t.json()["mapping"] == {"customer": "Customer name", "amount": "amount"}
    assert client.post("/skills/order/batch/table", json={"source": "file", "name": "o.pdf", "content": ""}).status_code == 400
    r = client.post("/skills/order/batches", json={"rows": t.json()["rows"], "mapping": t.json()["mapping"]})
    assert r.status_code == 200 and r.json()["rows"] == 1 and started == [r.json()["id"]]
    listed = client.get("/skills/order/batches").json()["batches"]
    assert listed[0]["id"] == r.json()["id"] and listed[0]["status"] == "waiting"
    full = client.get(f"/batches/{r.json()['id']}").json()
    assert full["rows"][0]["values"] == {"customer": "Karim", "amount": "990"}
    report = client.get(f"/batches/{r.json()['id']}/report.csv")
    assert report.status_code == 200 and "Karim" in report.text
    assert client.get("/batches/nothere1").status_code == 404
    assert client.post("/skills/order/batches", json={"rows": [{"a": "1"}], "mapping": {"customer": "b"}}).status_code == 400


def test_the_report_has_what_each_run_found(skill):
    rows = [{"Name": "cats"}, {"Name": "dogs"}]
    b = batch.create(skill, rows, {"customer": "Name"})

    def fake_run(entry):
        word = entry["values"]["customer"]
        found = [{"text": f"Best {word} video {k}", "url": f"https://shop.example/{word}/{k}"} for k in range(1, 6)]
        title = f"{word} - results"
        return schedules.RunResult("done", {"title": title, "url": f"https://shop.example/?q={word}", "found": found})

    batch.run(b["id"], run_entry=fake_run, log=lambda line: None)
    got = batch.get(b["id"])["rows"][0]
    assert got["page"]["title"] == "cats - results" and len(got["found"]) == batch.MAX_FOUND
    lines = batch.report_csv(b["id"]).lstrip("\ufeff").splitlines()
    assert lines[0] == "Name,result,ended on,address,found 1,found 1 link,found 2,found 2 link,found 3,found 3 link"
    assert lines[2].startswith(
        "dogs,done,dogs - results,https://shop.example/?q=dogs,Best dogs video 1,https://shop.example/dogs/1"
    )


def test_a_run_log_says_what_it_found_at_its_end(tmp_path, monkeypatch):
    import json

    monkeypatch.setattr(schedules, "RUNS", tmp_path)
    page = {"title": "cats", "url": "https://shop.example/?q=cats", "found": [{"text": "Cats 1", "url": "https://x/1"}, "bad"]}
    (tmp_path / "order-1.json").write_text(json.dumps({"read": {}, "page": page}), encoding="utf-8")
    r = schedules.results_of("order-1", "done")
    assert r.data["found"] == [{"text": "Cats 1", "url": "https://x/1"}] and r.data["url"].endswith("cats")
