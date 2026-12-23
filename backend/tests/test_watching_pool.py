"""The streaming pool (watching_pool.py, #1068): the pure build step, the writer,
and `POST /api/watching/jobs/pool`.

Discover answers are the recorded pages (fixtures/watching/discover_*.json: one
per TV service, and the Netflix film page for every film query); details are the
recorded detail fixtures. HTTP is a MockTransport, never the network.
"""

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import func, select
from starlette.middleware.sessions import SessionMiddleware

import watching_pool
from models import ItemType, StreamingPool
from sources import tmdb
from sources.base import SourceError, SourceRateLimited, Throttle
from sources.tmdb import TmdbSource
from sources.tmdb_discover import DiscoverRow
from sources.watching_providers import POOL_SERVICES
from tests.test_sources_tmdb import _config
from watching_pool import Candidate, Existing, merge_discover, plan_details
from watching_pool_routes import PoolDeps, install

FIXTURES = Path(__file__).parent / "fixtures" / "watching"
NOW = datetime(2026, 12, 21, 0, 17, tzinfo=UTC)


def _row(tmdb_id: int, popularity: float = 1.0) -> DiscoverRow:
    return DiscoverRow(
        tmdb_id=tmdb_id,
        title=f"T{tmdb_id}",
        year=2020,
        poster_url=None,
        vote_average=7.0,
        vote_count=10,
        popularity=popularity,
        original_language="en",
        genre_ids=(18,),
    )


# --- pure build step ------------------------------------------------------------


def test_services_come_from_the_discover_that_held_the_title():
    found = merge_discover(
        {
            ("prime", "tv"): [_row(1), _row(2)],
            ("hbo_max", "tv"): [_row(2)],
            ("hbo_max", "movie"): [_row(2)],
        }
    )
    assert found[("tv", 1)].services == ("prime",)
    assert found[("tv", 2)].services == ("hbo_max", "prime")
    # Film and TV ids overlap: the same number as a film is its own title.
    assert found[("movie", 2)].services == ("hbo_max",)


def test_plan_details_takes_new_titles_then_stale_ones_within_the_cap():
    candidates = {
        ("tv", 1): Candidate("tv", 1, {"popularity": 5.0}, ("prime",)),
        ("tv", 2): Candidate("tv", 2, {"popularity": 50.0}, ("prime",)),
        ("tv", 3): Candidate("tv", 3, {"popularity": 9.0}, ("prime",)),
        ("tv", 4): Candidate("tv", 4, {"popularity": 9.0}, ("prime",)),
    }
    existing = {
        ("tv", 3): Existing({}, NOW - timedelta(days=31)),  # stale
        ("tv", 4): Existing({}, NOW - timedelta(days=29)),  # fresh
    }
    assert plan_details(candidates, existing, NOW, cap=10) == [
        ("tv", 2),
        ("tv", 1),
        ("tv", 3),
    ]
    assert plan_details(candidates, existing, NOW, cap=2) == [("tv", 2), ("tv", 1)]


def test_a_title_with_no_detail_fetched_at_is_new():
    candidates = {("tv", 1): Candidate("tv", 1, {}, ("prime",))}
    existing = {("tv", 1): Existing({"title": "x"}, None)}
    assert plan_details(candidates, existing, NOW, cap=5) == [("tv", 1)]


def test_build_rows_keeps_known_detail_and_stamps_what_was_fetched():
    candidates = {
        ("tv", 1): Candidate(
            "tv", 1, {"title": "One", "vote_average": 8.0}, ("prime",)
        ),
        ("tv", 2): Candidate("tv", 2, {"title": "Two"}, ("hbo_max",)),
        ("tv", 3): Candidate("tv", 3, {"title": "Three"}, ("hbo_max",)),
    }
    fetched_before = NOW - timedelta(days=3)
    existing = {
        ("tv", 1): Existing({"genres": ["Drama"], "vote_average": 1.0}, fetched_before),
        ("tv", 9): Existing({"title": "Gone"}, fetched_before),
    }
    rows = {
        (r.media_type, r.tmdb_id): r
        for r in watching_pool.build_rows(
            candidates, existing, {("tv", 2): {"genres": ["Sci-Fi"]}}, NOW
        )
    }
    # Known detail stays, discover's fresher fields win, the stamp is kept.
    one = rows[("tv", 1)]
    assert one.snapshot == {"genres": ["Drama"], "title": "One", "vote_average": 8.0}
    assert one.detail_fetched_at == fetched_before
    # A fetched one is stamped now; an unfetched new one waits with no stamp.
    assert rows[("tv", 2)].snapshot == {"title": "Two", "genres": ["Sci-Fi"]}
    assert rows[("tv", 2)].detail_fetched_at == NOW
    assert rows[("tv", 3)].detail_fetched_at is None
    assert all(r.last_seen_at == NOW for r in rows.values())
    # A title that left every service is not in the new pool.
    assert ("tv", 9) not in rows


