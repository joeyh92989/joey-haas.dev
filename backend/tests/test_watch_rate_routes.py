"""Rate a few (#1072): the list of unrated titles and the seen-before rating."""

import json
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

import watch_rate_routes
from models import (
    Item,
    ItemStatus,
    ItemType,
    MovieDiscFormat,
    OwnedFormat,
    Playthrough,
    PlaythroughOutcome,
    StreamingPool,
    Watch,
    WatchTitle,
)
from sources.tmdb_discover import parse_discover
from tests.test_watch_link_intake import (
    PRIVATE_DATA,
    assert_nothing_published,
    seed_private_title,
)
from watch_rate_routes import PAGE_SIZE, install

pytestmark = pytest.mark.asyncio

FIXTURES = Path(__file__).parent / "fixtures" / "watching"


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


def _discover_rows():
    payload = json.loads((FIXTURES / "discover_tv_netflix.json").read_text())
    return parse_discover("tv", payload)


async def _seed_pool(factory, count=3, services=("prime",)):
    rows = sorted(_discover_rows(), key=lambda r: -(r.popularity or 0))[:count]
    async with factory() as session:
        for row in rows:
            session.add(
                StreamingPool(
                    media_type="tv",
                    tmdb_id=row.tmdb_id,
                    snapshot=row.snapshot(),
                    services=list(services),
                )
            )
        await session.commit()
    return rows


async def _pool_movie(factory, tmdb_id, title="Pool Film", popularity=1.0):
    async with factory() as session:
        session.add(
            StreamingPool(
                media_type="movie",
                tmdb_id=tmdb_id,
                snapshot={
                    "title": title,
                    "year": 2001,
                    "poster_url": "https://p/x",
                    "popularity": popularity,
                },
                services=["hbo_max"],
            )
        )
        await session.commit()


async def _disc(
    factory,
    tmdb_id=603,
    title="The Matrix",
    rating=None,
    owned_format: OwnedFormat | None = OwnedFormat.PHYSICAL,
):
    async with factory() as session:
        item = Item(
            type=ItemType.MOVIE,
            title=title,
            status=ItemStatus.BACKLOG,
            owned_format=owned_format,
            disc_format=MovieDiscFormat.BLURAY,
            external_source="tmdb",
            external_id=str(tmdb_id),
            year=1999,
            rating=rating,
        )
        session.add(item)
        await session.commit()
        return item.id


