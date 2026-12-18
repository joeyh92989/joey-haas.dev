"""TMDB TV mapping (#1064), against the recorded watching fixtures."""

import json
from pathlib import Path

import pytest

from sources import tmdb_tv

FIX = Path(__file__).parent / "fixtures" / "watching"
SHOWS = ["andor", "severance", "the_boys", "the_last_of_us"]


def _load(name: str) -> dict:
    return json.loads((FIX / f"{name}.json").read_text())


def test_search_maps_rows():
    rows = tmdb_tv.parse_search(_load("tv_search"))
    first = rows[0]
    assert first.external_id == "100088"
    assert first.title == "The Last of Us"
    assert first.year == 2023
    assert first.thumbnail_url is not None
    assert first.thumbnail_url.endswith("/dmo6TYuuJgaYinXBPjrgG9mB5od.jpg")
    assert len(rows) <= 10


def test_detail_maps_show_and_drops_specials():
    detail = tmdb_tv.parse_detail(_load("detail_tv_the_boys"))
    meta = detail.source_metadata
    raw = _load("detail_tv_the_boys")
    assert detail.title == raw["name"]
    specials = next(s for s in raw["seasons"] if s["season_number"] == 0)
    assert specials["episode_count"] > 0
    # TMDB's own total already leaves specials out; seasons[] does not.
    assert meta["number_of_episodes"] == raw["number_of_episodes"]
    assert all(s["season_number"] != 0 for s in meta["seasons"])
    assert meta["number_of_seasons"] == len(meta["seasons"])
    assert meta["number_of_episodes"] == sum(
        s["episode_count"] for s in meta["seasons"]
    )


def test_a_show_without_specials_is_counted_whole():
    meta = tmdb_tv.parse_detail(_load("detail_tv_the_last_of_us")).source_metadata
    assert meta["number_of_seasons"] == 2
    assert meta["number_of_episodes"] == 16


@pytest.mark.parametrize("name", SHOWS)
def test_runtime_falls_back_to_last_episode_to_air(name):
    raw = _load(f"detail_tv_{name}")
    assert raw["episode_run_time"] == []
    meta = tmdb_tv.parse_detail(raw).source_metadata
    assert meta["episode_runtime_minutes"] == raw["last_episode_to_air"]["runtime"]


def test_runtime_prefers_episode_run_time():
    raw = _load("detail_tv_andor") | {"episode_run_time": [45]}
    assert tmdb_tv.episode_runtime(raw) == 45


def test_runtime_falls_back_to_season_episodes():
    raw = _load("detail_tv_andor") | {"last_episode_to_air": None}
    assert tmdb_tv.episode_runtime(raw) is None
    season = _load("tv_season_1")
    runtimes = sorted(e["runtime"] for e in season["episodes"] if e.get("runtime"))
    got = tmdb_tv.episode_runtime(raw, season)
    assert runtimes[0] <= got <= runtimes[-1]


def test_keywords_come_from_results_appended_and_standalone():
    appended = tmdb_tv.parse_detail(_load("tv_detail_appended")).source_metadata
    names = [k["name"] for k in _load("tv_keywords")["results"]]
    assert appended["keywords"] == names
    assert tmdb_tv.parse_keywords(_load("tv_keywords")) == names


def test_no_keywords_is_absent():
    raw = _load("detail_tv_andor") | {"keywords": {"results": []}}
    assert "keywords" not in tmdb_tv.parse_detail(raw).source_metadata
