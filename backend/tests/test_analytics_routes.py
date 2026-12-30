"""The beacon, the admin read and the rollup (analytics/routes.py)."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware
from starlette.requests import Request

from analytics.domain import (
    ANALYTICS_LIVE_SINCE,
    KITCHEN_RECIPES,
    MAX_BODY_BYTES,
)
from analytics.routes import (
    AnalyticsDeps,
    SummaryCache,
    site_stats_router,
    track_router,
)
from analytics.routes import install as install_analytics
from core.middleware.origin_check import add_origin_check
from models import (
    ComicVolume,
    DailyStat,
    Item,
    ItemStatus,
    ItemType,
    PageView,
    PlaySession,
    Playthrough,
    PlaythroughOutcome,
    ShelfList,
)
from request_body import read_capped
from shelf import items_routes
from shelf import lists as shelf_lists
from tests import test_public_comic_reads as comic_seed
from tests.volume_seed import seed_volumes

pytestmark = pytest.mark.asyncio

SITE = "https://joey-haas.dev"
SECRET = "test-session-secret"
IP = "203.0.113.7"
UA = "Mozilla/5.0 (Macintosh) Test"
ITEM = "/shelf/0b7c6f3e-1111-4c1c-9a50-000000000001/"


class Clock:
    """A settable now(), so a test can move to the next UTC day."""

    def __init__(self, at: datetime) -> None:
        self.at = at

    def __call__(self) -> datetime:
        return self.at


@asynccontextmanager
async def client_for(factory, clock=None, signed_in=False, cache=None):
    clock = clock or Clock(datetime(2026, 10, 20, 12, tzinfo=UTC))
    # One cache for both reads, as main.py wires them.
    cache = cache or SummaryCache()
    app = FastAPI()
    app.state.session_factory = factory
    install_analytics(app, AnalyticsDeps(SECRET, now=clock, cache=cache))
    app.include_router(track_router)
    app.include_router(site_stats_router)
    app.state.session_factory = factory
    items_routes.install(app, items_routes.ItemsDeps(on_visibility_change=cache.clear))
    shelf_lists.install(app, shelf_lists.ListsDeps(on_visibility_change=cache.clear))
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    add_origin_check(app, [SITE])
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def beacon(path="/", ref="", device="desktop", ip=IP, ua=UA, **headers):
    """A request as sendBeacon makes it: a text/plain JSON string."""
    return {
        "content": json.dumps({"path": path, "ref": ref, "device": device}),
        "headers": {
            "content-type": "text/plain;charset=UTF-8",
            "origin": SITE,
            "cf-connecting-ip": ip,
            "user-agent": ua,
            **headers,
        },
    }


async def rows(factory) -> list[PageView]:
    async with factory() as session:
        return list((await session.scalars(select(PageView))).all())


# --- POST /api/track. ------------------------------------------------------


async def test_two_views_from_one_client_are_one_visitor(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        first = await client.post("/api/track", **beacon("/"))
        second = await client.post("/api/track", **beacon("/about/"))
    assert (first.status_code, second.status_code) == (204, 204)
    stored = await rows(sessionmaker_for_test)
    assert [row.path for row in stored] == ["/", "/about"]
    assert len({row.visitor_hash for row in stored}) == 1
    assert {row.day for row in stored} == {date(2026, 10, 20)}


async def test_the_same_client_the_next_day_is_a_new_visitor(sessionmaker_for_test):
    clock = Clock(datetime(2026, 10, 20, 23, 59, tzinfo=UTC))
    async with client_for(sessionmaker_for_test, clock) as client:
        await client.post("/api/track", **beacon())
        clock.at += timedelta(minutes=2)
        await client.post("/api/track", **beacon())
    stored = await rows(sessionmaker_for_test)
    assert len({row.visitor_hash for row in stored}) == 2


async def test_the_stored_row_holds_no_ip_and_no_user_agent(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/track", **beacon(ITEM, ref="News.Example.com"))
    (row,) = await rows(sessionmaker_for_test)
    stored = " ".join(
        str(getattr(row, column))
        # ColumnCollection iterates Columns, so .keys() is needed for the names.
        for column in PageView.__table__.columns.keys()  # noqa: SIM118
    )
    assert IP not in stored and "203.0.113" not in stored
    assert "Mozilla" not in stored and "Macintosh" not in stored
    assert row.path == ITEM.rstrip("/")
    assert row.referrer_host == "news.example.com"


async def test_a_spoofed_forwarded_for_does_not_split_a_visitor(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/track", **beacon(**{"x-forwarded-for": "1.1.1.1"}))
        await client.post("/api/track", **beacon(**{"x-forwarded-for": "2.2.2.2"}))
    stored = await rows(sessionmaker_for_test)
    assert len({row.visitor_hash for row in stored}) == 1


@pytest.mark.parametrize(
    "request_args",
    [
        beacon("/admin"),
        beacon(device="fridge"),
        beacon(ref="https://x.com/"),
        {"content": "not json", "headers": {"origin": SITE}},
        {"content": "x" * 2000, "headers": {"origin": SITE}},
        beacon(**{"sec-gpc": "1"}),
        beacon(dnt="1"),
    ],
)
async def test_a_bad_or_opted_out_view_is_dropped_with_a_204(
    sessionmaker_for_test, request_args
):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/track", **request_args)
    assert response.status_code == 204
    assert response.content == b""
    assert await rows(sessionmaker_for_test) == []


@pytest.mark.parametrize(
    "ua",
    [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
        "HeadlessChrome/131.0.0.0 Safari/537.36",
        "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse",
        "python-requests/2.32.3",
        "curl/8.7.1",
        "",
    ],
)
async def test_an_automated_user_agent_stores_nothing(sessionmaker_for_test, ua):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/track", **beacon(ua=ua))
    assert response.status_code == 204
    assert await rows(sessionmaker_for_test) == []


async def test_a_bot_spends_none_of_its_addresses_views(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        for _ in range(105):
            await client.post("/api/track", **beacon(ua="Googlebot/2.1"))
        await client.post("/api/track", **beacon())
    assert len(await rows(sessionmaker_for_test)) == 1


async def test_the_track_route_needs_no_session(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/track", **beacon())
    assert response.status_code == 204
    assert len(await rows(sessionmaker_for_test)) == 1


async def test_the_admin_is_not_counted(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=True) as client:
        response = await client.post("/api/track", **beacon())
    assert response.status_code == 204
    assert await rows(sessionmaker_for_test) == []


async def test_a_foreign_origin_is_refused(sessionmaker_for_test):
    args = beacon()
    args["headers"]["origin"] = "https://evil.example"
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/track", **args)
    assert response.status_code == 403
    assert await rows(sessionmaker_for_test) == []


async def test_one_ip_counts_100_views_a_day_whatever_its_user_agent(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        for n in range(101):
            await client.post("/api/track", **beacon(ua=f"Mozilla/5.0 (agent {n})"))
        other = await client.post("/api/track", **beacon(ip="198.51.100.1"))
    assert other.status_code == 204
    assert len(await rows(sessionmaker_for_test)) == 101


async def test_the_body_is_read_no_further_than_the_cap():
    pulled = []

    class Streaming(Request):
        def __init__(self) -> None:
            pass

        async def stream(self):
            for n in range(100):
                pulled.append(n)
                yield b"x" * 512

    assert await read_capped(Streaming(), MAX_BODY_BYTES) is None
    assert len(pulled) == 3


async def test_a_deeply_nested_body_still_answers_204_and_stores_nothing(
    sessionmaker_for_test,
):
    request = beacon()
    request["content"] = "[" * 1000
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/track", **request)
    assert response.status_code == 204
    assert await rows(sessionmaker_for_test) == []


async def test_a_database_failure_still_answers_204():
    def broken():
        raise RuntimeError("no database")

    async with client_for(broken) as client:
        response = await client.post("/api/track", **beacon())
    assert response.status_code == 204


# --- GET /api/analytics and POST /api/analytics/rollup. --------------------


async def test_the_read_and_the_rollup_need_a_session(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        read = await client.get("/api/analytics")
        rollup = await client.post("/api/analytics/rollup", headers={"origin": SITE})
    assert (read.status_code, rollup.status_code) == (401, 401)


async def test_an_empty_read_is_all_zeros_with_the_launch_date(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=True) as client:
        response = await client.get("/api/analytics?range=7d")
        default = await client.get("/api/analytics")
        everything = await client.get("/api/analytics?range=all")
        bad = await client.get("/api/analytics?range=1y")
    body = response.json()
    assert response.status_code == 200
    assert body["range"] == "7d"
    assert (body["views"], body["visitors"], body["best_day"]) == (0, 0, None)
    assert len(body["series"]) == 7
    assert body["live_since"] == "2026-10-20"
    assert (default.json()["range"], len(default.json()["series"])) == ("30d", 30)
    assert everything.json()["start"] == "2026-10-20"
    assert bad.status_code == 422


async def _view(factory, day, path="/", ref=None, device="desktop", visitor="v"):
    async with factory() as session:
        session.add(
            PageView(
                day=day,
                path=path,
                referrer_host=ref,
                device=device,
                visitor_hash=visitor,
            )
        )
        await session.commit()


async def test_the_rollup_matches_the_raw_counts_and_drops_old_rows(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    yesterday = today - timedelta(days=1)
    old = today - timedelta(days=91)
    for visitor, path in (("a", "/"), ("a", "/about"), ("b", "/")):
        await _view(factory, yesterday, path=path, visitor=visitor)
    await _view(factory, old, visitor="z")
    await _view(factory, today, visitor="c")

    clock = Clock(datetime(2026, 10, 20, 0, 17, tzinfo=UTC))
    async with client_for(factory, clock, signed_in=True) as client:
        before = (await client.get("/api/analytics?range=7d")).json()
        first = await client.post("/api/analytics/rollup", headers={"origin": SITE})
        again = await client.post("/api/analytics/rollup", headers={"origin": SITE})
        after = (await client.get("/api/analytics?range=7d")).json()

    assert first.json() == {"days": 2, "deleted": 1}
    assert again.json() == {"days": 1, "deleted": 0}
    async with factory() as session:
        stats = {
            (row.day, row.dimension, row.value): (row.views, row.visitors)
            for row in (await session.scalars(select(DailyStat))).all()
        }
    # Views and visitors both equal the raw counts for the day.
    assert stats[(yesterday, "total", "")] == (3, 2)
    assert stats[(yesterday, "path", "/")] == (2, 2)
    # The old day's rollup outlives its raw rows; today is never rolled up.
    assert stats[(old, "total", "")] == (1, 1)
    assert not any(day == today for day, _, _ in stats)
    remaining = {row.day for row in await rows(factory)}
    assert remaining == {yesterday, today}
    # The read says the same before and after: raw rows stand in until then.
    for body in (before, after):
        assert (body["views"], body["visitors"]) == (4, 3)


async def test_the_read_is_cached_for_a_minute():
    ticks = iter([0.0, 30.0, 61.0])
    cache = SummaryCache(clock=lambda: next(ticks))
    builds = []

    async def build():
        builds.append(1)
        return {"n": len(builds)}

    assert await cache.get("7d", build) == {"n": 1}
    assert await cache.get("7d", build) == {"n": 1}
    assert await cache.get("7d", build) == {"n": 2}


async def test_a_longer_ttl_buckets_by_that_many_seconds():
    ticks = iter([0.0, 1800.0, 3601.0])
    cache = SummaryCache(clock=lambda: next(ticks))
    builds = []

    async def build():
        builds.append(1)
        return {"n": len(builds)}

    assert await cache.get("public", build, ttl=3600) == {"n": 1}
    assert await cache.get("public", build, ttl=3600) == {"n": 1}
    assert await cache.get("public", build, ttl=3600) == {"n": 2}


async def test_a_rollup_clears_the_cached_read(sessionmaker_for_test):
    factory = sessionmaker_for_test
    yesterday = date(2026, 10, 19)
    await _view(factory, yesterday, visitor="a")
    clock = Clock(datetime(2026, 10, 20, 0, 17, tzinfo=UTC))
    # A clock that never moves: only the rollup's clear can refresh the read.
    cache = SummaryCache(clock=lambda: 0.0)
    async with client_for(factory, clock, signed_in=True, cache=cache) as client:
        before = (await client.get("/api/analytics?range=7d")).json()
        await _view(factory, yesterday, visitor="b")
        await client.post("/api/analytics/rollup", headers={"origin": SITE})
        after = (await client.get("/api/analytics?range=7d")).json()
    # Yesterday is now rolled up with its raw rows kept: counted once.
    assert (before["views"], after["views"]) == (1, 2)
    assert after["visitors"] == 2


# --- The public read. --------------------------------------------------------


async def _referred(factory, day, host, visitors):
    for n in range(visitors):
        await _view(factory, day, ref=host, visitor=f"{host}-{n}")


async def test_site_stats_needs_no_session_and_never_names_a_small_host(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    # Launch day is the test clock's today, so "all" and "30d" cover the
    # same views; the figures must still agree with the admin read.
    # Six of eleven visits began at github.com: the admin's dominant host.
    await _referred(factory, today, "github.com", 6)
    await _referred(factory, today, "small.example", 4)
    await _view(factory, today, ref="", visitor="direct")
    async with client_for(factory) as client:
        public = await client.get("/api/public/site-stats")
    async with client_for(factory, signed_in=True) as client:
        thirty = (await client.get("/api/analytics?range=30d")).json()
        everything = (await client.get("/api/analytics?range=all")).json()

    assert public.status_code == 200
    assert public.headers["cache-control"] == "public, max-age=300"
    body = public.json()
    assert set(body) == {"thirty", "all"}
    for key, admin in (("thirty", thirty), ("all", everything)):
        summary = body[key]
        # The four figures the page can show agree with the admin read.
        for figure in ("views", "visitors", "views_per_visitor"):
            assert summary[figure] == admin[figure]
        assert summary["best_day"]["day"] == admin["best_day"]["day"]
        assert summary["best_day"]["views"] == admin["best_day"]["views"]
        assert [row["value"] for row in summary["referrers"]] == ["", "github.com"]
        assert summary["referrers_other"] == 4
        assert set(summary["best_day"]) == {"day", "views"}
        for name in ("pages", "referrers", "devices"):
            assert len(summary[name]) <= 10
    assert len(body["thirty"]["series"]) == 30
    assert body["all"]["start"] == "2026-10-20"
    # The admin read is unchanged: the small host is still named there.
    assert "small.example" in [row["value"] for row in thirty["referrers"]]
    assert thirty["best_day"]["referrer"] == "github.com"


async def test_site_stats_names_only_allowlisted_hosts(sessionmaker_for_test):
    """A host off the allowlist folds into "other" however many visitors it
    brought: a big count is no proof a host is public."""
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    await _referred(factory, today, "www.google.co.uk", 5)
    await _referred(factory, today, "intranet.example", 9)
    async with client_for(factory) as client:
        public = (await client.get("/api/public/site-stats")).json()["thirty"]
    async with client_for(factory, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=30d")).json()
    assert [row["value"] for row in public["referrers"]] == ["google.com"]
    assert public["referrers_other"] == 9
    assert "intranet.example" in [row["value"] for row in admin["referrers"]]


async def test_site_stats_never_repeats_a_callers_subdomain(sessionmaker_for_test):
    """The beacon is unauthenticated, so the words left of a listed domain are
    the caller's: the public body names the listed domain alone."""
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    await _referred(factory, today, "made-up-words.github.com", 6)
    async with client_for(factory) as client:
        response = await client.get("/api/public/site-stats")
    async with client_for(factory, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=30d")).json()
    assert "made-up-words" not in response.text
    for summary in response.json().values():
        assert summary["referrers"] == [{"value": "github.com", "count": 6}]
        assert summary["referrers_other"] == 0
    assert admin["referrers"] == [{"value": "made-up-words.github.com", "count": 6}]
    assert admin["best_day"]["referrer"] == "made-up-words.github.com"


async def test_site_stats_sums_a_domains_subdomains_before_the_minimum(
    sessionmaker_for_test,
):
    """The minimum applies to the name shown, so two hosts each below it are
    one row once their total reaches it."""
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    await _referred(factory, today, "made-up-one.github.com", 3)
    await _referred(factory, today, "made-up-two.github.com", 2)
    async with client_for(factory) as client:
        response = await client.get("/api/public/site-stats")
    assert "made-up" not in response.text
    for summary in response.json().values():
        assert summary["referrers"] == [{"value": "github.com", "count": 5}]
        assert summary["referrers_other"] == 0


async def test_site_stats_renames_referrers_from_rolled_up_days(
    sessionmaker_for_test,
):
    """A day past the thirty-day range lives only in daily_stats, and "all"
    names its referrers as it does raw ones."""
    factory = sessionmaker_for_test
    clock = Clock(datetime(2026, 12, 15, 12, tzinfo=UTC))
    day = date(2026, 10, 25)
    assert ANALYTICS_LIVE_SINCE <= day < clock().date() - timedelta(days=30)
    async with factory() as session:
        session.add_all(
            DailyStat(day=day, dimension=dimension, value=value, views=6, visitors=6)
            for dimension, value in (
                ("total", ""),
                ("referrer", "made-up-words.github.com"),
            )
        )
        await session.commit()
    async with client_for(factory, clock) as client:
        response = await client.get("/api/public/site-stats")
    async with client_for(factory, clock, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=all")).json()
    assert "made-up-words" not in response.text
    public = response.json()
    assert public["all"]["referrers"] == [{"value": "github.com", "count": 6}]
    assert public["all"]["referrers_other"] == 0
    assert public["thirty"]["referrers"] == []
    assert admin["referrers"] == [{"value": "made-up-words.github.com", "count": 6}]


async def test_site_stats_never_lists_a_private_item_page(sessionmaker_for_test):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    async with factory() as session:
        shown = Item(type=ItemType.GAME, title="Shown", status=ItemStatus.BACKLOG)
        hidden = Item(type=ItemType.GAME, title="Hidden", status=ItemStatus.BACKLOG)
        shown.is_public, hidden.is_public = True, False
        shown.finished_at = date(2026, 11, 5)
        session.add_all([shown, hidden])
        await session.commit()
        shown_id, hidden_id = str(shown.id), str(hidden.id)
    for path in (f"/shelf/{shown_id}", f"/shelf/{hidden_id}", f"/spine/{hidden_id}"):
        await _view(factory, today, path=path)
    await _view(factory, today, path="/about")
    # Pages that name no item stay public.
    await _view(factory, today, path="/shelf/year/2026")
    await _view(factory, today, path="/shelf/journal/2026-11")
    async with client_for(factory) as client:
        public = (await client.get("/api/public/site-stats")).json()["thirty"]
    async with client_for(factory, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=30d")).json()
    paths = {row["value"] for row in public["pages"]}
    assert paths == {
        f"/shelf/{shown_id}",
        "/about",
        "/shelf/year/2026",
        "/shelf/journal/2026-11",
    }
    # The views still count; only the private page's name is withheld.
    assert public["views"] == 6
    assert f"/shelf/{hidden_id}" in {row["value"] for row in admin["pages"]}


async def test_site_stats_never_lists_a_private_series_issue_or_edition(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    async with factory() as session:
        shown = Item(type=ItemType.COMIC, title="Shown", status=ItemStatus.BACKLOG)
        hidden = Item(type=ItemType.COMIC, title="Hidden", status=ItemStatus.BACKLOG)
        shown.is_public, hidden.is_public = True, False
        session.add_all([shown, hidden])
        for series in (shown, hidden):
            await _books(session, series, [(1, 6), (7, 12), (7, 12)], "vol-3")
        await session.commit()
        shown_id, hidden_id = str(shown.id), str(hidden.id)
    parts = ("1", "12", "ed-1-6", "ed-7-12-2", "vol-3")
    for series_id in (shown_id, hidden_id):
        for part in parts:
            await _view(factory, today, path=f"/shelf/{series_id}/{part}")
    async with client_for(factory) as client:
        public = (await client.get("/api/public/site-stats")).json()["thirty"]
    async with client_for(factory, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=30d")).json()
    listed = {row["value"] for row in public["pages"]}
    assert listed == {f"/shelf/{shown_id}/{part}" for part in parts}
    # The views still count; only the private series' paths are withheld.
    assert public["views"] == 2 * len(parts)
    assert f"/shelf/{hidden_id}/ed-1-6" in {row["value"] for row in admin["pages"]}


async def _books(session, series, ranges, volume_slug):
    """Gives a comic owned books: an `ed-<from>-<to>` volume per range, which
    makes those issues pages, and one more volume with no issues."""
    await seed_volumes(session, series, [{"from": a, "to": b} for a, b in ranges])
    session.add(
        ComicVolume(
            item_id=series.id,
            slug=volume_slug,
            position=len(ranges),
            label="Book",
            kind="trade",
            owned=True,
            read=False,
        )
    )


async def _seed_numbered_pages(factory) -> dict[str, str]:
    """An invented public comic and game with dated history, and a private
    game whose dates must count for nothing. Returns their ids."""
    async with factory() as session:
        comic = Item(
            type=ItemType.COMIC,
            title="Lantern Ward",
            status=ItemStatus.BACKLOG,
            is_public=True,
        )
        game = Item(
            type=ItemType.GAME,
            title="Paper Harbour",
            status=ItemStatus.FINISHED,
            finished_at=date(2021, 4, 2),
            is_public=True,
        )
        hidden = Item(
            type=ItemType.GAME,
            title="Quiet Orchard",
            status=ItemStatus.FINISHED,
            finished_at=date(2019, 3, 9),
            is_public=False,
        )
        session.add_all([comic, game, hidden])
        await _books(session, comic, [(1, 3)], "vol-2")
        session.add(
            ComicVolume(
                item_id=comic.id,
                slug="vol-9",
                position=9,
                label="Not on the shelf",
                kind="trade",
                owned=False,
                read=False,
            )
        )
        session.add_all(
            [
                Playthrough(
                    item_id=game.id,
                    number=1,
                    finished_on=date(2022, 5, 3),
                    outcome=PlaythroughOutcome.FINISHED,
                ),
                Playthrough(
                    item_id=game.id,
                    number=2,
                    finished_on=date(2018, 8, 3),
                    outcome=PlaythroughOutcome.ABANDONED,
                ),
                PlaySession(item_id=game.id, played_on=date(2023, 6, 4)),
                Playthrough(
                    item_id=hidden.id,
                    number=1,
                    finished_on=date(2017, 2, 3),
                    outcome=PlaythroughOutcome.FINISHED,
                ),
                PlaySession(item_id=hidden.id, played_on=date(2016, 1, 4)),
            ]
        )
        await session.commit()
        return {"comic": str(comic.id), "game": str(game.id)}


async def _numbered_reads(factory, monkeypatch, paths):
    """`paths` viewed today and in a day that only daily_stats still holds,
    just after a new year by the app's clock. Returns the public body and the
    admin read over everything."""
    monkeypatch.setattr("analytics.domain.LIST_SIZE", 100)
    clock = Clock(datetime(2027, 1, 1, 0, 30, tzinfo=UTC))
    today, rolled = date(2027, 1, 1), date(2026, 10, 25)
    for path in paths:
        await _view(factory, today, path=path)
    async with factory() as session:
        session.add_all(
            DailyStat(day=rolled, dimension=dimension, value=value, views=n, visitors=n)
            for dimension, value, n in (
                ("total", "", len(paths)),
                *(("path", path, 1) for path in paths),
            )
        )
        await session.commit()
    async with client_for(factory, clock) as client:
        public = (await client.get("/api/public/site-stats")).json()
    async with client_for(factory, clock, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=all")).json()
    return public, admin


async def test_site_stats_never_lists_numbers_that_match_no_page(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    ids = await _seed_numbered_pages(factory)
    comic = ids["comic"]
    paths = [
        f"/shelf/{comic}/ed-1-1-99999999999999999999",
        "/shelf/lantern-ward/ed-1-3-77",
        "/shelf/lantern-ward/9999",
        f"/spine/{comic}/4",
        "/shelf/lantern-ward/vol-77",
        "/shelf/lantern-ward/vol-9",
        "/spine/lantern-ward/vol-77",
        f"/shelf/{ids['game']}/12",
        "/shelf/year/1488",
        "/spine/year/1488",
        "/shelf/journal/6969-99",
        "/spine/journal/6969-99",
        # A year with history, a month without.
        "/shelf/journal/2021-07",
        # An abandoned run is not a finish.
        "/shelf/year/2018",
        # Only the private game has these.
        "/shelf/year/2019",
        "/shelf/journal/2019-03",
        "/shelf/year/2017",
        "/shelf/journal/2016-01",
    ]
    public, admin = await _numbered_reads(factory, monkeypatch, paths)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == set(), span
    assert public["thirty"]["views"] == len(paths)
    assert public["all"]["views"] == admin["views"] == 2 * len(paths)
    assert _paths(admin) == set(paths)


async def test_site_stats_lists_the_numbered_pages_that_exist(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    ids = await _seed_numbered_pages(factory)
    comic = ids["comic"]
    paths = [
        "/shelf/lantern-ward/1",
        f"/shelf/{comic}/3",
        f"/spine/{comic}/2",
        "/shelf/lantern-ward/ed-1-3",
        f"/shelf/{comic}/vol-2",
        # A finish on the item, a finished run, a play session.
        "/shelf/year/2021",
        "/spine/year/2021",
        "/shelf/journal/2021-04",
        "/shelf/year/2022",
        "/shelf/journal/2022-05",
        "/shelf/year/2023",
        "/spine/journal/2023-06",
        # Today and yesterday by the app's clock, with nothing dated in either.
        "/shelf/year/2027",
        "/shelf/journal/2027-01",
        "/shelf/year/2026",
        "/shelf/journal/2026-12",
    ]
    public, admin = await _numbered_reads(factory, monkeypatch, paths)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == set(paths), span
    assert _paths(admin) == set(paths)


async def _seed_comic_reads(factory) -> None:
    """Invented comics read in years with no game history: a public issue read
    (2011), a public book read (2012), and reads that must count for nothing."""
    public = comic_seed.comic("Copper Lantern")
    hidden = comic_seed.private("Moth Parade")
    await comic_seed.seed(
        factory,
        [public, hidden],
        comic_seed.issues(public, date(2011, 5, 3), 1),
        comic_seed.book(public, "vol-1", "Book One", date(2012, 6, 4)),
        # A private title.
        comic_seed.issues(hidden, date(2013, 7, 5), 1),
        comic_seed.book(hidden, "vol-1", "Book One", date(2014, 8, 6)),
        # No date.
        comic_seed.issues(public, None, 2),
        comic_seed.book(public, "vol-2", "Book Two", None, position=1),
        # Not on the shelf.
        comic_seed.issues(public, date(2015, 9, 7), 3, owned=False),
        comic_seed.book(
            public, "vol-3", "Book Three", date(2016, 1, 8), owned=False, position=2
        ),
    )


async def test_site_stats_lists_a_year_page_that_only_comic_reads_give(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    await _seed_comic_reads(factory)
    paths = ["/shelf/year/2011", "/spine/year/2012"]
    public, _ = await _numbered_reads(factory, monkeypatch, paths)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == set(paths), span


async def test_site_stats_lists_nothing_else_for_comic_reads(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    await _seed_comic_reads(factory)
    paths = [
        # A month page shows no comic reads.
        "/shelf/journal/2011-05",
        "/spine/journal/2012-06",
        # A private title's reads, then reads of what is not owned.
        "/shelf/year/2013",
        "/shelf/year/2014",
        "/shelf/year/2015",
        "/shelf/year/2016",
    ]
    public, admin = await _numbered_reads(factory, monkeypatch, paths)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == set(), span
    assert _paths(admin) == set(paths)


async def _both_reads(factory, paths):
    """One view of each path, then the public body and the admin read."""
    for path in paths:
        await _view(factory, date(2026, 10, 20), path=path)
    async with client_for(factory) as client:
        public = (await client.get("/api/public/site-stats")).json()
    async with client_for(factory, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=30d")).json()
    return public, admin


def _paths(summary) -> set[str]:
    return {row["value"] for row in summary["pages"]}


async def test_site_stats_names_a_list_page_only_while_the_list_is_public(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    async with factory() as session:
        session.add_all(
            [
                ShelfList(slug="open-list", title="Open", is_public=True),
                ShelfList(slug="closed-list", title="Closed", is_public=False),
            ]
        )
        await session.commit()
    paths = [f"/shelf/lists/{s}" for s in ("open-list", "closed-list", "no-list")]
    public, admin = await _both_reads(factory, paths)
    assert _paths(admin) == set(paths)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == {"/shelf/lists/open-list"}, span
        assert public[span]["views"] == admin["views"] == 3, span


RECIPE = f"/kitchen/{sorted(KITCHEN_RECIPES)[0]}"
KITCHEN_PATHS = ["/kitchen", RECIPE, "/kitchen/no-such-recipe"]


@pytest.mark.parametrize(
    ("shown", "named"), [(False, set()), (True, {"/kitchen", RECIPE})]
)
async def test_site_stats_names_kitchen_pages_only_while_kitchen_is_shown(
    sessionmaker_for_test, monkeypatch, shown, named
):
    monkeypatch.setattr("analytics.domain.KITCHEN_ENABLED", shown)
    public, admin = await _both_reads(sessionmaker_for_test, KITCHEN_PATHS)
    assert _paths(admin) == set(KITCHEN_PATHS)
    for span in ("thirty", "all"):
        assert _paths(public[span]) == named, span
        assert public[span]["views"] == admin["views"] == 3, span


async def test_site_stats_withholds_private_paths_from_rolled_up_days(
    sessionmaker_for_test,
):
    """A day past the thirty-day range lives only in daily_stats, and "all"
    reduces those rows as it does raw ones."""
    factory = sessionmaker_for_test
    clock = Clock(datetime(2026, 12, 15, 12, tzinfo=UTC))
    day = date(2026, 10, 25)
    assert ANALYTICS_LIVE_SINCE <= day < clock().date() - timedelta(days=30)
    public_list = "/shelf/lists/open-list"
    paths = [
        public_list,
        "/shelf/lists/closed-list",
        "/shelf/lists/no-list",
        RECIPE,
    ]
    async with factory() as session:
        session.add_all(
            [
                ShelfList(slug="open-list", title="Open", is_public=True),
                ShelfList(slug="closed-list", title="Closed", is_public=False),
                *(
                    DailyStat(
                        day=day, dimension=dimension, value=value, views=n, visitors=n
                    )
                    for dimension, value, n in (
                        ("total", "", len(paths)),
                        *(("path", path, 1) for path in paths),
                    )
                ),
            ]
        )
        await session.commit()
    async with client_for(factory, clock) as client:
        public = (await client.get("/api/public/site-stats")).json()
    async with client_for(factory, clock, signed_in=True) as client:
        admin = (await client.get("/api/analytics?range=all")).json()
    assert _paths(public["all"]) == {public_list}
    assert _paths(admin) == set(paths)
    assert public["all"]["views"] == admin["views"] == len(paths)
    assert public["thirty"]["views"] == 0


async def test_the_public_and_admin_reads_never_share_a_cache_entry(
    sessionmaker_for_test,
):
    """One cache serves both reads; a shared key would hand the public
    route the admin's unreduced body (or the admin the reduced one)."""
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    await _referred(factory, today, "small.example", 4)
    await _view(factory, today, ref="", visitor="direct")
    for first in ("admin", "public"):
        # A clock that never moves: whichever read comes first fills the
        # cache, and the other must still build its own body.
        cache = SummaryCache(clock=lambda: 0.0)
        async with client_for(factory, signed_in=True, cache=cache) as client:
            reads = {
                "admin": lambda: client.get("/api/analytics?range=30d"),
                "public": lambda: client.get("/api/public/site-stats"),
            }
            second = "public" if first == "admin" else "admin"
            bodies = {first: (await reads[first]()).json()}
            bodies[second] = (await reads[second]()).json()
        hosts = [row["value"] for row in bodies["admin"]["referrers"]]
        assert "small.example" in hosts, first
        public = bodies["public"]["thirty"]
        assert [row["value"] for row in public["referrers"]] == [""], first
        assert public["referrers_other"] == 4, first


async def test_an_empty_site_stats_body_is_zeros(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/site-stats")).json()
    for summary in body.values():
        assert (summary["views"], summary["visitors"]) == (0, 0)
        assert summary["best_day"] is None
        assert summary["pages"] == summary["referrers"] == summary["devices"] == []
        assert summary["referrers_other"] == 0
    assert [point["views"] for point in body["thirty"]["series"]] == [0] * 30


async def test_a_rollup_clears_the_public_read_too(sessionmaker_for_test):
    factory = sessionmaker_for_test
    yesterday = date(2026, 10, 19)
    await _view(factory, yesterday, visitor="a")
    clock = Clock(datetime(2026, 10, 20, 0, 17, tzinfo=UTC))
    cache = SummaryCache(clock=lambda: 0.0)
    async with client_for(factory, clock, signed_in=True, cache=cache) as client:
        before = (await client.get("/api/public/site-stats")).json()
        await _view(factory, yesterday, visitor="b")
        stale = (await client.get("/api/public/site-stats")).json()
        await client.post("/api/analytics/rollup", headers={"origin": SITE})
        after = (await client.get("/api/public/site-stats")).json()
    # "thirty": yesterday is before the launch date, which "all" starts at.
    views = [body["thirty"]["views"] for body in (before, stale, after)]
    assert views == [1, 1, 2]


HIDING = [
    ("patch", lambda id_: ("/api/items/" + id_, {"is_public": False})),
    (
        "visibility",
        lambda id_: ("/api/items/visibility", {"ids": [id_], "is_public": False}),
    ),
    ("delete", lambda id_: ("/api/items/" + id_, None)),
    ("redo", lambda id_: ("/api/items/" + id_ + "/redo", {})),
    ("bulk-delete", lambda id_: ("/api/items/bulk-delete", {"ids": [id_]})),
]


@pytest.mark.parametrize("how,build", HIDING, ids=[h[0] for h in HIDING])
async def test_hiding_or_deleting_an_item_clears_the_public_read(
    sessionmaker_for_test, how, build
):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    async with factory() as session:
        item = Item(type=ItemType.GAME, title="Shown", status=ItemStatus.BACKLOG)
        item.is_public = True
        session.add(item)
        await session.commit()
        item_id = str(item.id)
    await _view(factory, today, path=f"/shelf/{item_id}")
    # One shared cache, a fixed clock: only an explicit clear can refresh it.
    cache = SummaryCache(clock=lambda: 0.0)
    async with client_for(factory, signed_in=True, cache=cache) as client:
        before = (await client.get("/api/public/site-stats")).json()["thirty"]
        url, body = build(item_id)
        if how == "delete":
            sent = await client.delete(url, headers={"origin": SITE})
        else:
            method = client.patch if how == "patch" else client.post
            sent = await method(url, json=body, headers={"origin": SITE})
        assert sent.status_code in (200, 204), sent.text
        after = (await client.get("/api/public/site-stats")).json()["thirty"]
    assert f"/shelf/{item_id}" in {row["value"] for row in before["pages"]}
    assert f"/shelf/{item_id}" not in {row["value"] for row in after["pages"]}


LIST_WRITES = [
    ("private", {"is_public": False}),
    ("slug", {"slug": "renamed-list"}),
    ("delete", None),
]


@pytest.mark.parametrize("how,body", LIST_WRITES, ids=[w[0] for w in LIST_WRITES])
async def test_hiding_renaming_or_deleting_a_list_clears_the_public_read(
    sessionmaker_for_test, how, body
):
    factory = sessionmaker_for_test
    async with factory() as session:
        row = ShelfList(slug="open-list", title="Open", is_public=True)
        session.add(row)
        await session.commit()
        url = f"/api/lists/{row.id}"
    await _view(factory, date(2026, 10, 20), path="/shelf/lists/open-list")
    # One shared cache, a fixed clock: only an explicit clear can refresh it.
    cache = SummaryCache(clock=lambda: 0.0)
    async with client_for(factory, signed_in=True, cache=cache) as client:
        before = (await client.get("/api/public/site-stats")).json()
        if how == "delete":
            sent = await client.delete(url, headers={"origin": SITE})
        else:
            sent = await client.patch(url, json=body, headers={"origin": SITE})
        assert sent.status_code in (200, 204), sent.text
        after = (await client.get("/api/public/site-stats")).json()
    for span in ("thirty", "all"):
        assert _paths(before[span]) == {"/shelf/lists/open-list"}, span
        assert _paths(after[span]) == set(), span


async def test_the_public_read_is_keyed_by_the_utc_day(sessionmaker_for_test):
    factory = sessionmaker_for_test
    clock = Clock(datetime(2026, 10, 20, 23, 59, tzinfo=UTC))
    cache = SummaryCache(clock=lambda: 0.0)
    async with client_for(factory, clock, cache=cache) as client:
        first = (await client.get("/api/public/site-stats")).json()["thirty"]
        clock.at = datetime(2026, 10, 21, 0, 1, tzinfo=UTC)
        second = (await client.get("/api/public/site-stats")).json()["thirty"]
    assert first["series"][-1]["day"] == "2026-10-20"
    assert second["series"][-1]["day"] == "2026-10-21"


async def test_a_clear_during_a_build_is_not_overwritten_by_the_stale_body():
    cache = SummaryCache(clock=lambda: 0.0)
    started, release = asyncio.Event(), asyncio.Event()

    async def slow() -> dict:
        started.set()
        await release.wait()
        return {"v": "stale"}

    async def fresh() -> dict:
        return {"v": "fresh"}

    pending = asyncio.create_task(cache.get("k", slow))
    await started.wait()
    cache.clear()
    release.set()
    # The in-flight caller still gets its body, but nothing is kept.
    assert (await pending) == {"v": "stale"}
    assert (await cache.get("k", fresh)) == {"v": "fresh"}


# --- The rollup aggregates in SQL; site-stats loads once (#948). -----------


@asynccontextmanager
async def _statements(factory):
    """Every SQL statement the factory's engine runs, lower-cased."""
    from sqlalchemy import event

    engine = factory.kw["bind"].sync_engine
    seen: list[str] = []

    def record(conn, cursor, statement, *args):
        seen.append(" ".join(statement.lower().split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


async def test_the_rollup_never_selects_raw_page_view_rows(sessionmaker_for_test):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    for visitor, path, ref in (
        ("a", "/", ""),
        ("a", "/about", None),
        ("b", "/", "x.io"),
    ):
        await _view(
            factory, today - timedelta(days=1), path=path, visitor=visitor, ref=ref
        )
    clock = Clock(datetime(2026, 10, 20, 0, 17, tzinfo=UTC))
    async with (
        client_for(factory, clock, signed_in=True) as client,
        _statements(factory) as seen,
    ):
        await client.post("/api/analytics/rollup", headers={"origin": SITE})

    reads = [s for s in seen if s.startswith("select") and "from page_views" in s]
    assert reads
    # Every read of the raw table is a GROUP BY: no row-per-view fetch.
    assert all("group by" in s or "distinct" in s for s in reads), reads
    async with factory() as session:
        stats = {
            (row.dimension, row.value): (row.views, row.visitors)
            for row in (await session.scalars(select(DailyStat))).all()
        }
    assert stats[("total", "")] == (3, 2)
    assert stats[("path", "/")] == (2, 2)
    assert stats[("path", "/about")] == (1, 1)
    assert stats[("device", "desktop")] == (3, 2)
    # A NULL referrer is a later view in a visit and has no referrer row.
    assert stats[("referrer", "")] == (1, 1)
    assert stats[("referrer", "x.io")] == (1, 1)
    assert sum(1 for dim, _ in stats if dim == "referrer") == 2


async def test_site_stats_reads_daily_stats_once(sessionmaker_for_test):
    factory = sessionmaker_for_test
    today = date(2026, 10, 20)
    await _view(factory, today, visitor="a")
    async with client_for(factory) as client, _statements(factory) as seen:
        response = await client.get("/api/public/site-stats")

    assert response.status_code == 200
    assert sum("from daily_stats" in s for s in seen) == 1
    body = response.json()
    assert body["thirty"]["views"] == body["all"]["views"] == 1


async def test_each_deps_instance_has_its_own_state():
    one, two = AnalyticsDeps(SECRET), AnalyticsDeps(SECRET)
    assert one.cache is not two.cache
    assert one.track_cap is not two.track_cap
    assert one.rollup_lock is not two.rollup_lock
