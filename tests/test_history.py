"""Cleaning up run history from the dashboard."""

import json
import time

import pytest
from fastapi.testclient import TestClient

from walaa.core import history
from walaa.web import server


def log(folder, owner_key, owner, status, days_ago=0, ms=None):
    folder.mkdir(parents=True, exist_ok=True)
    ms = ms or int(time.time() * 1000) + len(list(folder.iterdir()))
    started = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - days_ago * 86400))
    f = folder / f"{owner}-{ms}.json"
    f.write_text(json.dumps({owner_key: owner, "status": status, "startedAt": started, "steps": []}), encoding="utf-8")
    return f


def test_clear_filters_and_ids_are_checked(tmp_path):
    a = log(tmp_path, "skill", "find-anime", "done")
    b = log(tmp_path, "skill", "find-anime", "failed", days_ago=40)
    c = log(tmp_path, "skill", "find-anime-iskia", "failed")  # same prefix, other skill
    (tmp_path / "broken-1797790677458.json").write_text("{", encoding="utf-8")
    assert history.clear(tmp_path, "skill", "find-anime", "failed") == 1 and not b.exists() and c.exists()
    assert history.clear(tmp_path, "skill", older_than_days=30) == 0
    assert history.stats(tmp_path, "skill", "find-anime") == {
        "total": 1,
        "done": 1,
        "failed": 0,
        "stopped": 0,
        "waiting": 0,
        "successRate": 100,
        "lastAt": json.loads(a.read_text())["startedAt"],
        "lastStatus": "done",
        "lastScore": None,
    }
    assert history.stats(tmp_path, "skill", "../x")["total"] == 0
    for bad in ("../runs/x-1797790677458", "a/b-1797790677458", "x", ""):
        assert not history.delete_run(tmp_path, bad)
    assert history.delete_run(tmp_path, a.stem) and not a.exists()
    assert history.clear(tmp_path, "skill") == 2  # everything left, the broken log too


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "RUNS", tmp_path / "runs")
    return TestClient(server.app, base_url="http://localhost:4317")


def test_history_api(client, tmp_path):
    runs = tmp_path / "runs"
    keep = log(runs, "skill", "demo-order", "done")
    gone = log(runs, "skill", "demo-order", "failed")
    other = log(runs, "skill", "youtube-search", "failed")
    assert [r["id"] for r in client.get("/runs?skill=demo-order").json()] and all(
        r["skill"] == "demo-order" for r in client.get("/runs?skill=demo-order").json()
    )
    assert client.get("/runs?skill=../x").json() == []
    assert client.post("/runs/clear", json={"skill": "demo-order", "status": "failed"}).json() == {"removed": 1}
    assert keep.exists() and not gone.exists() and other.exists()
    assert client.get("/skills/demo-order/stats").json()["successRate"] == 100
    assert client.delete(f"/runs/{other.stem}").status_code == 200 and not other.exists()
    assert client.delete("/runs/..%2Fsettings").status_code == 404
    assert client.post("/runs/clear", json={"status": "bad"}).status_code == 422


def test_bloc_history_api(client):
    from walaa.blocs import lang as bloc

    f = log(bloc.BLOC_RUNS, "bloc", "hello", "done")
    assert bloc.runs()[0]["file"] == f.stem
    assert client.delete(f"/blocs/runs/{f.stem}").status_code == 200 and not f.exists()
    log(bloc.BLOC_RUNS, "bloc", "hello", "done", days_ago=10)
    log(bloc.BLOC_RUNS, "bloc", "other", "done")
    assert client.post("/blocs/runs/clear", json={"olderThanDays": 7}).json() == {"removed": 1}
    assert client.post("/blocs/runs/clear", json={"bloc": "other"}).json() == {"removed": 1}
