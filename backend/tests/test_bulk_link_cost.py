"""Measures what linking costs commit_items on a bulk import (#1230).

Counts SQL statements and wall time for N TMDB movies (each gets a watch title
created, locked and linked) against N manual movies that link_new_item skips.
Run with `pytest tests/test_bulk_link_cost.py -s` to see the table.
"""

import time
from collections import Counter
from datetime import date

import pytest
from sqlalchemy import event, func, select, text

from models import Item, WatchTitle
from shelf.commit import commit_items
from shelf.schemas import ItemIn
from tests.test_items_bulk import _item

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 14)
SIZES = (200, 1000)


def _linked_rows(count: int) -> list[ItemIn]:
    return [
        ItemIn(
            **_item(
                f"Linked film {n}",
                external_source="tmdb",
                external_id=str(100000 + n),
            )
        )
        for n in range(count)
    ]


def _baseline_rows(count: int) -> list[ItemIn]:
    return [ItemIn(**_item(f"Manual film {n}")) for n in range(count)]


async def measure(factory, rows) -> tuple[int, float, Counter]:
    """Commits `rows` through commit_items in one session and returns the
    statement count, wall seconds and the count by leading SQL verb."""
    verbs: Counter = Counter()
    async with factory() as session:
        engine = session.get_bind().engine  # AsyncEngine's sync twin

        def count(conn, cursor, statement, parameters, context, executemany):
            verbs[statement.lstrip().split(None, 1)[0].upper()] += 1

        event.listen(engine, "before_cursor_execute", count)
        try:
            started = time.perf_counter()
            await commit_items(session, rows, today=TODAY)
            await session.commit()
            seconds = time.perf_counter() - started
        finally:
            event.remove(engine, "before_cursor_execute", count)
    return sum(verbs.values()), seconds, verbs


async def _clean(factory) -> None:
    async with factory() as session:
        await session.execute(text("TRUNCATE TABLE items, watch_titles CASCADE"))
        await session.commit()


async def test_bulk_commit_cost_report(sessionmaker_for_test, capsys):
    lines = [
        f"{'N':>5}  {'mode':<9}  {'statements':>10}  {'per item':>8}  {'seconds':>8}"
    ]
    breakdowns = {}
    for size in SIZES:
        for mode, rows in (
            ("linked", _linked_rows(size)),
            ("baseline", _baseline_rows(size)),
        ):
            await _clean(sessionmaker_for_test)
            statements, seconds, verbs = await measure(sessionmaker_for_test, rows)
            lines.append(
                f"{size:>5}  {mode:<9}  {statements:>10}  "
                f"{statements / size:>8.2f}  {seconds:>8.2f}"
            )
            breakdowns[(size, mode)] = dict(verbs)
            async with sessionmaker_for_test() as session:
                items = await session.scalar(select(func.count()).select_from(Item))
                titles = (await session.scalars(select(WatchTitle))).all()
            assert items == size
            if mode == "linked":
                assert len(titles) == size
                assert all(title.item_id is not None for title in titles)
            else:
                assert titles == []
    with capsys.disabled():
        print("\n" + "\n".join(lines))
        for (size, mode), verbs in breakdowns.items():
            print(f"verbs N={size} {mode}: {verbs}")
