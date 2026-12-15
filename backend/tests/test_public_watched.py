"""GET /api/public/watched: the film diary's public read (#1063).

The response model is the privacy gate, so these tests read the raw JSON text
too. Real database; nothing is mocked.
"""

import re
from contextlib import asynccontextmanager
from datetime import date

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event

from models import Item, ItemStatus, ItemType, Watch, WatchTitle
from public import create_public_router

pytestmark = pytest.mark.asyncio

KEYS = {"title", "year", "poster_url", "rating", "watched_on"}
FORBIDDEN = (
    "where_watched",
    "where",
    "note",
    "minutes_in",
    "item_id",
    "tmdb_id",
    "prime",
    "secret note",
)


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    app.include_router(create_public_router(factory))
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


_next_tmdb = iter(range(1000, 10000))


async def _title(
    factory,
    title,
    *,
    media_type="movie",
    is_public=True,
    item_public=None,
    watches=(),
    rating=None,
    year=2020,
    seen_before=False,
):
    """Seed a title, an optional linked item, and its watches.

    Each watch is (watched_on, minutes_in).
    """
    async with factory() as session:
        item_id = None
        if item_public is not None:
            item = Item(
                type=ItemType.MOVIE,
                title=title,
                status=ItemStatus.BACKLOG,
                is_public=item_public,
            )
            session.add(item)
            await session.flush()
            item_id = item.id
        row = WatchTitle(
            media_type=media_type,
            tmdb_id=next(_next_tmdb),
            item_id=item_id,
            title=title,
            year=year,
            poster_url=f"https://image.tmdb.org/{title}.jpg",
            rating=rating,
            is_public=is_public,
            seen_before=seen_before,
        )
        session.add(row)
        await session.flush()
        for watched_on, minutes_in in watches:
            session.add(
                Watch(
                    title_id=row.id,
                    watched_on=watched_on,
                    minutes_in=minutes_in,
                    where_watched="prime",
                    note="secret note",
                )
            )
        await session.commit()


D1, D2, D3 = date(2026, 1, 5), date(2026, 2, 5), date(2026, 3, 5)


async def _get(factory):
    async with client_for(factory) as client:
        response = await client.get("/api/public/watched")
    assert response.status_code == 200
    return response


async def test_the_body_carries_no_private_field_or_string(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Dune", watches=[(D1, None)], rating=8)
    text = (await _get(sessionmaker_for_test)).text
    assert "Dune" in text
    for word in FORBIDDEN:
        assert word not in text, word


async def test_every_entry_has_exactly_the_five_fields(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Dune", watches=[(D1, None)], rating=8)
    await _title(sessionmaker_for_test, "Alien", watches=[(D2, None)])
    body = (await _get(sessionmaker_for_test)).json()
    assert set(body) == {"entries"}
    assert len(body["entries"]) == 2
    for entry in body["entries"]:
        assert set(entry) == KEYS
    unrated = next(e for e in body["entries"] if e["title"] == "Alien")
    assert unrated["rating"] is None
    assert unrated["watched_on"] == "2026-02-05"


async def test_a_private_title_is_absent(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Hidden", is_public=False, watches=[(D1, None)])
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_private_title_linked_to_a_public_item_is_absent(
    sessionmaker_for_test,
):
    await _title(
        sessionmaker_for_test,
        "Private title",
        is_public=False,
        item_public=True,
        watches=[(D1, None)],
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_title_linked_to_a_private_item_is_absent(sessionmaker_for_test):
    await _title(
        sessionmaker_for_test,
        "Linked private",
        is_public=True,
        item_public=False,
        watches=[(D1, None)],
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_linked_public_and_unlinked_public_titles_are_present(
    sessionmaker_for_test,
):
    await _title(
        sessionmaker_for_test, "Linked", item_public=True, watches=[(D1, None)]
    )
    await _title(sessionmaker_for_test, "Unlinked", watches=[(D2, None)])
    titles = {e["title"] for e in (await _get(sessionmaker_for_test)).json()["entries"]}
    assert titles == {"Linked", "Unlinked"}


async def test_stopped_seen_before_and_tv_are_absent(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Stopped", watches=[(D1, 40)])
    await _title(sessionmaker_for_test, "Seen before", rating=7, seen_before=True)
    await _title(sessionmaker_for_test, "A Show", media_type="tv", watches=[(D1, None)])
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_stopped_watch_does_not_hide_the_finished_one(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Both", watches=[(D1, None), (D2, 30)])
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [e["watched_on"] for e in entries] == ["2026-01-05"]


async def test_a_rewatch_is_two_rows_newest_first_then_title(sessionmaker_for_test):
    await _title(sessionmaker_for_test, "Dune", watches=[(D1, None), (D3, None)])
    await _title(sessionmaker_for_test, "Alien", watches=[(D3, None)])
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [(e["title"], e["watched_on"]) for e in entries] == [
        ("Alien", "2026-03-05"),
        ("Dune", "2026-03-05"),
        ("Dune", "2026-01-05"),
    ]


async def test_it_needs_no_auth(sessionmaker_for_test):
    # client_for mounts no session middleware and sends no cookie.
    response = await _get(sessionmaker_for_test)
    assert response.json() == {"entries": []}


async def test_it_reads_in_one_statement(sessionmaker_for_test, engine):
    for n in range(3):
        await _title(
            sessionmaker_for_test, f"Film {n}", item_public=True, watches=[(D1, None)]
        )
    seen: list[str] = []

    def record(conn, cursor, statement, *args):
        seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        await _get(sessionmaker_for_test)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)
    reads = [s for s in seen if re.search(r"\bFROM watch", s)]
    assert len(reads) == 1, reads
