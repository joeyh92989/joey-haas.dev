"""GET /api/public/queue: this week's Watching queue, public read (#1071).

The response model is the privacy gate, so these tests read the raw JSON text
too. Real database; nothing is mocked.
"""

import re
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public
from sqlalchemy import delete, event

from models import Item, ItemStatus, ItemType, Watch, WatchQueueSlot, WatchTitle

pytestmark = pytest.mark.asyncio

KEYS = {"title", "year", "poster_url", "media_type", "state"}
SECRET_REASON = "On prime; secret reason"
FORBIDDEN = (
    "services",
    "reason",
    "score",
    "where_watched",
    "note",
    "tmdb_id",
    "slots_used",
    "minutes",
    "episode",
    "season",
    "position",
    "built_at",
    "snapshot",
    "title_id",
    "title_public",
    "is_public",
    "prime",
    "secret reason",
)
BUILT = datetime(2026, 12, 14, tzinfo=UTC)
_next_tmdb = iter(range(1000, 10000))


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    install_public(app, factory)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def _slot(
    factory,
    title,
    position,
    *,
    media_type="movie",
    status="open",
    linked=False,
    title_public=True,
    item_public=None,
    year=2020,
    kind="new",
    late_title_public=None,
    late_item_public=None,
):
    """Seed a queue slot; `linked` also seeds a log title (and an item).

    `late_title_public` seeds a log title for the slot's (media_type, tmdb_id)
    key that the slot is not linked to, as when a title is logged after a build.
    """
    tmdb_id = next(_next_tmdb)
    async with factory() as session:
        title_id = None
        if linked:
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
                tmdb_id=tmdb_id,
                item_id=item_id,
                title=title,
                year=year,
                is_public=title_public,
            )
            session.add(row)
            await session.flush()
            title_id = row.id
        if late_title_public is not None:
            late_item_id = None
            if late_item_public is not None:
                late_item = Item(
                    type=ItemType.MOVIE,
                    title=title,
                    status=ItemStatus.BACKLOG,
                    is_public=late_item_public,
                )
                session.add(late_item)
                await session.flush()
                late_item_id = late_item.id
            session.add(
                WatchTitle(
                    media_type=media_type,
                    tmdb_id=tmdb_id,
                    item_id=late_item_id,
                    title=title,
                    year=year,
                    is_public=late_title_public,
                )
            )
        session.add(
            WatchQueueSlot(
                id=uuid.uuid4(),
                position=position,
                kind=kind,
                media_type=media_type,
                tmdb_id=tmdb_id,
                title_id=title_id,
                slots_used=1,
                season=1 if media_type == "tv" else None,
                episode=1 if media_type == "tv" else None,
                episodes=1 if media_type == "tv" else None,
                minutes=90,
                score=55.5,
                reason=SECRET_REASON,
                services=["prime"],
                snapshot={
                    "title": title,
                    "year": year,
                    "poster_url": f"https://image.tmdb.org/{title}.jpg",
                },
                status=status,
                built_at=BUILT,
            )
        )
        await session.commit()
        return title_id


async def _get(factory):
    async with client_for(factory) as client:
        response = await client.get("/api/public/queue")
    assert response.status_code == 200
    return response


async def test_the_body_carries_no_private_field_or_string(sessionmaker_for_test):
    await _slot(sessionmaker_for_test, "Dune", 1)
    await _slot(sessionmaker_for_test, "Severance", 2, media_type="tv")
    text = (await _get(sessionmaker_for_test)).text
    assert "Dune" in text and "Severance" in text
    for word in FORBIDDEN:
        assert word not in text, word


async def test_every_entry_has_exactly_the_five_fields(sessionmaker_for_test):
    await _slot(sessionmaker_for_test, "Dune", 1)
    await _slot(sessionmaker_for_test, "Severance", 2, media_type="tv", linked=True)
    body = (await _get(sessionmaker_for_test)).json()
    assert set(body) == {"entries"}
    assert len(body["entries"]) == 2
    for entry in body["entries"]:
        assert set(entry) == KEYS
    assert body["entries"][0] == {
        "title": "Dune",
        "year": 2020,
        "poster_url": "https://image.tmdb.org/Dune.jpg",
        "media_type": "film",
        "state": "up_next",
    }
    assert body["entries"][1]["media_type"] == "show"


async def test_states_map_and_swapped_and_skipped_are_never_shown(
    sessionmaker_for_test,
):
    await _slot(sessionmaker_for_test, "Open", 1, status="open")
    await _slot(sessionmaker_for_test, "Done", 2, status="watched", linked=True)
    await _slot(sessionmaker_for_test, "Halted", 3, status="stopped", linked=True)
    await _slot(sessionmaker_for_test, "Swapped", 4, status="swapped")
    await _slot(sessionmaker_for_test, "Skipped", 5, status="skipped")
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [(e["title"], e["state"]) for e in entries] == [
        ("Open", "up_next"),
        ("Done", "watched"),
        ("Halted", "paused"),
    ]


async def test_entries_come_in_position_order(sessionmaker_for_test):
    await _slot(sessionmaker_for_test, "Third", 3)
    await _slot(sessionmaker_for_test, "First", 1)
    await _slot(sessionmaker_for_test, "Second", 2)
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [e["title"] for e in entries] == ["First", "Second", "Third"]


