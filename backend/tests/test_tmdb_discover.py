"""TMDB discover parsing and `TmdbSource._get`'s retry (#1068).

TV discover is parsed against the recorded pages in fixtures/watching/. No
movie discover page was recorded, so the movie payload is the TV one with the
fields TMDB's discover-movie reference names for films (`title`,
`original_title`, `release_date`) in place of the TV ones: it proves the field
mapping, not a recorded film response. HTTP is a MockTransport, never the
network.
"""

import json
from contextlib import asynccontextmanager
from pathlib import Path

import httpx2
import pytest

from sources import tmdb
from sources.base import SourceError, SourceRateLimited, Throttle
from sources.tmdb import TmdbSource
from sources.tmdb_discover import parse_discover
from tests.test_sources_tmdb import _config

FIXTURES = Path(__file__).parent / "fixtures" / "watching"


def _tv_page(name: str = "discover_tv_hbo_max") -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def _movie_page() -> dict:
    """The TV page re-keyed with TMDB's documented film fields."""
    page = _tv_page()
    renames = {
        "name": "title",
        "original_name": "original_title",
        "first_air_date": "release_date",
    }
    page["results"] = [
        {renames.get(key, key): value for key, value in row.items()}
        for row in page["results"]
    ]
    return page


def test_tv_discover_maps_the_recorded_page():
    rows = parse_discover("tv", _tv_page())
    assert len(rows) == 20
    first = rows[0]
    assert (first.tmdb_id, first.title, first.year) == (502, "Sesame Street", 1969)
    assert (
        first.poster_url
        == "https://image.tmdb.org/t/p/w342/14k9BfZ2p4rQBMeJ5crKTfUZVwD.jpg"
    )
    assert first.snapshot()["vote_average"] == 7.2
    assert first.snapshot()["genre_ids"] == [10762, 35]
    assert first.snapshot()["original_language"] == "en"


def test_movie_discover_reads_title_and_release_date():
    rows = parse_discover("movie", _movie_page())
    assert (rows[0].title, rows[0].year) == ("Sesame Street", 1969)
    assert len(rows) == 20


def test_a_row_without_an_id_or_title_is_skipped():
    page = {"results": [{"id": 1}, {"title": "No id"}, {"id": 2, "title": "Ok"}]}
    assert [r.tmdb_id for r in parse_discover("movie", page)] == [2]


@asynccontextmanager
async def _client(handler):
    yield httpx2.AsyncClient(transport=httpx2.MockTransport(handler))


def _source(monkeypatch, handler) -> TmdbSource:
    monkeypatch.setattr(tmdb.http_pool, "client_for", lambda _name: _client(handler))
    monkeypatch.setattr(tmdb, "RETRY_DELAY", 0)
    source = TmdbSource(_config())
    source._throttle = Throttle(min_interval=0)
    return source


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [429, 500, 503])
async def test_get_retries_once_on_429_or_5xx(monkeypatch, status):
    seen = []

    def handler(request):
        seen.append(request)
        if len(seen) == 1:
            return httpx2.Response(status)
        return httpx2.Response(200, json={"ok": 1})

    source = _source(monkeypatch, handler)
    assert await source._get("/x", {}) == {"ok": 1}
    assert len(seen) == 2


@pytest.mark.asyncio
async def test_get_gives_up_after_one_retry(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx2.Response(429)

    source = _source(monkeypatch, handler)
    with pytest.raises(SourceRateLimited):
        await source._get("/x", {})
    assert len(seen) == 2

    seen.clear()
    source = _source(monkeypatch, lambda r: (seen.append(r), httpx2.Response(502))[1])
    with pytest.raises(SourceError):
        await source._get("/x", {})
    assert len(seen) == 2


@pytest.mark.asyncio
async def test_get_does_not_retry_a_4xx(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx2.Response(404)

    source = _source(monkeypatch, handler)
    with pytest.raises(SourceError):
        await source._get("/x", {})
    assert len(seen) == 1


@pytest.mark.asyncio
async def test_discover_asks_for_flatrate_in_the_us_for_a_service(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx2.Response(200, json=_tv_page())

    source = _source(monkeypatch, handler)
    rows, total_pages = await source.discover("tv", (9, 2100), page=2)
    assert len(rows) == 20 and total_pages == 93
    request = seen[0]
    assert request.url.path == "/3/discover/tv"
    params = dict(request.url.params)
    assert params["with_watch_providers"] == "9|2100"
    assert params["with_watch_monetization_types"] == "flatrate"
    assert params["watch_region"] == "US"
    assert params["page"] == "2"
    sent = tmdb.discover_params((9, 2100), 2)
    assert params == {key: str(value) for key, value in sent.items()}


def test_discover_params_is_the_whole_query():
    assert tmdb.discover_params((8,), 1) == {
        "watch_region": "US",
        "with_watch_providers": "8",
        "with_watch_monetization_types": "flatrate",
        "include_adult": "false",
        "sort_by": "popularity.desc",
        "page": "1",
    }


@pytest.mark.asyncio
async def test_fetch_title_dispatches_on_media_type(monkeypatch):
    paths = []

    def handler(request):
        paths.append(request.url.path)
        body = (FIXTURES / "detail_movie_dune.json").read_text()
        if "/tv/" in request.url.path:
            body = (FIXTURES / "detail_tv_andor.json").read_text()
        return httpx2.Response(200, content=body)

    source = _source(monkeypatch, handler)
    movie = await source.fetch_title("movie", 438631)
    show = await source.fetch_title("tv", 83867)
    assert movie.title and show.title
    assert paths[0].startswith("/3/movie/") and paths[1].startswith("/3/tv/")


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("2", 2.0),
        ("0", 0.0),
        ("120", tmdb.MAX_RETRY_WAIT),
        ("-3", tmdb.RETRY_DELAY),
        ("nan", tmdb.RETRY_DELAY),
        ("inf", tmdb.RETRY_DELAY),
        ("Wed, 21 Oct 2026 07:28:00 GMT", tmdb.RETRY_DELAY),
        (None, tmdb.RETRY_DELAY),
    ],
)
def test_retry_wait_reads_a_sane_retry_after(header, expected):
    headers = {} if header is None else {"retry-after": header}
    response = httpx2.Response(429, headers=headers)
    assert TmdbSource._retry_wait(response) == expected
