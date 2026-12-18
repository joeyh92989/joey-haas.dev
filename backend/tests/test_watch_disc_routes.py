"""The disc shelf views (#1073): unwatched, worth upgrading, also on a service."""

from contextlib import asynccontextmanager
from datetime import UTC, date, datetime

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from starlette.middleware.sessions import SessionMiddleware

from models import (
    Item,
    ItemStatus,
    ItemType,
    Playthrough,
    PlaythroughOutcome,
    StreamingPool,
    Watch,
    WatchTitle,
)
from shelf.models import MovieDiscFormat, OwnedFormat
from watch_disc_routes import install

pytestmark = pytest.mark.asyncio

POOL_AT = datetime(2026, 12, 14, 3, 0, tzinfo=UTC)


@asynccontextmanager
async def client_for(factory, *, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    install(app)

    @app.middleware("http")
    async def _sign_in(request, call_next):
        if signed_in:
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def _disc(
    session,
    title,
    *,
    tmdb=None,
    fmt: MovieDiscFormat | None = MovieDiscFormat.BLURAY,
    owned: OwnedFormat | None = OwnedFormat.PHYSICAL,
    item_type=ItemType.MOVIE,
    seen_before=False,
    finished_watch=False,
    stopped_watch=False,
    times_completed=0,
    finished_run=False,
    services=None,
    year=2000,
    external_only=False,
):
    """An item, with a linked title (and watches, pool row) as asked."""
    item = Item(
        type=item_type,
        title=title,
        year=year,
        status=ItemStatus.BACKLOG,
        owned_format=owned,
        disc_format=fmt,
        times_completed=times_completed,
        cover_url=f"https://c/{title}",
    )
    if external_only and tmdb is not None:
        item.external_source = "tmdb"
        item.external_id = str(tmdb)
    session.add(item)
    await session.flush()
    if finished_run:
        session.add(
            Playthrough(
                item_id=item.id,
                number=1,
                finished_on=date(2026, 1, 1),
                outcome=PlaythroughOutcome.FINISHED,
            )
        )
    if tmdb is not None and not external_only:
        wt = WatchTitle(
            media_type="movie",
            tmdb_id=tmdb,
            title=title,
            item_id=item.id,
            seen_before=seen_before,
            poster_url=f"https://p/{tmdb}",
        )
        session.add(wt)
        await session.flush()
        if finished_watch:
            session.add(Watch(title_id=wt.id, watched_on=date(2026, 1, 1)))
        if stopped_watch:
            session.add(
                Watch(title_id=wt.id, watched_on=date(2026, 1, 2), minutes_in=40)
            )
    if tmdb is not None and services is not None:
        session.add(
            StreamingPool(
                media_type="movie",
                tmdb_id=tmdb,
                services=services,
                last_seen_at=POOL_AT,
            )
        )
    await session.flush()
    return item


async def _get(factory, view="unwatched"):
    async with client_for(factory) as client:
        response = await client.get("/api/watching/discs", params={"view": view})
    assert response.status_code == 200, response.text
    return response.json()


def _titles(body):
    return [row["title"] for row in body["rows"]]


async def test_every_route_needs_the_admin_session(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/watching/discs")).status_code == 401
        bad = await client.get("/api/watching/discs", params={"view": "nope"})
        assert bad.status_code == 401


async def test_an_unknown_view_is_a_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/watching/discs", params={"view": "nope"})
    assert response.status_code == 422


async def test_unwatched_holds_discs_with_no_finished_watch(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Alien", tmdb=1, seen_before=True)
        await _disc(session, "Arrival", tmdb=2, finished_watch=True)
        await _disc(session, "Blade", tmdb=3)
        await _disc(session, "Stopped", tmdb=4, stopped_watch=True)
        await _disc(session, "Family tapes")
        await _disc(session, "Ski trip", times_completed=1)
        await _disc(session, "Run only", finished_run=True)
        await session.commit()
    body = await _get(sessionmaker_for_test)
    assert body["view"] == "unwatched"
    assert _titles(body) == ["Blade", "Family tapes", "Stopped"]
    assert body["counts"]["unwatched"] == 3
    assert body["truncated"] is False


async def test_a_linked_disc_finished_without_a_date_is_not_unwatched(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Counted", tmdb=1, times_completed=1)
        await _disc(session, "Undated run", tmdb=2, finished_run=True)
        await _disc(session, "Fresh", tmdb=3)
        await session.commit()
    body = await _get(sessionmaker_for_test)
    assert _titles(body) == ["Fresh"]
    assert body["counts"]["unwatched"] == 1


async def test_odd_services_values_are_guarded(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Text", tmdb=1, services="prime")
        await _disc(session, "Mapping", tmdb=2, services={"prime": True})
        await _disc(session, "Mixed", tmdb=3, services=["prime", 7])
        await session.commit()
    body = await _get(sessionmaker_for_test, "on_service")
    assert {row["title"]: row["services"] for row in body["rows"]} == {
        "Mixed": ["prime"]
    }


async def test_unwatched_row_fields(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = await _disc(session, "Blade", tmdb=3, year=2017, fmt=MovieDiscFormat.UHD)
        await session.commit()
    row = (await _get(sessionmaker_for_test))["rows"][0]
    assert row["item_id"] == str(item.id)
    assert row["title"] == "Blade"
    assert row["year"] == 2017
    assert row["poster_url"] == "https://p/3"
    assert row["disc_format"] == "uhd"
    assert row["slug"] == item.slug
    assert row["services"] is None


async def test_an_item_cover_stands_in_for_a_missing_poster(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Family tapes")
        await session.commit()
    row = (await _get(sessionmaker_for_test))["rows"][0]
    assert row["poster_url"] == "https://c/Family tapes"


async def test_upgrade_is_the_dvds_watched_or_not(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Die Hard", tmdb=1, fmt=MovieDiscFormat.DVD)
        await _disc(
            session,
            "Fargo",
            tmdb=2,
            fmt=MovieDiscFormat.DVD,
            finished_watch=True,
        )
        await _disc(session, "Tapes", fmt=MovieDiscFormat.DVD)
        await _disc(session, "Heat", tmdb=3, fmt=MovieDiscFormat.UHD)
        await _disc(session, "Alien", tmdb=4, fmt=MovieDiscFormat.BLURAY)
        await _disc(session, "No format", fmt=None)
        await session.commit()
    body = await _get(sessionmaker_for_test, "upgrade")
    assert _titles(body) == ["Die Hard", "Fargo", "Tapes"]
    assert {row["disc_format"] for row in body["rows"]} == {"dvd"}
    assert body["counts"]["upgrade"] == 3


async def test_on_service_holds_linked_discs_in_the_pool(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Mad Max", tmdb=1, services=["hbo_max", "prime"])
        await _disc(session, "Toy Story", tmdb=2, services=["disney_plus"])
        await _disc(session, "Heat", tmdb=3, services=[])
        await _disc(session, "Stalker", tmdb=4)
        await _disc(session, "Family tapes")
        await _disc(session, "Other film", tmdb=5)
        session.add(
            StreamingPool(
                media_type="movie",
                tmdb_id=99,
                services=["prime"],
                last_seen_at=POOL_AT,
            )
        )
        await session.commit()
    body = await _get(sessionmaker_for_test, "on_service")
    assert _titles(body) == ["Mad Max", "Toy Story"]
    assert body["rows"][0]["services"] == ["hbo_max", "prime"]
    assert body["counts"]["on_service"] == 2
    assert body["unlinked_count"] == 1
    assert [row["title"] for row in body["unlinked"]] == ["Family tapes"]
    assert body["pool_empty"] is False
    assert body["pool_built_at"] == "2026-12-14T03:00:00Z"


async def test_a_pool_tv_row_with_the_same_id_is_not_a_film(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Heat", tmdb=7)
        session.add(
            StreamingPool(
                media_type="tv", tmdb_id=7, services=["prime"], last_seen_at=POOL_AT
            )
        )
        await session.commit()
    body = await _get(sessionmaker_for_test, "on_service")
    assert body["rows"] == []


async def test_an_empty_pool_is_flagged(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Heat", tmdb=7)
        await session.commit()
    body = await _get(sessionmaker_for_test, "on_service")
    assert body["pool_empty"] is True
    assert body["pool_built_at"] is None
    assert body["rows"] == []


async def test_a_disc_with_an_external_tmdb_id_and_no_title_joins_the_pool(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Heat", tmdb=7, external_only=True)
        session.add(
            StreamingPool(
                media_type="movie",
                tmdb_id=7,
                services=["prime"],
                last_seen_at=POOL_AT,
            )
        )
        await session.commit()
    body = await _get(sessionmaker_for_test, "on_service")
    assert _titles(body) == ["Heat"]
    assert body["unlinked_count"] == 0


async def test_a_wanted_or_other_item_is_not_a_disc(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await _disc(session, "Wanted", owned=OwnedFormat.NONE, fmt=MovieDiscFormat.DVD)
        await _disc(session, "Null owned", owned=None)
        await _disc(session, "A game", item_type=ItemType.GAME)
        await _disc(session, "Owned", fmt=MovieDiscFormat.DVD)
        await session.commit()
    for view in ("unwatched", "upgrade", "on_service"):
        body = await _get(sessionmaker_for_test, view)
        assert "Wanted" not in _titles(body)
        assert "A game" not in _titles(body)
    body = await _get(sessionmaker_for_test)
    assert _titles(body) == ["Null owned", "Owned"]
    assert body["counts"] == {"unwatched": 2, "upgrade": 1, "on_service": 0}
    assert body["disc_count"] == 2
    assert body["unlinked_count"] == 2


async def test_rows_sort_by_title_ignoring_case(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        for title in ("b film", "A film", "C film"):
            await _disc(session, title)
        await session.commit()
    assert _titles(await _get(sessionmaker_for_test)) == ["A film", "b film", "C film"]


async def test_the_cap_marks_the_answer_truncated(sessionmaker_for_test, monkeypatch):
    import watch_disc_routes

    monkeypatch.setattr(watch_disc_routes, "ROW_CAP", 2)
    async with sessionmaker_for_test() as session:
        for title in ("A", "B", "C"):
            await _disc(session, title)
        await session.commit()
    body = await _get(sessionmaker_for_test)
    assert _titles(body) == ["A", "B"]
    assert body["truncated"] is True
    assert body["counts"]["unwatched"] == 3
