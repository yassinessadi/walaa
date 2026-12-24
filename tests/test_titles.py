"""Top titles of a year (AniList, TMDB), saving tables, tool keys, Telegram /top, the
old import names, and running in Docker."""

import pytest

from tests.test_remote import FakeAPI, bot, button, env, msg, pair  # noqa: F401 (fixtures)
from walaa.core import vault
from walaa.tools import registry as toolkit
from walaa.tools import sheets as sheet_tool
from walaa.tools import titles


@pytest.fixture(autouse=True)
def sheet_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(sheet_tool, "SHEETS", tmp_path / "sheets")
    return tmp_path / "sheets"


class Reply:
    def __init__(self, data, status=200):
        self.data, self.status_code = data, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(self.status_code)

    def json(self):
        return self.data


def anime(i, title, score, popularity, year=2026):
    return {
        "id": i,
        "title": {"english": title, "romaji": title + " (romaji)", "native": "ネイティブ"},
        "averageScore": score,
        "popularity": popularity,
        "genres": ["Action", "Drama"],
        "episodes": 12,
        "siteUrl": f"https://anilist.co/anime/{i}",
        "coverImage": {"large": f"https://s4.anilist.co/{i}.jpg"},
        "startDate": {"year": year},
        "description": "A <b>great</b> story.",
    }


class AniList:
    def __init__(self, media):
        self.media, self.posts = media, []

    def post(self, url, json=None, timeout=None):
        self.posts.append(json["variables"])
        return Reply({"data": {"Page": {"media": self.media if json["variables"]["page"] == 1 else []}}})


def drama(i, name, avg, votes, date="2026-03-01", poster="/p.jpg"):
    return {
        "id": i,
        "name": name,
        "original_name": "드라마",
        "vote_average": avg,
        "vote_count": votes,
        "first_air_date": date,
        "genre_ids": [18, 10749, 10764],
        "poster_path": poster,
        "overview": "Love and law.",
    }


class Tmdb:
    def __init__(self, results, status=200):
        self.results, self.status, self.asked = results, status, []

    def get(self, url, params=None, headers=None, timeout=None):
        self.asked.append((url, params, headers))
        return Reply({"results": self.results, "total_pages": 1}, self.status)


# ------------------------------------------------------------------ ranking


def test_anime_by_weighted_score():
    http = AniList(
        [
            anime(1, "Tiny but perfect", 98, 300),  # very few people rated it: pulled toward the average
            anime(2, "Frieren Season 2", 87, 243528),
            anime(3, "Re:ZERO Season 4", 90, 163766),
            anime(4, "From last year", 95, 500000, year=2025),  # started in another year: left out
            anime(5, "No score yet", None, 90000),
            *[anime(10 + i, f"Ordinary {i}", 70, 20000) for i in range(5)],
        ]
    )
    top = titles.top_titles({"kind": "anime", "year": "2026", "count": 3}, http=http)
    assert [t["title"] for t in top] == ["Re:ZERO Season 4", "Frieren Season 2", "Tiny but perfect"]
    assert http.posts[0] == {"from": 20260000, "to": 20270000, "page": 1}
    first = top[0]
    assert first == {
        **first,
        "rank": 1,
        "score": 9.0,
        "votes": 163766,
        "genres": "Action, Drama",
        "source": "AniList",
        "url": "https://anilist.co/anime/3",
        "about": "A great story.",
        "original_title": "ネイティブ",
        "verdict": "",
    }
    assert list(first) == list(titles.COLUMNS)


def test_dramas_need_a_tmdb_key_and_use_it():
    with pytest.raises(toolkit.ToolError, match="add your free TMDB API key"):
        titles.top_titles({"kind": "k-drama", "year": 2026}, http=Tmdb([]))
    vault.put(titles.TMDB_KEY, "abc123def456")
    http = Tmdb(
        [
            drama(1, "Hit", 8.9, 900),
            drama(2, "Niche", 9.8, 3),
            drama(3, "Old one", 9.0, 5000, date="2025-01-01"),
            drama(4, "Bad poster", 8.0, 800, poster="../x"),
            *[drama(10 + i, f"Ordinary {i}", 7.0, 500) for i in range(4)],
        ]
    )
    top = titles.top_titles({"kind": "Korean drama", "year": 2026, "count": 5}, http=http)
    url, params, headers = http.asked[0]
    assert url.endswith("/discover/tv") and params["api_key"] == "abc123def456" and "Authorization" not in headers
    assert (
        params["with_origin_country"] == "KR"
        and params["with_original_language"] == "ko"
        and params["first_air_date_year"] == 2026
    )
    assert "10764" in params["without_genres"] and "16" in params["without_genres"]  # no reality shows, no animation
    assert [t["title"] for t in top][:3] == ["Hit", "Bad poster", "Niche"]
    assert top[0]["url"] == "https://www.themoviedb.org/tv/1" and top[0]["image"] == "https://image.tmdb.org/t/p/w342/p.jpg"
    assert top[0]["genres"] == "Drama, Romance" and top[1]["image"] == ""


