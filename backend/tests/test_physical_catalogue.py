"""The catalogue persistence layer, against a real Postgres."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy import event, select

from models import CatalogueGame, CatalogueRun, PhysicalEdition, StoreListing
from physical_sources.base import EditionRow, StoreProduct
from physical_sources.catalogue import (
    archive_retired_stores,
    count_live,
    failure_streaks,
    finish_run,
    is_short,
    latest_runs,
    previous_rows_seen,
    recently_checked_handles,
    start_run,
    upsert_editions,
    upsert_listings,
)


def edition(ref="a|USA|pub|game card", fmt="game_card", **extra):
    fields = {
        "source": "nscollectors",
        "source_ref": ref,
        "title": "A",
        "title_normalized": "a",
        "platform_id": 508,
        "region": "USA",
        "is_physical": True,
        "physical_format": fmt,
        "format_source": "registry",
        "release_date": date(2026, 11, 19),
        "release_precision": "day",
        **extra,
    }
    return EditionRow(**fields)


def listing(variant="1", **extra):
    fields = {
        "store": "super_rare",
        "store_product_id": "p1",
        "variant_id": variant,
        "handle": "a-game",
        "url": "https://example.test/products/a-game",
        "region": "EUR",
        "title": "A Game",
        "title_normalized": "a game",
        "edition_label": None,
        "platform_id": 508,
        "platform_label": "Nintendo Switch 2",
        "is_game": True,
        "collections_seen": ("switch-2",),
        "price": Decimal("44.99"),
        "currency": "GBP",
        "availability": "in_stock",
        "format_hint": "game_card",
        "format_tier": "store_text",
        "format_evidence": "game with cartridge",
        "raw": {"body": "x"},
        **extra,
    }
    return StoreProduct(**fields)


def _v(value):
    """An enum column's value, whether the session holds the enum or the str."""
    return getattr(value, "value", value)