async def test_a_private_title_is_absent(sessionmaker_for_test):
    await _slot(sessionmaker_for_test, "Hidden", 1, linked=True, title_public=False)
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_private_title_linked_to_a_public_item_is_absent(
    sessionmaker_for_test,
):
    await _slot(
        sessionmaker_for_test,
        "Private title",
        1,
        linked=True,
        title_public=False,
        item_public=True,
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_title_linked_to_a_private_item_is_absent(sessionmaker_for_test):
    await _slot(
        sessionmaker_for_test,
        "Linked private",
        1,
        linked=True,
        title_public=True,
        item_public=False,
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_public_linked_title_and_a_pool_pick_are_present(
    sessionmaker_for_test,
):
    await _slot(sessionmaker_for_test, "Linked", 1, linked=True, item_public=True)
    await _slot(sessionmaker_for_test, "Unlinked title", 2, linked=True)
    await _slot(sessionmaker_for_test, "Pool pick", 3)
    titles = {e["title"] for e in (await _get(sessionmaker_for_test)).json()["entries"]}
    assert titles == {"Linked", "Unlinked title", "Pool pick"}


async def test_a_carry_slot_whose_title_was_deleted_is_absent(sessionmaker_for_test):
    """title_id is ON DELETE SET NULL: a deleted private title must not surface."""
    title_id = await _slot(
        sessionmaker_for_test, "Gone", 1, linked=True, title_public=False, kind="carry"
    )
    async with sessionmaker_for_test() as session:
        await session.execute(delete(WatchTitle).where(WatchTitle.id == title_id))
        await session.commit()
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_carry_slot_with_no_title_is_absent_but_a_new_pick_shows(
    sessionmaker_for_test,
):
    await _slot(sessionmaker_for_test, "Carry", 1, kind="carry")
    await _slot(sessionmaker_for_test, "Logged pick", 2, status="watched")
    await _slot(sessionmaker_for_test, "Fresh pick", 3)
    titles = [e["title"] for e in (await _get(sessionmaker_for_test)).json()["entries"]]
    assert titles == ["Fresh pick"]


async def test_a_private_title_made_after_the_build_hides_a_new_pick(
    sessionmaker_for_test,
):
    await _slot(sessionmaker_for_test, "Late private", 1, late_title_public=False)
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_public_title_made_after_the_build_shows_a_new_pick(
    sessionmaker_for_test,
):
    await _slot(sessionmaker_for_test, "Late public", 1, late_title_public=True)
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [e["title"] for e in entries] == ["Late public"]


async def test_a_pick_with_no_title_row_still_shows(sessionmaker_for_test):
    await _slot(sessionmaker_for_test, "No row", 1)
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [e["title"] for e in entries] == ["No row"]


async def test_a_null_title_id_slot_with_a_private_key_title_is_hidden(
    sessionmaker_for_test,
):
    await _slot(
        sessionmaker_for_test, "Carry", 1, kind="carry", late_title_public=False
    )
    await _slot(
        sessionmaker_for_test,
        "Logged",
        2,
        status="watched",
        late_title_public=False,
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_key_title_linked_to_a_private_item_hides_a_new_pick(
    sessionmaker_for_test,
):
    await _slot(
        sessionmaker_for_test,
        "Late linked private",
        1,
        late_title_public=True,
        late_item_public=False,
    )
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_a_non_open_or_carry_slot_with_a_public_key_title_shows(
    sessionmaker_for_test,
):
    """Deliberate (#1258): the key title is public, so these show like the diary."""
    await _slot(sessionmaker_for_test, "Carry", 1, kind="carry", late_title_public=True)
    await _slot(
        sessionmaker_for_test, "Logged", 2, status="watched", late_title_public=True
    )
    await _slot(
        sessionmaker_for_test, "Halted", 3, status="stopped", late_title_public=True
    )
    entries = (await _get(sessionmaker_for_test)).json()["entries"]
    assert [(e["title"], e["state"]) for e in entries] == [
        ("Carry", "up_next"),
        ("Logged", "watched"),
        ("Halted", "paused"),
    ]


async def test_the_diary_and_the_queue_hide_the_same_titles(sessionmaker_for_test):
    """The queue mirrors the diary's title rule; this pins both to one answer."""
    cases = [
        ("Public", True, None),
        ("Linked public", True, True),
        ("Linked private", True, False),
        ("Private title", False, None),
        ("Private title, public item", False, True),
    ]
    for position, (name, title_public, item_public) in enumerate(cases, start=1):
        title_id = await _slot(
            sessionmaker_for_test,
            name,
            position,
            linked=True,
            title_public=title_public,
            item_public=item_public,
        )
        async with sessionmaker_for_test() as session:
            session.add(Watch(title_id=title_id, watched_on=date(2026, 1, 5)))
            await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        diary = (await client.get("/api/public/watched")).json()["entries"]
        queue = (await client.get("/api/public/queue")).json()["entries"]
    assert {e["title"] for e in queue} == {e["title"] for e in diary}
    assert {e["title"] for e in queue} == {"Public", "Linked public"}


async def test_it_needs_no_auth(sessionmaker_for_test):
    # client_for mounts no session middleware and sends no cookie.
    assert (await _get(sessionmaker_for_test)).json() == {"entries": []}


async def test_it_reads_in_one_statement(sessionmaker_for_test, engine):
    for n in range(3):
        await _slot(sessionmaker_for_test, f"Film {n}", n + 1, linked=True)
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
