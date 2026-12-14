"""`sync_marks` over every comic row (what the retired one-shot backfill route
ran): the marks the ranges, editions and read_to imply, and idempotent."""

import pytest
from sqlalchemy import select

from models import ComicIssue, Item, ItemStatus, ItemType, OwnedFormat
from tests.test_comic_marks_paths import marks, sync_all_marks
from tests.volume_seed import seed_volumes

pytestmark = pytest.mark.asyncio


async def _all_marks(factory) -> list[tuple]:
    async with factory() as session:
        rows = await session.scalars(
            select(ComicIssue).order_by(ComicIssue.item_id, ComicIssue.number)
        )
        return [(r.item_id, r.number, r.owned, r.read, r.skipped) for r in rows]


async def _comic(factory, title, **fields) -> Item:
    editions = fields.pop("editions", None)  # seeded as owned volumes
    item = Item(
        type=ItemType.COMIC,
        title=title,
        status=ItemStatus.BACKLOG,
        owned_format=OwnedFormat.PHYSICAL,
        **fields,
    )
    async with factory() as session:
        session.add(item)
        await seed_volumes(session, item, editions)
        await session.commit()
    return item


async def test_sync_marks_marks_every_comic_and_is_idempotent(
    sessionmaker_for_test,
):
    waterworld = await _comic(sessionmaker_for_test, "Waterworld", issues_owned="1-4")
    trades = await _comic(
        sessionmaker_for_test,
        "Trades",
        issues_owned="1",
        editions=[{"kind": "TPB", "label": "Book", "from": 2, "to": 3}],
    )
    reading = await _comic(
        sessionmaker_for_test,
        "Reading",
        issues_owned="1-3",
        issues_skipped="5",
        read_to=2,
    )
    async with sessionmaker_for_test() as session:
        session.add(Item(type=ItemType.GAME, title="G", status=ItemStatus.BACKLOG))
        await session.commit()

    await sync_all_marks(sessionmaker_for_test)
    first = await _all_marks(sessionmaker_for_test)

    assert await marks(sessionmaker_for_test, waterworld.id) == dict.fromkeys(
        (1, 2, 3, 4), (True, False, False)
    )
    assert await marks(sessionmaker_for_test, trades.id) == dict.fromkeys(
        (1, 2, 3), (True, False, False)
    )
    assert await marks(sessionmaker_for_test, reading.id) == {
        1: (True, True, False),
        2: (True, True, False),
        3: (True, False, False),
        5: (False, False, True),
    }
    # Idempotent.
    await sync_all_marks(sessionmaker_for_test)
    assert await _all_marks(sessionmaker_for_test) == first
    async with sessionmaker_for_test() as session:
        rows = (await session.scalars(select(ComicIssue))).all()
    assert len(rows) == 11