# --- the build over a source ------------------------------------------------------


class FakeSource:
    """A PoolSource: discover answers per (provider ids, media type, page)."""

    def __init__(self, pages=None, fail_detail=(), rate_limit_after=None):
        self.pages = pages or {}
        self.discover_calls = []
        self.detail_calls = []
        self.fail_detail = set(fail_detail)
        self.rate_limit_after = rate_limit_after

    def configured(self) -> bool:
        return True

    async def discover(self, media_type, provider_ids, page):
        self.discover_calls.append((media_type, provider_ids, page))
        rows = self.pages.get((media_type, provider_ids, page))
        if rows is None:
            # A filler title (popularity 0, so it sorts after any test row) on
            # page 1, so every service and type answers something.
            rows = [_row(1000 + len(self.discover_calls), 0.0)] if page == 1 else []
        return rows, 5

    async def fetch_title(self, media_type, tmdb_id):
        from sources.base import SourceDetail

        self.detail_calls.append((media_type, tmdb_id))
        if (
            self.rate_limit_after is not None
            and len(self.detail_calls) > self.rate_limit_after
        ):
            raise SourceRateLimited("tmdb", "slow down")
        if (media_type, tmdb_id) in self.fail_detail:
            raise SourceError("tmdb", "HTTP 404 from TMDB")
        return SourceDetail(
            external_id=str(tmdb_id),
            title=f"T{tmdb_id}",
            source_metadata={"genres": ["Drama"], "runtime_minutes": 50},
        )


@pytest.mark.asyncio
async def test_discover_runs_per_service_and_type_five_pages():
    source = FakeSource()
    source.pages[("tv", (1899,), 1)] = [_row(1)]
    result = await watching_pool.build(source, {}, NOW, detail_cap=0)
    # 3 services x 2 types x 5 pages.
    assert len(source.discover_calls) == 30
    ids = {c[1] for c in source.discover_calls}
    assert ids == set(POOL_SERVICES.values())
    assert {c[2] for c in source.discover_calls} == {1, 2, 3, 4, 5}
    assert ("tv", 1, ("hbo_max",)) in [
        (r.media_type, r.tmdb_id, r.services) for r in result.rows
    ]


@pytest.mark.asyncio
async def test_discover_stops_at_the_last_page():
    class Short(FakeSource):
        async def discover(self, media_type, provider_ids, page):
            self.discover_calls.append((media_type, provider_ids, page))
            return ([_row(page)] if page == 1 else []), 2

    source = Short()
    await watching_pool.build(source, {}, NOW, detail_cap=0)
    # Two pages per (service, type), then stop: 6 x 2.
    assert len(source.discover_calls) == 12


@pytest.mark.asyncio
async def test_a_discover_failure_fails_the_build():
    class Broken(FakeSource):
        async def discover(self, media_type, provider_ids, page):
            raise SourceError("tmdb", "HTTP 500 from TMDB")

    with pytest.raises(watching_pool.PoolError):
        await watching_pool.build(Broken(), {}, NOW)


@pytest.mark.asyncio
async def test_an_empty_discover_is_a_failure_not_an_empty_pool():
    class Empty(FakeSource):
        async def discover(self, media_type, provider_ids, page):
            return [], 5

    with pytest.raises(watching_pool.PoolError):
        await watching_pool.build(Empty(), {}, NOW)


@pytest.mark.asyncio
async def test_one_service_with_no_titles_fails_the_build():
    # Otherwise the swap would silently drop that service from the pool.
    class NoDisney(FakeSource):
        async def discover(self, media_type, provider_ids, page):
            if provider_ids == POOL_SERVICES["disney_plus"]:
                return [], 5
            return await super().discover(media_type, provider_ids, page)

    with pytest.raises(watching_pool.PoolError, match="no titles"):
        await watching_pool.build(NoDisney(), {}, NOW)


@pytest.mark.asyncio
async def test_five_failed_details_in_a_row_end_the_detail_phase():
    source = FakeSource(fail_detail={("tv", i) for i in range(1, 9)})
    source.pages[("tv", (1899,), 1)] = [
        _row(i, popularity=100 - i) for i in range(1, 9)
    ]
    result = await watching_pool.build(source, {}, NOW, detail_cap=8)
    assert len(source.detail_calls) == watching_pool.DETAIL_FAILURE_LIMIT
    assert result.details_fetched == 0
    # A success resets the count.
    source = FakeSource(fail_detail={("tv", i) for i in (1, 2, 3, 4, 6, 7, 8, 9)})
    source.pages[("tv", (1899,), 1)] = [
        _row(i, popularity=100 - i) for i in range(1, 11)
    ]
    result = await watching_pool.build(source, {}, NOW, detail_cap=10)
    assert len(source.detail_calls) == 10 and result.details_fetched == 2