def test_a_read_token_goes_in_a_header_and_a_bad_key_is_explained():
    vault.put(titles.TMDB_KEY, "eyJhbGciOiJIUzI1NiJ9.token")
    http = Tmdb([drama(1, "A", 8, 100)])
    titles.top_titles({"kind": "movie", "year": 2024}, http=http)
    url, params, headers = http.asked[0]
    assert url.endswith("/discover/movie") and params["primary_release_year"] == 2024 and "api_key" not in params
    assert headers["Authorization"] == "Bearer eyJhbGciOiJIUzI1NiJ9.token"
    with pytest.raises(toolkit.ToolError, match="didn't accept the key"):
        titles.top_titles({"kind": "movie", "year": 2024}, http=Tmdb([], status=401))


def test_unknown_kinds_and_years_are_handled():
    with pytest.raises(toolkit.ToolError, match="kind is one of"):
        titles.top_titles({"kind": "podcast"}, http=AniList([]))
    assert titles.year_of("abc") >= 2026 and titles.year_of("1850") == 1900


def test_the_long_search_adds_reviews_and_verdicts():
    top = [{"title": "Re:ZERO", "year": 2026}, {"title": "Frieren", "year": 2026}]
    searched, sent = [], {}

    def search(q):
        searched.append(q)
        return [{"url": f"https://reviews.example/{len(searched)}", "snippet": "Gorgeous and tense."}]

    def ask(system, schema, content, max_tokens=None):
        sent["content"] = content
        return {"items": [{"n": 1, "verdict": "Reviewers love its tension."}, {"n": 9, "verdict": "out of range"}]}

    out = titles.look_deeper("anime", top, search=search, ask=ask)
    assert searched == ["Re:ZERO 2026 anime review", "Frieren 2026 anime review"]
    assert out[0]["verdict"] == "Reviewers love its tension." and "verdict" not in out[1]
    assert out[0]["reviews"] == "https://reviews.example/1" and "Gorgeous and tense." in sent["content"]
    failing = titles.look_deeper("anime", [{"title": "X", "year": 2026}], search=search, ask=lambda *a, **k: 1 / 0)
    assert failing[0]["reviews"]  # the AI failing doesn't lose the list


def test_top_can_save_its_table(sheet_dir):
    titles.top_titles(
        {"kind": "anime", "year": 2026, "sheet": "top anime 2026"}, http=AniList([anime(1, "=cmd|' /C calc'!A0", 85, 9000)])
    )
    rows = toolkit.call("sheet", "read", {"sheet": "top anime 2026"})
    assert rows[0]["title"].startswith("'=")  # never a formula in Excel
    assert list(rows[0])[:3] == ["rank", "title", "original_title"]


def test_sheet_save_replaces_a_table_and_checks_it():
    toolkit.call("sheet", "add_row", {"sheet": "t", "old": "x"})
    out = toolkit.call("sheet", "save", {"sheet": "t", "rows": [{"a": 1}, {"a": 2, "b": "y"}]})
    assert out["rows"] == 2 and toolkit.call("sheet", "read", {"sheet": "t"}) == [{"a": "1", "b": ""}, {"a": "2", "b": "y"}]
    with pytest.raises(toolkit.ToolError, match="list of rows"):
        toolkit.call("sheet", "save", {"sheet": "t", "rows": "nope"})


# ------------------------------------------------------------------ keys, Telegram


