"""A disc created through the shared commit path links to the watch log (#1065)."""

from datetime import date

import pytest
from sqlalchemy import select

import watch_log as wl
from models import Item, ItemStatus, ItemType, Watch, WatchTitle
from tests.test_intake_add import client_for as intake_client
from tests.test_items_bulk import _item
from tests.test_items_bulk import client_for as bulk_client

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 14)
D1 = date(2026, 11, 1)


async def _titles(factory) -> list[WatchTitle]:
    async with factory() as session:
        return list((await session.scalars(select(WatchTitle))).all())


async def _bulk(factory, *rows):
    async with bulk_client(factory) as client:
        response = await client.post("/api/items/bulk", json={"items": list(rows)})
    assert response.status_code == 201, response.text
    return response.json()


async def test_a_disc_added_through_intake_links_to_a_new_title(sessionmaker_for_test):
    async with intake_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/intake/add",
            json={
                "kind": "movie",
                "chosen": {
                    "external_source": "tmdb",
                    "external_id": "438631",
                    "title": "Dune",
                    "year": 2021,
                    "thumbnail_url": "https://example.com/dune.jpg",
                },
                "payload": {"status": "backlog"},
            },
        )
    assert response.status_code == 201, response.text
    (title,) = await _titles(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        (item,) = (await session.scalars(select(Item))).all()
    assert (title.media_type, title.tmdb_id) == ("movie", 438631)
    assert (title.title, title.year) == ("Dune", 2021)
    assert title.poster_url == "https://example.com/dune.jpg"
    assert title.item_id == item.id


async def test_a_disc_imported_in_bulk_links(sessionmaker_for_test):
    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert str(title.item_id) == body["ids"][0]
    assert title.tmdb_id == 438631


async def test_an_existing_title_is_reconciled_onto_the_new_disc(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(media_type="movie", tmdb_id=438631, title="Dune")
        session.add(title)
        await session.flush()
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.set_rating(session, title, 9)
        await session.commit()
        title_id = title.id

    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )

    async with sessionmaker_for_test() as session:
        (item,) = (await session.scalars(select(Item))).all()
        title = await session.get(WatchTitle, title_id)
        watch = (await session.scalars(select(Watch))).one()
    assert title.item_id == item.id
    assert item.rating == 9
    assert item.times_completed == 1
    assert watch.playthrough_id is not None


async def test_a_hand_entered_movie_stays_unlinked(sessionmaker_for_test):
    await _bulk(sessionmaker_for_test, _item("Heat"))
    assert await _titles(sessionmaker_for_test) == []


async def test_a_non_movie_with_a_tmdb_source_is_not_linked(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item("Severance", type="game", external_source="tmdb", external_id="95396"),
    )
    assert await _titles(sessionmaker_for_test) == []


async def test_a_non_tmdb_movie_is_not_linked(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="other", external_id="438631"),
    )
    assert await _titles(sessionmaker_for_test) == []


async def test_a_title_linked_to_another_disc_is_left_alone(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        other = Item(type=ItemType.MOVIE, title="Dune (4K)", status=ItemStatus.BACKLOG)
        session.add(other)
        await session.flush()
        session.add(
            WatchTitle(
                media_type="movie", tmdb_id=438631, title="Dune", item_id=other.id
            )
        )
        await session.commit()
        other_id = other.id

    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    assert body["created"] == 1
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id == other_id