@pytest_asyncio.fixture
async def session(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        yield session


# --- Runs -------------------------------------------------------------------


def test_is_short():
    assert is_short(40, 100) and not is_short(50, 100)
    assert not is_short(0, None) and not is_short(0, 0)


@pytest.mark.asyncio
async def test_runs_record_and_read_back(session):
    run = await start_run(session, "super_rare")
    assert run.ok is None
    await finish_run(
        session, run, ok=True, rows_seen=10, errors=[{"code": "info", "detail": "x"}]
    )
    await session.commit()
    assert await previous_rows_seen(session, "super_rare") == 10
    latest = await latest_runs(session)
    assert latest["super_rare"].errors == [{"code": "info", "detail": "x"}]


# --- Editions ---------------------------------------------------------------


async def _editions(session):
    return list(await session.scalars(select(PhysicalEdition)))


@pytest.mark.asyncio
async def test_the_same_rows_twice_change_nothing(session):
    assert await upsert_editions(session, [edition()], "nscollectors", retire=True) == (
        1,
        0,
    )
    await session.commit()
    assert await upsert_editions(session, [edition()], "nscollectors", retire=True) == (
        0,
        0,
    )
    (row,) = await _editions(session)
    assert row.platform == "Nintendo Switch 2"


@pytest.mark.asyncio
async def test_a_changed_row_counts_and_first_seen_stays(session):
    await upsert_editions(session, [edition()], "nscollectors", retire=True)
    await session.commit()
    (before,) = await _editions(session)
    first, last = before.first_seen_at, before.last_seen_at
    changed = await upsert_editions(
        session, [edition(fmt="game_key_card")], "nscollectors", retire=True
    )
    await session.commit()
    (after,) = await _editions(session)
    assert changed == (1, 0)
    assert after.first_seen_at == first and after.last_seen_at > last


@pytest.mark.asyncio
async def test_absent_rows_retire_and_return(session):
    rows = [edition("a"), edition("b")]
    await upsert_editions(session, rows, "nscollectors", retire=True)
    assert await upsert_editions(session, rows[:1], "nscollectors", retire=True) == (
        0,
        1,
    )
    await session.commit()
    retired = {e.source_ref: e.retired_at for e in await _editions(session)}
    assert retired["a"] is None and retired["b"] is not None
    assert await upsert_editions(session, rows, "nscollectors", retire=True) == (1, 0)
    assert all(e.retired_at is None for e in await _editions(session))


@pytest.mark.asyncio
async def test_a_short_run_retires_nothing(session):
    await upsert_editions(
        session, [edition("a"), edition("b")], "nscollectors", retire=True
    )
    assert await upsert_editions(
        session, [edition("a")], "nscollectors", retire=False
    ) == (0, 0)
    assert all(e.retired_at is None for e in await _editions(session))


@pytest.mark.asyncio
async def test_sources_are_retired_separately(session):
    await upsert_editions(session, [edition("a")], "nscollectors", retire=True)
    tracker = edition("a|USA", source="switch2tracker")
    assert await upsert_editions(session, [tracker], "switch2tracker", retire=True) == (
        1,
        0,
    )
    assert all(e.retired_at is None for e in await _editions(session))


@pytest.mark.asyncio
async def test_an_upsert_keeps_the_resolved_game(session):
    session.add(CatalogueGame(igdb_id=7, title="A", snapshot={}))
    await upsert_editions(session, [edition()], "nscollectors", retire=True)
    await session.commit()
    (row,) = await _editions(session)
    row.igdb_id = 7
    await session.commit()
    await upsert_editions(
        session, [edition(fmt="game_key_card")], "nscollectors", retire=True
    )
    (row,) = await _editions(session)
    assert row.igdb_id == 7


@pytest.mark.asyncio
async def test_a_new_key_unlinks_the_edition(session):
    """A match decided under the old key says nothing about the new one."""
    session.add(CatalogueGame(igdb_id=7, title="A", snapshot={}))
    await upsert_editions(session, [edition()], "nscollectors", retire=True)
    await session.commit()
    (row,) = await _editions(session)
    row.igdb_id = 7
    await session.commit()
    rekeyed = edition(title_normalized="a base")
    assert await upsert_editions(session, [rekeyed], "nscollectors", retire=True) == (
        1,
        0,
    )
    (row,) = await _editions(session)
    assert (row.title_normalized, row.igdb_id) == ("a base", None)


@pytest.mark.asyncio
async def test_a_new_key_keeps_an_id_the_row_carries(session):
    """An N64 edition's id comes with the row, not from a match."""
    session.add(CatalogueGame(igdb_id=7, title="A", snapshot={}))
    row = edition(source="igdb_platform", platform_id=4, igdb_id=7)
    await upsert_editions(session, [row], "igdb_platform", retire=True)
    await session.commit()
    renamed = edition(
        source="igdb_platform", platform_id=4, igdb_id=7, title_normalized="a 64"
    )
    await upsert_editions(session, [renamed], "igdb_platform", retire=True)
    (stored,) = await _editions(session)
    assert (stored.title_normalized, stored.igdb_id) == ("a 64", 7)


# --- Listings ---------------------------------------------------------------


async def _listings(session):
    return list(await session.scalars(select(StoreListing)))


@pytest.mark.asyncio
async def test_listings_upsert_and_archive_keeping_their_evidence(session):
    session.add(CatalogueGame(igdb_id=9, title="A", snapshot={}))
    rows = [listing("1"), listing("2")]
    assert await upsert_listings(session, rows, "super_rare", archive=True) == (2, 0)
    await session.commit()
    for row in await _listings(session):
        row.igdb_id = 9
    await session.commit()
    assert await upsert_listings(session, rows[:1], "super_rare", archive=True) == (
        0,
        1,
    )
    await session.commit()
    gone = next(r for r in await _listings(session) if r.variant_id == "2")
    assert (_v(gone.availability), gone.igdb_id, _v(gone.format_hint)) == (
        "archived",
        9,
        "game_card",
    )
    assert gone.raw == {"body": "x"}


@pytest.mark.asyncio
async def test_a_retired_stores_listings_are_archived(session):
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await upsert_listings(session, [listing("2")], "gamefairy", archive=True)
    await session.commit()
    assert await archive_retired_stores(session, ("super_rare",)) == 1
    await session.commit()
    by_store = {r.store: _v(r.availability) for r in await _listings(session)}
    assert by_store["gamefairy"] == "archived"
    assert by_store["super_rare"] != "archived"
    assert await archive_retired_stores(session, ("super_rare",)) == 0


@pytest.mark.asyncio
async def test_a_short_store_run_archives_nothing(session):
    await upsert_listings(
        session, [listing("1"), listing("2")], "super_rare", archive=True
    )
    assert await upsert_listings(
        session, [listing("1")], "super_rare", archive=False
    ) == (0, 0)
    assert {_v(r.availability) for r in await _listings(session)} == {"in_stock"}


@pytest.mark.asyncio
async def test_an_archived_listing_comes_back(session):
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await upsert_listings(session, [], "super_rare", archive=True)
    assert await upsert_listings(
        session, [listing("1")], "super_rare", archive=True
    ) == (1, 0)
    (row,) = await _listings(session)
    assert _v(row.availability) == "in_stock"


@pytest.mark.asyncio
async def test_listing_timestamps(session):
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await session.commit()
    (before,) = await _listings(session)
    first, updated = before.first_seen_at, before.updated_at
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await session.commit()
    (same,) = await _listings(session)
    assert (same.first_seen_at, same.updated_at) == (first, updated)
    await upsert_listings(
        session, [listing("1", price=Decimal("39.99"))], "super_rare", archive=True
    )
    await session.commit()
    (moved,) = await _listings(session)
    assert moved.first_seen_at == first and moved.updated_at > updated


@pytest.mark.asyncio
async def test_a_skipped_page_keeps_what_the_last_read_found(session):
    checked = listing(
        "1",
        format_hint="game_key_card",
        format_tier="store_text",
        format_evidence="Game Key Card",
        release_date=date(2027, 1, 1),
        release_precision="month",
        release_text="Estimated ship date Jan 12 – 31, 2027",
        raw={"html_checked_at": date.today().isoformat()},
    )
    await upsert_listings(session, [checked], "limited_run", archive=True)
    fresh = listing("1", format_hint="game_card", format_tier="store_policy")
    await upsert_listings(session, [fresh], "limited_run", archive=True)
    (row,) = await _listings(session)
    assert (_v(row.format_hint), row.format_evidence) == (
        "game_key_card",
        "Game Key Card",
    )
    assert row.release_date == date(2027, 1, 1)
    assert await recently_checked_handles(session, "limited_run") == {"a-game"}
    assert await recently_checked_handles(session, "super_rare") == frozenset()


@pytest.mark.asyncio
async def test_count_live(session):
    await upsert_editions(
        session, [edition("a"), edition("b")], "nscollectors", retire=True
    )
    await upsert_editions(session, [edition("a")], "nscollectors", retire=True)
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    assert await count_live(session) == {"live_editions": 1, "live_listings": 1}


@pytest.mark.asyncio
async def test_failure_streaks_count_back_to_each_sources_last_success(session):
    now = datetime.now(UTC)
    for source, history in {
        "a": (True, False, False),
        "b": (False, True),
        "c": (True,),
    }.items():
        for minutes, ok in enumerate(history):
            session.add(
                CatalogueRun(
                    source=source,
                    ok=ok,
                    started_at=now - timedelta(minutes=10 - minutes),
                )
            )
    await session.commit()
    streaks = await failure_streaks(session, now)
    assert streaks == {"a": 2, "b": 0, "c": 0}


@pytest.mark.asyncio
async def test_a_platform_set_by_hand_survives_a_refresh(session):
    unread = listing("1", platform_id=None, platform_label=None)
    await upsert_listings(session, [unread], "limited_run", archive=True)
    (row,) = await _listings(session)
    row.platform_id, row.platform = 130, "Nintendo Switch"
    await session.flush()
    assert await upsert_listings(session, [unread], "limited_run", archive=True) == (
        0,
        0,
    )
    (row,) = await _listings(session)
    assert (row.platform_id, row.platform) == (130, "Nintendo Switch")
    # A platform the store does state still wins.
    stated = listing("1", platform_id=508, platform_label="Nintendo Switch 2")
    await upsert_listings(session, [stated], "limited_run", archive=True)
    (row,) = await _listings(session)
    assert row.platform_id == 508


@pytest.mark.asyncio
async def test_a_new_key_unlinks_the_listing(session):
    session.add(CatalogueGame(igdb_id=9, title="A", snapshot={}))
    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await session.commit()
    (row,) = await _listings(session)
    row.igdb_id = 9
    await session.commit()
    await upsert_listings(
        session, [listing("1", title_normalized="a")], "super_rare", archive=True
    )
    (row,) = await _listings(session)
    assert (row.title_normalized, row.igdb_id) == ("a", None)
    row.igdb_id = 9  # resolved under the new key; an unchanged key keeps it
    await session.commit()
    await upsert_listings(
        session, [listing("1", title_normalized="a")], "super_rare", archive=True
    )
    (row,) = await _listings(session)
    assert row.igdb_id == 9


# --- Bulk last_seen_at (#983) -----------------------------------------------

FIRST = datetime(2026, 1, 1, 12, tzinfo=UTC)
SECOND = datetime(2026, 2, 1, 12, tzinfo=UTC)


def _freeze(monkeypatch, moment):
    from physical_sources import catalogue

    monkeypatch.setattr(catalogue, "_now", lambda: moment)


class _Updates:
    def __init__(self):
        self.statements: list[str] = []

    def record(self, conn, cursor, statement, parameters, context, executemany):
        """One entry per row written: an executemany batch is still N UPDATEs."""
        if statement.lstrip().upper().startswith("UPDATE"):
            self.statements.extend(
                [statement] * (len(parameters) if executemany else 1)
            )


def _count_updates(engine):
    counter = _Updates()
    event.listen(engine.sync_engine, "before_cursor_execute", counter.record)
    return counter


@pytest.mark.asyncio
async def test_edition_refresh_stamps_only_what_the_loop_stamped(session, monkeypatch):
    """Equivalence: unchanged and changed rows get last_seen_at; absent ones don't."""
    rows = [edition("same"), edition("moves"), edition("gone"), edition("back")]
    _freeze(monkeypatch, FIRST)
    await upsert_editions(session, rows, "nscollectors", retire=True)
    await upsert_editions(
        session, rows[:3], "nscollectors", retire=True
    )  # back retires
    await session.commit()
    _freeze(monkeypatch, SECOND)
    refresh = [
        edition("same"),
        edition("moves", fmt="game_key_card"),
        edition("back"),
        edition("new"),
    ]
    assert await upsert_editions(session, refresh, "nscollectors", retire=True) == (
        3,
        1,
    )
    await session.commit()
    stored = {e.source_ref: e for e in await _editions(session)}
    assert stored["same"].last_seen_at == SECOND
    assert stored["moves"].last_seen_at == SECOND
    assert stored["back"].last_seen_at == SECOND and stored["back"].retired_at is None
    assert stored["new"].first_seen_at == stored["new"].last_seen_at == SECOND
    assert stored["gone"].last_seen_at == FIRST
    assert stored["gone"].retired_at == SECOND


@pytest.mark.asyncio
async def test_unchanged_editions_are_stamped_in_one_update(
    engine, session, monkeypatch
):
    rows = [edition(f"r{i}") for i in range(20)]
    _freeze(monkeypatch, FIRST)
    await upsert_editions(session, rows, "nscollectors", retire=True)
    await session.commit()
    _freeze(monkeypatch, SECOND)
    counter = _count_updates(engine)
    try:
        assert await upsert_editions(session, rows, "nscollectors", retire=True) == (
            0,
            0,
        )
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", counter.record)
    assert len(counter.statements) == 1
    await session.commit()
    assert {e.last_seen_at for e in await _editions(session)} == {SECOND}


@pytest.mark.asyncio
async def test_listing_refresh_stamps_last_seen_and_keeps_updated_at(
    session, monkeypatch
):
    _freeze(monkeypatch, FIRST)
    await upsert_listings(
        session,
        [listing("same"), listing("price"), listing("raw"), listing("gone")],
        "super_rare",
        archive=True,
    )
    await session.commit()
    _freeze(monkeypatch, SECOND)
    refresh = [
        listing("same"),
        listing("price", price=Decimal("1.00")),
        listing("raw", raw={"body": "changed"}),
        listing("new"),
    ]
    assert await upsert_listings(session, refresh, "super_rare", archive=True) == (
        2,
        1,
    )
    await session.commit()
    stored = {r.variant_id: r for r in await _listings(session)}
    assert (stored["same"].last_seen_at, stored["same"].updated_at) == (SECOND, FIRST)
    assert (stored["raw"].last_seen_at, stored["raw"].updated_at) == (SECOND, FIRST)
    assert stored["raw"].raw == {"body": "changed"}
    assert (stored["price"].last_seen_at, stored["price"].updated_at) == (
        SECOND,
        SECOND,
    )
    assert stored["new"].last_seen_at == stored["new"].updated_at == SECOND
    assert (stored["gone"].last_seen_at, stored["gone"].updated_at) == (FIRST, SECOND)


@pytest.mark.asyncio
async def test_unchanged_listings_are_stamped_in_one_update(
    engine, session, monkeypatch
):
    rows = [listing(str(i)) for i in range(20)]
    _freeze(monkeypatch, FIRST)
    await upsert_listings(session, rows, "super_rare", archive=True)
    await session.commit()
    _freeze(monkeypatch, SECOND)
    counter = _count_updates(engine)
    try:
        assert await upsert_listings(session, rows, "super_rare", archive=True) == (
            0,
            0,
        )
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", counter.record)
    assert len(counter.statements) == 1
    await session.commit()
    stored = await _listings(session)
    assert {r.last_seen_at for r in stored} == {SECOND}
    assert {r.updated_at for r in stored} == {FIRST}


@pytest.mark.asyncio
async def test_status_counts_reads_only_the_listings_it_needs(engine, session):
    from physical_sources.catalogue import status_counts

    await upsert_listings(session, [listing("1")], "super_rare", archive=True)
    await session.commit()
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        counts = await status_counts(session, ("nscollectors",))
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)
    assert counts["listings"] == 1
    assert not any("physical_editions" in s and "count(*)" in s.lower() for s in seen)