def test_a_tool_key_is_saved_never_shown(env):
    c = env["client"]
    titles_tool = next(t for t in c.get("/tools").json()["tools"] if t["name"] == "titles")
    assert titles_tool["key"] == {
        "label": "TMDB API key (for dramas, series and movies)",
        "help": "https://www.themoviedb.org/settings/api",
        "required": False,  # anime works without it
        "set": False,
        "hint": "",
        "env": "TMDB_API_KEY",
        "fromEnv": False,
    }
    r = c.put("/tools/titles/key", json={"value": "  abcdef123456  "})
    assert r.status_code == 200 and r.json()["key"]["set"] and "abcdef123456" not in r.text
    assert vault.get(titles.TMDB_KEY) == "abcdef123456"
    assert c.put("/tools/web/key", json={"value": "abcdefgh"}).status_code == 404  # a tool without a key
    assert c.delete("/tools/titles/key").json()["key"]["set"] is False


@pytest.fixture
def now(bot, monkeypatch):
    monkeypatch.setattr(bot, "background", lambda fn, *args: fn(*args))
    pair(bot)
    return bot


def test_telegram_understands_top_requests_without_an_ai(now, monkeypatch):
    from walaa.channels import telegram

    assert telegram.top_request("top kdrama in 2026") == "kdrama 2026"
    assert telegram.top_request("What are the best movies of 2024?") == "movie 2024"
    assert telegram.top_request("I like anime") is None
    calls = []
    top = [
        {
            "rank": 1,
            "title": "Hit",
            "year": 2026,
            "score": 8.9,
            "votes": 1200,
            "genres": "Drama",
            "url": "https://www.themoviedb.org/tv/1",
            "source": "TMDB",
        }
    ]
    monkeypatch.setattr(toolkit, "call", lambda t, a, v, approve=None: calls.append((t, a, v)) or top)
    now.handle(msg("top kdrama in 2026", mid=4))
    assert calls[0] == ("titles", "top", {"kind": "kdrama", "year": "2026", "count": 10})
    assert "1. Hit (2026) ★8.9 · 1,200 votes" in now.api.last() and "ratings from TMDB" in now.api.last()
    save, daily = [b["callback_data"] for b in now.api.sent()[-1]["reply_markup"]["inline_keyboard"][0]]
    now.handle(button(save))
    assert calls[-1] == (
        "titles",
        "top",
        {"kind": "kdrama", "year": 2026, "count": 10, "deep": "yes", "sheet": "top kdrama 2026"},
    )
    assert "Saved with reviews in the sheet “top kdrama 2026”" in now.api.last()


def test_the_daily_top_example_is_a_valid_bloc():
    from pathlib import Path

    from walaa.blocs import lang as bloc

    js = (Path(bloc.__file__).parent.parent.parent / "frontend" / "src" / "editor" / "examples.ts").read_text(encoding="utf-8")
    code = js[js.index('`bloc "Top K-dramas"') + 1 :]
    info = bloc.check(code[: code.index("`")])
    assert info["ok"] and info["when"] == "daily at 09:00"
    assert "titles.top" in bloc.REFERENCE and "sheet.save" in bloc.REFERENCE


# ------------------------------------------------------------------ the new layout and Docker


def test_old_module_names_still_work():
    import walaa
    from walaa.blocs import lang

    assert walaa.bloc is lang and walaa.toolkit is toolkit
    from walaa import skill as sk  # noqa: F401 (the old name, as older scripts write it)

    with pytest.raises(AttributeError):
        walaa.nothing_here  # noqa: B018


def test_docker_mode_is_headless_and_cannot_sign_in(env, monkeypatch):
    from walaa.skills import runner

    monkeypatch.setenv("WALAA_HEADLESS_ONLY", "1")
    assert runner.headless_only()
    assert env["client"].post("/signin", json={"url": "https://mail.google.com"}).status_code == 400
    with pytest.raises(SystemExit, match="needs a window"):
        runner.sign_in("https://mail.google.com")


def test_docker_defaults_come_from_the_environment(tmp_path):
    import os
    import subprocess
    import sys

    code = "from walaa.core import settings as s; print(s.searxng_url(), s.search_engine(), s.local_url())"
    env = {
        **os.environ,
        "WALAA_DATA": str(tmp_path),
        "WALAA_SEARXNG_URL": "http://searxng:8080",
        "WALAA_SEARCH_ENGINE": "searxng",
        "WALAA_LOCAL_URL": "http://host.docker.internal:11434/v1",
    }
    out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, check=True).stdout.split()
    assert out == ["http://searxng:8080", "searxng", "http://host.docker.internal:11434/v1"]