@pytest.mark.asyncio
async def test_the_detail_phase_stops_at_its_deadline():
    ticks = iter(range(0, 10_000, 100))
    source = FakeSource()
    source.pages[("tv", (1899,), 1)] = [
        _row(i, popularity=100 - i) for i in range(1, 9)
    ]
    result = await watching_pool.build(
        source, {}, NOW, detail_cap=8, clock=lambda: float(next(ticks))
    )
    # Clock reads: start 0, then 100, 200 ok, 300 > 240 stops after two details.
    assert len(source.detail_calls) == 2
    assert result.details_fetched == 2


@pytest.mark.asyncio
async def test_details_are_capped_and_a_failed_or_limited_one_is_skipped():
    source = FakeSource(fail_detail={("tv", 2)})
    source.pages[("tv", (1899,), 1)] = [
        _row(i, popularity=100 - i) for i in range(1, 8)
    ]
    result = await watching_pool.build(source, {}, NOW, detail_cap=4)
    assert source.detail_calls == [("tv", 1), ("tv", 2), ("tv", 3), ("tv", 4)]
    stamped = {r.tmdb_id for r in result.rows if r.detail_fetched_at}
    assert stamped == {1, 3, 4}  # 2 failed; 5 to 7 are over the cap
    assert result.details_fetched == 3

    limited = FakeSource(rate_limit_after=2)
    limited.pages[("tv", (1899,), 1)] = [
        _row(i, popularity=100 - i) for i in range(1, 8)
    ]
    result = await watching_pool.build(limited, {}, NOW, detail_cap=5)
    # A rate limit that survived the retry stops the detail phase; the run keeps
    # what it has and the rest wait for next week.
    assert len(limited.detail_calls) == 3
    assert result.details_fetched == 2


# --- the writer and the route ---------------------------------------------------------


async def _count(factory) -> int:
    async with factory() as session:
        return (
            await session.scalar(select(func.count()).select_from(StreamingPool)) or 0
        )


@pytest.mark.asyncio
async def test_replace_pool_swaps_in_one_transaction(sessionmaker_for_test):
    old = watching_pool.PoolRow("tv", 1, {"title": "Old"}, ("prime",), NOW, None)
    new = watching_pool.PoolRow("tv", 2, {"title": "New"}, ("hbo_max",), NOW, NOW)
    async with sessionmaker_for_test() as session:
        await watching_pool.replace_pool(session, [old])
    async with sessionmaker_for_test() as session:
        await watching_pool.replace_pool(session, [new])
    async with sessionmaker_for_test() as session:
        rows = (await session.scalars(select(StreamingPool))).all()
    assert [(r.media_type, r.tmdb_id, r.services) for r in rows] == [
        ("tv", 2, ["hbo_max"])
    ]
    assert rows[0].detail_fetched_at == NOW


@pytest.mark.asyncio
async def test_a_failing_write_keeps_the_old_pool(sessionmaker_for_test):
    keep = watching_pool.PoolRow("tv", 1, {"title": "Keep"}, ("prime",), NOW, None)
    async with sessionmaker_for_test() as session:
        await watching_pool.replace_pool(session, [keep])
    # A duplicate key fails the INSERT after the DELETE ran.
    dup = watching_pool.PoolRow("tv", 5, {}, (), NOW, None)
    async with sessionmaker_for_test() as session:
        with pytest.raises(Exception):  # noqa: B017 - any DB error
            await watching_pool.replace_pool(session, [dup, dup])
    async with sessionmaker_for_test() as session:
        rows = (await session.scalars(select(StreamingPool))).all()
    assert [(r.media_type, r.tmdb_id) for r in rows] == [("tv", 1)]


def _detail_body(path: str) -> str:
    name = "detail_tv_andor" if "/tv/" in path else "detail_movie_dune"
    return (FIXTURES / f"{name}.json").read_text()


