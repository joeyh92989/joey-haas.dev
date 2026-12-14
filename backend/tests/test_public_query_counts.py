"""Query-count pins for the public loaders (#1009, #1010).

Counts statements per table with a cursor hook, over the fixture the golden
snapshot uses (tests/test_public_loaders_snapshot.py).
"""

import re
from contextlib import asynccontextmanager, contextmanager

import pytest
from sqlalchemy import event

from tests.test_public_loaders_snapshot import (
    _id,
    _seed,
    client_for,
    clock,  # noqa: F401 -- the autouse frozen clock
)

pytestmark = pytest.mark.asyncio

TABLES = (
    "items",
    "recommendations",
    "comic_volumes",
    "comic_issues",
    "shelf_lists",
    "shelf_list_entries",
    "playthroughs",
)


@contextmanager
def counting(engine):
    seen: list[str] = []

    def record(conn, cursor, statement, *args):
        seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)


def per_table(statements: list[str]) -> dict[str, int]:
    """Statements that read each table, by FROM or JOIN."""
    return {
        table: sum(
            1 for sql in statements if re.search(rf"\b(FROM|JOIN) {table}\b", sql)
        )
        for table in TABLES
    }


@asynccontextmanager
async def _seeded_client(sessionmaker):
    await _seed(sessionmaker)
    async with client_for(sessionmaker) as client:
        yield client


def _whole_snapshot_reads(statements: list[str]) -> int:
    """Statements that read the whole `items.source_metadata` column, not a
    JSON path out of it (`items.source_metadata[...]`)."""
    return sum(
        1 for sql in statements if re.search(r"items\.source_metadata(?!\[)", sql)
    )


async def _measure(client, engine, path):
    with counting(engine) as seen:
        assert (await client.get(path)).status_code == 200
    return seen


async def test_a_game_page_reads_the_snapshot_once_and_lists_in_one_query(
    sessionmaker_for_test, engine
):
    async with _seeded_client(sessionmaker_for_test) as client:
        seen = await _measure(client, engine, f"/api/public/items/{_id(1)}")
    reads = per_table(seen)
    assert reads["shelf_lists"] == reads["shelf_list_entries"] == 1  # was 1 and 2
    assert len(seen) == 7  # was 9
    # The item's own row is the only whole `source_metadata`; the similar strip
    # reads the two keys it matches on.
    assert _whole_snapshot_reads(seen) == 1  # was 2


async def test_a_comic_page_adds_only_the_comic_block(sessionmaker_for_test, engine):
    async with _seeded_client(sessionmaker_for_test) as client:
        seen = await _measure(client, engine, f"/api/public/items/{_id(20)}")
    reads = per_table(seen)
    assert reads["shelf_lists"] == reads["shelf_list_entries"] == 1
    assert (reads["comic_volumes"], reads["comic_issues"]) == (2, 1)
    assert len(seen) == 9  # was 10
    assert _whole_snapshot_reads(seen) == 1


async def test_the_public_lists_read_in_one_query_without_the_snapshot(
    sessionmaker_for_test, engine
):
    async with _seeded_client(sessionmaker_for_test) as client:
        seen = await _measure(client, engine, "/api/public/lists")
    assert len(seen) == 1  # was 2
    assert _whole_snapshot_reads(seen) == 0  # was 1


async def test_the_list_detail_keeps_its_full_item_reads(sessionmaker_for_test, engine):
    """The detail route renders whole items, so it still loads them."""
    async with _seeded_client(sessionmaker_for_test) as client:
        seen = await _measure(client, engine, "/api/public/lists/list-1")
    assert len(seen) == 4
    assert _whole_snapshot_reads(seen) == 1
