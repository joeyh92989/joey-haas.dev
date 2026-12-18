"""Measures what linking costs commit_items on a bulk import (#1230).

Counts SQL statements and wall time for N TMDB movies (each gets a watch title
created, locked and linked) against N manual movies that link_new_items skips.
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
# Measured 2026-12-17: 4 extra statements for 20 and 100 new films (lock,
# insert, lock, one UPDATE flush); the ceiling adds slack. 7.05 per film when
# every title exists (the full `link` path); ceiling 8.
LINK_EXTRA_CEILING = 9
EXISTING_PER_FILM_CEILING = 8
# A public title also makes the new disc public (#1236): one more UPDATE items
# flush per film. Measured 2026-12-17: 8.10 per film; ceiling 9.
EXISTING_PUBLIC_PER_FILM_CEILING = 9


def _linked_rows(count: int) -> list[ItemIn]:
    return [
        ItemIn.model_validate(
            _item(
                f"Linked film {n}",
                external_source="tmdb",
                external_id=str(100000 + n),
            )
        )
        for n in range(count)
    ]


def _baseline_rows(count: int) -> list[ItemIn]:
    return [ItemIn.model_validate(_item(f"Manual film {n}")) for n in range(count)]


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


async def _statements(factory, rows) -> int:
    await _clean(factory)
    statements, _seconds, _verbs = await measure(factory, rows)
    return statements


async def test_new_films_cost_a_constant_over_the_baseline(sessionmaker_for_test):
    """With no existing titles, linking adds a flat number of statements, not
    a number per film. K is the measured extra plus slack."""
    extras = []
    for size in (20, 100):
        linked = await _statements(sessionmaker_for_test, _linked_rows(size))
        baseline = await _statements(sessionmaker_for_test, _baseline_rows(size))
        extras.append(linked - baseline)
    print(f"\nlink extra statements for N=20, 100: {extras}")
    assert extras[0] == extras[1]
    assert extras[0] <= LINK_EXTRA_CEILING


async def _existing_titles_per_film(factory, *, is_public: bool) -> float:
    size = 20
    await _clean(factory)
    async with factory() as session:
        for n in range(size):
            session.add(
                WatchTitle(
                    media_type="movie",
                    tmdb_id=100000 + n,
                    title=f"Film {n}",
                    is_public=is_public,
                )
            )
        await session.commit()
    statements, _seconds, _verbs = await measure(factory, _linked_rows(size))
    async with factory() as session:
        titles = (await session.scalars(select(WatchTitle))).all()
    assert len(titles) == size
    assert all(t.item_id is not None for t in titles)
    baseline = await _statements(factory, _baseline_rows(size))
    return (statements - baseline) / size


async def test_existing_titles_cost_a_bounded_amount_per_film(sessionmaker_for_test):
    """Titles that already exist take the full `link` per film; bound that
    path so it does not regress."""
    per_film = await _existing_titles_per_film(sessionmaker_for_test, is_public=False)
    print(f"\nexisting-title extra statements per film: {per_film:.2f}")
    assert per_film <= EXISTING_PER_FILM_CEILING


async def test_existing_public_titles_cost_a_bounded_amount_per_film(
    sessionmaker_for_test,
):
    """A public title makes the new disc public (#1236), one more UPDATE
    items flush per film."""
    per_film = await _existing_titles_per_film(sessionmaker_for_test, is_public=True)
    print(f"\nexisting public-title extra statements per film: {per_film:.2f}")
    assert per_film <= EXISTING_PUBLIC_PER_FILM_CEILING