def _transport(calls: list):
    """TMDB as the recorded fixtures answer it: discover per provider, detail by
    media type. Records every request path."""
    tv_pages = {
        "9|2100": "discover_tv_amazon_prime_video",
        "1899": "discover_tv_hbo_max",
        "337": "discover_tv_disney_plus",
    }

    def handler(request):
        calls.append(request)
        path = request.url.path
        if path == "/3/discover/tv":
            name = tv_pages[request.url.params["with_watch_providers"]]
            return httpx2.Response(200, content=(FIXTURES / f"{name}.json").read_text())
        if path == "/3/discover/movie":
            page = (FIXTURES / "discover_movie_netflix.json").read_text()
            return httpx2.Response(200, content=page)
        if path.startswith("/3/season") or "/season/" in path:
            return httpx2.Response(200, json={"episodes": []})
        return httpx2.Response(200, content=_detail_body(path))

    return handler


def _real_source(monkeypatch, handler) -> TmdbSource:
    @asynccontextmanager
    async def client_for(_name):
        yield httpx2.AsyncClient(transport=httpx2.MockTransport(handler))

    monkeypatch.setattr(tmdb.http_pool, "client_for", client_for)
    source = TmdbSource(_config())
    source._throttle = Throttle(min_interval=0)
    return source


@asynccontextmanager
async def _client(factory, registry, lock=None, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    install(app, PoolDeps(registry=registry, lock=lock or asyncio.Lock()))
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


@pytest.mark.asyncio
async def test_the_job_builds_the_pool_from_recorded_discover_pages(
    sessionmaker_for_test, monkeypatch
):
    calls = []
    monkeypatch.setattr(watching_pool, "DETAIL_CAP", 7)
    source = _real_source(monkeypatch, _transport(calls))
    async with _client(sessionmaker_for_test, {ItemType.MOVIE: source}) as client:
        response = await client.post("/api/watching/jobs/pool")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ok"] is True and "skipped" not in body
    assert body["details_fetched"] == 7
    discovers = [c for c in calls if "/discover/" in c.url.path]
    assert len(discovers) == 30
    assert {c.url.params["with_watch_monetization_types"] for c in discovers} == {
        "flatrate"
    }
    async with sessionmaker_for_test() as session:
        rows = (await session.scalars(select(StreamingPool))).all()
    assert len(rows) == body["rows"] > 0
    assert sum(1 for r in rows if r.detail_fetched_at) == 7
    assert {s for r in rows for s in r.services} == set(POOL_SERVICES)
    assert {r.media_type for r in rows} == {"movie", "tv"}
    # Sesame Street is on HBO Max in the recorded page.
    sesame = next(r for r in rows if r.media_type == "tv" and r.tmdb_id == 502)
    assert "hbo_max" in sesame.services and sesame.snapshot["title"]
    # Proxies leads the recorded film page.
    film = next(r for r in rows if r.media_type == "movie" and r.tmdb_id == 1623160)
    assert film.snapshot["title"]


@pytest.mark.asyncio
async def test_an_unconfigured_tmdb_is_a_harmless_skip(sessionmaker_for_test):
    source = TmdbSource(_config(token=None))
    async with _client(sessionmaker_for_test, {ItemType.MOVIE: source}) as client:
        response = await client.post("/api/watching/jobs/pool")
        none = await client.post("/api/watching/jobs/pool")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "skipped": "tmdb not configured"}
    assert none.json() == response.json()
    assert await _count(sessionmaker_for_test) == 0


@pytest.mark.asyncio
async def test_a_second_call_while_one_runs_is_a_409(
    sessionmaker_for_test, monkeypatch
):
    source = _real_source(monkeypatch, _transport([]))
    lock = asyncio.Lock()
    async with (
        _client(sessionmaker_for_test, {ItemType.MOVIE: source}, lock) as client,
        lock,
    ):
        response = await client.post("/api/watching/jobs/pool")
    assert response.status_code == 409


@pytest.mark.asyncio
async def test_a_failed_run_keeps_last_weeks_pool(sessionmaker_for_test, monkeypatch):
    keep = watching_pool.PoolRow("tv", 1, {"title": "Keep"}, ("prime",), NOW, None)
    async with sessionmaker_for_test() as session:
        await watching_pool.replace_pool(session, [keep])

    def handler(request):
        return httpx2.Response(500)

    source = _real_source(monkeypatch, handler)
    async with _client(sessionmaker_for_test, {ItemType.MOVIE: source}) as client:
        response = await client.post("/api/watching/jobs/pool")
    assert response.status_code == 502
    async with sessionmaker_for_test() as session:
        rows = (await session.scalars(select(StreamingPool))).all()
    assert [(r.media_type, r.tmdb_id) for r in rows] == [("tv", 1)]


@pytest.mark.asyncio
async def test_the_job_requires_a_session(sessionmaker_for_test):
    async with _client(sessionmaker_for_test, {}, signed_in=False) as client:
        response = await client.post("/api/watching/jobs/pool")
    assert response.status_code == 401
