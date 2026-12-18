"""`TmdbSource.watch_providers` (#1070): the US flatrate provider ids of a title,
parsed from the recorded `/tv/{id}/watch/providers` responses
(fixtures/watching/providers_*.json). HTTP is a MockTransport, never the network.
"""

import json
from contextlib import asynccontextmanager
from pathlib import Path

import httpx2
import pytest

from sources import tmdb
from sources.base import SourceError, SourceNotConfigured, Throttle
from sources.tmdb import TmdbSource, parse_watch_providers
from tests.test_sources_tmdb import _config

FIXTURES = Path(__file__).parent / "fixtures" / "watching"


def _recorded(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def _source(monkeypatch, handler) -> TmdbSource:
    @asynccontextmanager
    async def client_for(_name):
        yield httpx2.AsyncClient(transport=httpx2.MockTransport(handler))

    monkeypatch.setattr(tmdb.http_pool, "client_for", client_for)
    source = TmdbSource(_config())
    source._throttle = Throttle(min_interval=0)
    return source


def test_a_recorded_response_gives_its_us_flatrate_ids():
    assert parse_watch_providers(_recorded("providers_andor")) == {337}
    # Prime and its ad tier are both flatrate; the "ads" row (613) is not.
    assert parse_watch_providers(_recorded("providers_the_boys")) == {9, 2100}


def test_a_title_with_no_us_row_or_no_flatrate_is_empty():
    assert (
        parse_watch_providers({"id": 1, "results": {"GB": {"flatrate": []}}}) == set()
    )
    assert (
        parse_watch_providers({"results": {"US": {"rent": [{"provider_id": 2}]}}})
        == set()
    )
    assert parse_watch_providers({}) == set()


@pytest.mark.asyncio
async def test_watch_providers_asks_the_media_types_providers_path(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request.url.path)
        return httpx2.Response(200, json=_recorded("providers_andor"))

    source = _source(monkeypatch, handler)
    assert await source.watch_providers("tv", 83867) == {337}
    assert seen == ["/3/tv/83867/watch/providers"]


@pytest.mark.asyncio
async def test_a_failed_call_raises_and_is_retried_once(monkeypatch):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx2.Response(500)

    source = _source(monkeypatch, handler)
    monkeypatch.setattr(tmdb, "RETRY_DELAY", 0)
    with pytest.raises(SourceError):
        await source.watch_providers("movie", 5)
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_without_a_token_it_raises_not_configured():
    with pytest.raises(SourceNotConfigured):
        await TmdbSource(_config(token=None)).watch_providers("tv", 1)