async def test_every_route_needs_the_admin_session(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/watching/rate")).status_code == 401
        body = {"media_type": "movie", "tmdb_id": 1, "title": "x", "rating": 5}
        assert (await client.post("/api/watching/rate", json=body)).status_code == 401


async def test_empty_pool_is_flagged_and_discs_still_list(sessionmaker_for_test):
    await _disc(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        out = (await client.get("/api/watching/rate")).json()
    assert out["pool_empty"] is True
    assert [c["source"] for c in out["cards"]] == ["disc"]
    assert out["cards"][0]["disc_format"] == "bluray"


async def test_pool_lists_by_popularity_with_card_fields(sessionmaker_for_test):
    rows = await _seed_pool(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        out = (await client.get("/api/watching/rate")).json()
    assert out["pool_empty"] is False and out["has_more"] is False
    assert [c["tmdb_id"] for c in out["cards"]] == [r.tmdb_id for r in rows]
    first = out["cards"][0]
    assert first["source"] == "pool" and first["media_type"] == "tv"
    assert first["title"] == rows[0].title and first["services"] == ["prime"]
    assert first["item_id"] is None


async def test_kind_filter_and_pagination(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        for n in range(PAGE_SIZE + 1):
            session.add(
                StreamingPool(
                    media_type="tv",
                    tmdb_id=100 + n,
                    snapshot={"title": f"Show {n}", "popularity": float(n)},
                    services=[],
                )
            )
        await session.commit()
    await _pool_movie(sessionmaker_for_test, 9001)
    await _disc(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        page0 = (await client.get("/api/watching/rate?kind=tv")).json()
        page1 = (await client.get("/api/watching/rate?kind=tv&page=1")).json()
        movies = (await client.get("/api/watching/rate?kind=movie")).json()
        discs = (await client.get("/api/watching/rate?kind=disc")).json()
    assert len(page0["cards"]) == PAGE_SIZE and page0["has_more"] is True
    assert len(page1["cards"]) == 1 and page1["has_more"] is False
    assert {c["media_type"] for c in page0["cards"]} == {"tv"}
    assert [c["source"] for c in movies["cards"]] == ["disc", "pool"]
    assert [c["source"] for c in discs["cards"]] == ["disc"]


async def test_a_disc_in_the_pool_shows_once_with_its_services(sessionmaker_for_test):
    await _pool_movie(sessionmaker_for_test, 603, title="Matrix (pool)")
    item_id = await _disc(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        cards = (await client.get("/api/watching/rate")).json()["cards"]
    assert len(cards) == 1
    assert cards[0]["source"] == "disc" and cards[0]["title"] == "The Matrix"
    assert cards[0]["services"] == ["hbo_max"]
    assert cards[0]["item_id"] == str(item_id)


async def test_rated_seen_before_and_logged_titles_are_left_out(sessionmaker_for_test):
    for tmdb_id, _extra in (
        (1, {"rating": 7}),
        (2, {"seen_before": True}),
        (3, {}),
        (4, {}),
    ):
        await _pool_movie(sessionmaker_for_test, tmdb_id, title=f"F{tmdb_id}")
    async with sessionmaker_for_test() as session:
        titles = {}
        for tmdb_id, extra in ((1, {"rating": 7}), (2, {"seen_before": True}), (3, {})):
            t = WatchTitle(media_type="movie", tmdb_id=tmdb_id, title="x", **extra)
            session.add(t)
            titles[tmdb_id] = t
        await session.flush()
        session.add(Watch(title_id=titles[3].id, watched_on=date(2026, 1, 1)))
        await session.commit()
    await _disc(sessionmaker_for_test, tmdb_id=77, title="Rated disc", rating=8)
    async with client_for(sessionmaker_for_test) as client:
        cards = (await client.get("/api/watching/rate")).json()["cards"]
    assert [c["tmdb_id"] for c in cards] == [4]


async def test_rate_a_pool_film_writes_no_watch_and_stays_private(
    sessionmaker_for_test,
):
    body = {"media_type": "movie", "tmdb_id": 9001, "title": "Pool Film", "rating": 7}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200
    out = res.json()
    assert out["rating"] == 7 and out["seen_before"] is True
    assert out["is_public"] is False
    async with sessionmaker_for_test() as session:
        assert list(await session.scalars(select(Watch))) == []


async def test_rate_a_show(sessionmaker_for_test):
    body = {"media_type": "tv", "tmdb_id": 4614, "title": "NCIS", "rating": 9}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
        listed = (await client.get("/api/watching/rate?kind=tv")).json()
    assert res.status_code == 200 and res.json()["rating"] == 9
    assert listed["cards"] == []
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        assert title is not None and title.media_type == "tv"


@pytest.mark.parametrize("owned_format", [OwnedFormat.PHYSICAL, None])
async def test_rate_an_unlinked_disc_links_it_and_rates_the_item(
    sessionmaker_for_test, owned_format
):
    item_id = await _disc(sessionmaker_for_test, owned_format=owned_format)
    body = {"media_type": "movie", "tmdb_id": 603, "title": "The Matrix", "rating": 10}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        title = await session.scalar(select(WatchTitle))
        assert item is not None and item.rating == 10
        assert title is not None and title.item_id == item_id and title.rating == 10


async def test_rating_a_film_does_not_link_a_want_list_row(sessionmaker_for_test):
    item_id = await _disc(sessionmaker_for_test, owned_format=OwnedFormat.NONE)
    body = {"media_type": "movie", "tmdb_id": 603, "title": "The Matrix", "rating": 9}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        title = await session.scalar(select(WatchTitle))
        assert item is not None and item.rating is None
        assert title is not None and title.item_id is None and title.rating == 9


async def test_clear_a_rating(sessionmaker_for_test):
    body = {"media_type": "movie", "tmdb_id": 9001, "title": "Pool Film", "rating": 7}
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/watching/rate", json=body)
        res = await client.post("/api/watching/rate", json={**body, "rating": None})
    assert res.status_code == 200
    assert res.json()["rating"] is None and res.json()["seen_before"] is False


async def test_clear_is_refused_with_watches_or_no_title(sessionmaker_for_test):
    body = {"media_type": "movie", "tmdb_id": 5, "title": "F", "rating": None}
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.post("/api/watching/rate", json=body)).status_code == 422
    async with sessionmaker_for_test() as session:
        t = WatchTitle(media_type="movie", tmdb_id=5, title="F", rating=6)
        session.add(t)
        await session.flush()
        session.add(Watch(title_id=t.id, watched_on=date(2026, 1, 1)))
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 422 and isinstance(res.json()["detail"], str)
    async with sessionmaker_for_test() as session:
        kept = await session.scalar(select(WatchTitle).where(WatchTitle.tmdb_id == 5))
        assert kept is not None and kept.rating == 6


@pytest.mark.parametrize("rating", [0, 11])
async def test_a_rating_outside_1_to_10_is_a_422(sessionmaker_for_test, rating):
    body = {"media_type": "movie", "tmdb_id": 1, "title": "F", "rating": rating}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 422
    async with sessionmaker_for_test() as session:
        assert list(await session.scalars(select(WatchTitle))) == []


async def test_owned_filter_lists_a_null_format_and_skips_a_want_row(
    sessionmaker_for_test,
):
    await _disc(sessionmaker_for_test, tmdb_id=10, title="Null", owned_format=None)
    await _disc(
        sessionmaker_for_test, tmdb_id=11, title="Want", owned_format=OwnedFormat.NONE
    )
    await _disc(
        sessionmaker_for_test,
        tmdb_id=12,
        title="Digital",
        owned_format=OwnedFormat.DIGITAL,
    )
    async with client_for(sessionmaker_for_test) as client:
        cards = (await client.get("/api/watching/rate")).json()["cards"]
    assert sorted(c["title"] for c in cards) == ["Digital", "Null"]


async def test_post_bounds(sessionmaker_for_test):
    body = {"media_type": "movie", "tmdb_id": 1, "title": "F", "rating": 5}
    async with client_for(sessionmaker_for_test) as client:
        long_title = await client.post(
            "/api/watching/rate", json={**body, "title": "x" * 501}
        )
        long_poster = await client.post(
            "/api/watching/rate", json={**body, "poster_url": "x" * 2001}
        )
        ok = await client.post(
            "/api/watching/rate",
            json={**body, "title": "x" * 500, "poster_url": "x" * 2000},
        )
    assert long_title.status_code == 422 and long_poster.status_code == 422
    assert ok.status_code == 200


async def test_a_disc_with_a_finished_run_rates_but_is_not_undoable(
    sessionmaker_for_test,
):
    item_id = await _disc(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            Playthrough(
                item_id=item_id,
                number=1,
                started_on=date(2025, 1, 1),
                finished_on=date(2025, 1, 5),
                outcome=PlaythroughOutcome.FINISHED,
            )
        )
        await session.commit()
    body = {"media_type": "movie", "tmdb_id": 603, "title": "The Matrix", "rating": 9}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
        undo = await client.post("/api/watching/rate", json={**body, "rating": None})
    assert res.status_code == 200
    assert res.json()["undoable"] is False and res.json()["rating"] == 9
    assert res.json()["seen_before"] is False
    assert undo.status_code == 422
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        assert item is not None and item.rating == 9


async def test_a_plain_rating_is_undoable(sessionmaker_for_test):
    body = {"media_type": "movie", "tmdb_id": 9001, "title": "Pool Film", "rating": 7}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.json()["undoable"] is True


async def test_a_known_title_without_a_disc_links_the_unlinked_disc(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=603, title="The Matrix"))
        await session.commit()
    item_id = await _disc(sessionmaker_for_test)
    body = {"media_type": "movie", "tmdb_id": 603, "title": "The Matrix", "rating": 8}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        item = await session.get(Item, item_id)
        assert title is not None and title.item_id == item_id
        assert item is not None and item.rating == 8


async def test_undo_on_a_linked_disc_clears_the_item_rating(sessionmaker_for_test):
    item_id = await _disc(sessionmaker_for_test)
    body = {"media_type": "movie", "tmdb_id": 603, "title": "The Matrix", "rating": 6}
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/watching/rate", json=body)
        res = await client.post("/api/watching/rate", json={**body, "rating": None})
    assert res.status_code == 200
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        assert item is not None and item.rating is None


async def test_a_show_and_a_film_sharing_a_tmdb_id_stay_separate(
    sessionmaker_for_test,
):
    await _seed_pool_row(sessionmaker_for_test, "tv", 603, "Matrix Show")
    await _disc(sessionmaker_for_test, tmdb_id=603)
    body = {"media_type": "tv", "tmdb_id": 603, "title": "Matrix Show", "rating": 4}
    async with client_for(sessionmaker_for_test) as client:
        before = (await client.get("/api/watching/rate")).json()["cards"]
        await client.post("/api/watching/rate", json=body)
        after = (await client.get("/api/watching/rate")).json()["cards"]
    assert sorted(c["media_type"] for c in before) == ["movie", "tv"]
    assert [(c["media_type"], c["source"]) for c in after] == [("movie", "disc")]


async def _seed_pool_row(factory, media_type, tmdb_id, title=None):
    async with factory() as session:
        session.add(
            StreamingPool(
                media_type=media_type,
                tmdb_id=tmdb_id,
                snapshot={"title": title} if title else {},
                services=[],
            )
        )
        await session.commit()


async def test_a_pool_row_without_a_title_is_skipped(sessionmaker_for_test):
    await _seed_pool_row(sessionmaker_for_test, "movie", 5)
    await _pool_movie(sessionmaker_for_test, 6, title="Has Title")
    async with client_for(sessionmaker_for_test) as client:
        cards = (await client.get("/api/watching/rate")).json()["cards"]
    assert [c["tmdb_id"] for c in cards] == [6]


# --- #1318: a public disc is not linked to a private title holding data. ----


async def _public_disc(factory, is_public=True):
    item_id = await _disc(factory, tmdb_id=900001, title="Invented Disc")
    async with factory() as session:
        item = await session.get(Item, item_id)
        assert item is not None
        item.is_public = is_public
        await session.commit()
    return item_id


@pytest.mark.parametrize("data", PRIVATE_DATA)
async def test_rating_does_not_link_a_public_disc_to_private_data(
    sessionmaker_for_test, data
):
    await seed_private_title(sessionmaker_for_test, data)
    await _public_disc(sessionmaker_for_test)
    body = {"media_type": "movie", "tmdb_id": 900001, "title": "x", "rating": 8}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200, res.text
    assert res.json()["rating"] == 8
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        assert title is not None and title.rating == 8
    await assert_nothing_published(sessionmaker_for_test)


@pytest.mark.parametrize("data", PRIVATE_DATA)
async def test_clearing_a_rating_does_not_link_a_public_disc(
    sessionmaker_for_test, monkeypatch, data
):
    await seed_private_title(sessionmaker_for_test, data)
    await _public_disc(sessionmaker_for_test)
    # A refusal rolls a link back, so also watch for the search for a disc.
    searched: list[int] = []
    real_search = watch_rate_routes._unlinked_disc

    async def spy(session, tmdb_id):
        searched.append(tmdb_id)
        return await real_search(session, tmdb_id)

    monkeypatch.setattr(watch_rate_routes, "_unlinked_disc", spy)
    body = {"media_type": "movie", "tmdb_id": 900001, "title": "x", "rating": None}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    # A rating alone clears; a title with watches keeps its rating.
    if data == "rating":
        assert res.status_code == 200, res.text
        assert res.json()["rating"] is None
    else:
        assert res.status_code == 422, res.text
        assert res.json()["detail"] == (
            "This title is in the watch log; its rating stays."
        )
    assert searched == []
    await assert_nothing_published(sessionmaker_for_test)


async def test_clearing_a_rating_keeps_an_unlinked_discs_own_rating(
    sessionmaker_for_test,
):
    await seed_private_title(sessionmaker_for_test, None)
    item_id = await _public_disc(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        assert item is not None
        item.rating = 6
        await session.commit()
    body = {"media_type": "movie", "tmdb_id": 900001, "title": "x", "rating": None}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200, res.text
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        item = await session.get(Item, item_id)
        assert title is not None and title.item_id is None
        assert item is not None and item.rating == 6


async def test_rating_links_a_public_disc_to_an_empty_private_title(
    sessionmaker_for_test,
):
    await seed_private_title(sessionmaker_for_test, None)
    item_id = await _public_disc(sessionmaker_for_test)
    body = {"media_type": "movie", "tmdb_id": 900001, "title": "x", "rating": 8}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200, res.text
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        item = await session.get(Item, item_id)
        assert title is not None and title.item_id == item_id
        assert item is not None and item.rating == 8


async def test_rating_links_a_private_disc_to_private_data(sessionmaker_for_test):
    await seed_private_title(sessionmaker_for_test, "finished")
    item_id = await _public_disc(sessionmaker_for_test, is_public=False)
    body = {"media_type": "movie", "tmdb_id": 900001, "title": "x", "rating": 8}
    async with client_for(sessionmaker_for_test) as client:
        res = await client.post("/api/watching/rate", json=body)
    assert res.status_code == 200, res.text
    async with sessionmaker_for_test() as session:
        title = await session.scalar(select(WatchTitle))
        item = await session.get(Item, item_id)
        assert title is not None and title.item_id == item_id
        assert item is not None and (item.rating, item.times_completed) == (8, 1)
