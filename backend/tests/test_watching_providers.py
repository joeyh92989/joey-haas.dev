"""Base provider ids, checked against the recorded TMDB fixtures.

The fixtures are real responses (backend/scripts/record_watching_fixtures.py),
so these tests prove the constant matches what TMDB returns and that leaving
add-on channels and free-with-ads out is a choice, not an absence in the data.
"""

import json
from pathlib import Path

import pytest

from sources.watching_providers import BASE_PROVIDER_IDS

FIXTURES = Path(__file__).parent / "fixtures" / "watching"
PROVIDER_LISTS = ["provider_list_tv_us", "provider_list_movie_us"]
SHOWS = ["andor", "severance", "the_boys", "the_last_of_us"]


def _load(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def _names_by_id(list_name: str) -> dict[int, str]:
    return {p["provider_id"]: p["provider_name"] for p in _load(list_name)["results"]}


@pytest.mark.parametrize("list_name", PROVIDER_LISTS)
@pytest.mark.parametrize("name,provider_id", BASE_PROVIDER_IDS.items())
def test_base_provider_matches_recorded_list(list_name, name, provider_id):
    assert _names_by_id(list_name).get(provider_id) == name


@pytest.mark.parametrize("list_name", PROVIDER_LISTS)
def test_add_ons_and_free_with_ads_exist_but_are_excluded(list_name):
    recorded = _names_by_id(list_name)
    channels = {i for i, n in recorded.items() if "Channel" in n}
    assert 1825 in channels
    assert 613 in recorded
    excluded = channels | {613}
    assert excluded.isdisjoint(BASE_PROVIDER_IDS.values())


def test_prime_tiers_in_the_boys_buckets():
    us = _load("providers_the_boys")["results"]["US"]
    assert 613 in {p["provider_id"] for p in us["ads"]}
    assert {9, 2100} <= {p["provider_id"] for p in us["flatrate"]}


def test_last_of_us_add_on_channel_is_flatrate():
    us = _load("providers_the_last_of_us")["results"]["US"]
    assert 1825 in {p["provider_id"] for p in us["flatrate"]}


def test_appended_keywords_nest_under_results():
    appended = _load("tv_detail_appended")
    assert "results" in appended["keywords"]
    assert "keywords" not in appended["keywords"]
    assert appended["keywords"]["results"] == _load("tv_keywords")["results"]
    assert "US" in appended["watch/providers"]["results"]


@pytest.mark.parametrize("show", SHOWS)
def test_episode_run_time_is_empty_for_recorded_shows(show):
    assert _load(f"detail_tv_{show}")["episode_run_time"] == []
