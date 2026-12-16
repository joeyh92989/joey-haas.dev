"""The public revision counter behind PublicNextCache (#1008).

The triggers are what keeps a changed row from being served stale, so these
tests write to every covered table by SQL, not through the admin routes: the
counter must move for every writer. The test database comes from
`Base.metadata.create_all`, so these also prove the trigger DDL is attached to
the metadata.
"""

import asyncio
import uuid
from datetime import UTC, date, datetime

import pytest
from sqlalchemy import event, text

from models import (
    PUBLIC_REVISION_TABLES,
    CatalogueRun,
    ComicIssue,
    ComicVolume,
    ComicVolumeCollect,
    Item,
    ItemStatus,
    ItemType,
    PhysicalFormat,
    PlaySession,
    Playthrough,
    ReasonSource,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
)
from public.next_cache import (
    LEGACY_FINGERPRINT_MODELS,
    PublicNextCache,
    next_fingerprint,
)

pytestmark = pytest.mark.asyncio

NOW = datetime(2026, 9, 28, 15, 0, tzinfo=UTC)


async def _rev(engine) -> int:
    async with engine.connect() as connection:
        return await connection.scalar(text("SELECT rev FROM public_revision"))


def _item() -> Item:
    return Item(
        id=uuid.uuid4(),
        type=ItemType.GAME,
        title="Hades",
        status=ItemStatus.BACKLOG,
        is_public=True,
    )


def _rows_for(item_id: uuid.UUID, volume_id: uuid.UUID) -> dict[str, object]:
    """One new row for every covered table except `items`, keyed by table."""
    return {
        "recommendations": Recommendation(
            id=uuid.uuid4(),
            kind=RecommendationKind.RADAR,
            type=ItemType.GAME,
            title="Radar",
            external_source="igdb",
            external_id="radar",
            reason="Soon",
            reason_source=ReasonSource.TEMPLATE,
            score=50,
            batch_id=uuid.uuid4(),
            generated_at=NOW,
            release_date=date(2026, 12, 1),
            status=RecommendationStatus.PENDING,
            platform_id=508,
            platform="Nintendo Switch 2",
            physical_format=PhysicalFormat.GAME_CARD,
        ),
        "playthroughs": Playthrough(id=uuid.uuid4(), item_id=item_id, number=1),
        "play_sessions": PlaySession(
            id=uuid.uuid4(), item_id=item_id, played_on=date(2026, 9, 1)
        ),
        "comic_issues": ComicIssue(item_id=item_id, number=1),
        "comic_volumes": ComicVolume(
            id=volume_id,
            item_id=item_id,
            position=1,
            slug="vol-1",
            label="Vol 1",
            kind="trade",
        ),
        "comic_volume_collects": ComicVolumeCollect(
            id=uuid.uuid4(),
            volume_id=volume_id,
            position=1,
            series_name="S",
            issue_text="1",
            source="typed",
        ),
        "catalogue_runs": CatalogueRun(id=uuid.uuid4(), source="test"),
    }


# Parents before children, for inserts; reversed for deletes.
WRITE_ORDER = (
    "items",
    "recommendations",
    "playthroughs",
    "play_sessions",
    "comic_issues",
    "comic_volumes",
    "comic_volume_collects",
    "catalogue_runs",
)

# A statement that touches every row of the table without changing a value.
# Postgres still writes a new row version, so the row trigger fires.
TOUCH = {
    "items": "UPDATE items SET title = title",
    "recommendations": "UPDATE recommendations SET title = title",
    "playthroughs": "UPDATE playthroughs SET number = number",
    "play_sessions": "UPDATE play_sessions SET note = 'x'",
    "comic_issues": "UPDATE comic_issues SET read = true",
    "comic_volumes": "UPDATE comic_volumes SET label = label",
    "comic_volume_collects": "UPDATE comic_volume_collects SET source = source",
    "catalogue_runs": "UPDATE catalogue_runs SET ok = true",
}


async def test_the_covered_tables_are_the_old_fingerprints_plus_catalogue_runs():
    legacy = {model.__tablename__ for model in LEGACY_FINGERPRINT_MODELS}
    assert set(PUBLIC_REVISION_TABLES) == legacy | {"catalogue_runs"}
    assert len(set(PUBLIC_REVISION_TABLES)) == len(PUBLIC_REVISION_TABLES)


async def test_every_covered_table_has_the_row_and_truncate_triggers(engine):
    async with engine.connect() as connection:
        rows = await connection.execute(
            text(
                "SELECT c.relname, t.tgname FROM pg_trigger t "
                "JOIN pg_class c ON c.oid = t.tgrelid "
                "WHERE t.tgfoid = 'public_revision_bump'::regproc"
            )
        )
        found = {(row.relname, row.tgname) for row in rows}
    assert found == {
        (table, name)
        for table in PUBLIC_REVISION_TABLES
        for name in ("public_revision_row", "public_revision_truncate")
    }


async def test_a_write_to_every_covered_table_changes_the_revision(
    engine, sessionmaker_for_test
):
    async with sessionmaker_for_test() as session:
        item = _item()
        session.add(item)
        await session.commit()
        volume_id = uuid.uuid4()
        extras = _rows_for(item.id, volume_id)

    assert set(WRITE_ORDER) == set(PUBLIC_REVISION_TABLES)
    seen = []
    for table in WRITE_ORDER:
        # INSERT: through the ORM, one commit per table.
        before = await _rev(engine)
        async with sessionmaker_for_test() as session:
            session.add(_item() if table == "items" else extras[table])
            await session.commit()
        after_insert = await _rev(engine)
        assert after_insert > before, f"INSERT into {table} did not bump"

        # UPDATE: hand-written SQL that skips the ORM and `updated_at`.
        async with engine.begin() as connection:
            await connection.execute(text(TOUCH[table]))
        after_update = await _rev(engine)
        assert after_update > after_insert, f"UPDATE of {table} did not bump"

        seen.append(table)

    # DELETE, leaf tables first (the others cascade from items). The cascade
    # would also bump, so each is its own table's delete: rows exist for all.
    for table in reversed(WRITE_ORDER):
        before = await _rev(engine)
        async with engine.begin() as connection:
            await connection.execute(text(f"DELETE FROM {table}"))
        assert await _rev(engine) > before, f"DELETE from {table} did not bump"
    assert seen == list(WRITE_ORDER)


async def test_truncate_changes_the_revision(engine, sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(CatalogueRun(id=uuid.uuid4(), source="test"))
        await session.commit()
    before = await _rev(engine)
    async with engine.begin() as connection:
        await connection.execute(text("TRUNCATE catalogue_runs"))
    assert await _rev(engine) > before


async def test_a_rolled_back_write_does_not_change_the_revision(
    engine, sessionmaker_for_test
):
    before = await _rev(engine)
    async with sessionmaker_for_test() as session:
        session.add(_item())
        await session.flush()
        await session.rollback()
    assert await _rev(engine) == before


async def test_a_bulk_statement_bumps_once(engine, sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add_all([_item() for _ in range(5)])
        await session.commit()
    before = await _rev(engine)
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE items SET title = title"))
        await connection.execute(text("UPDATE items SET title = title || '!'"))
    assert await _rev(engine) == before + 1


async def test_the_counter_comes_back_if_its_row_is_gone(engine):
    """A deleted counter row comes back at rev 1 on the next write. (The
    suite's TRUNCATE ... CASCADE also empties it, but the AFTER TRUNCATE
    triggers recreate it at once; this test covers the DELETE path.)"""
    async with engine.begin() as connection:
        await connection.execute(text("DELETE FROM public_revision"))
    async with engine.begin() as connection:
        await connection.execute(
            text(
                "INSERT INTO catalogue_runs (id, source) "
                "VALUES (gen_random_uuid(), 'test')"
            )
        )
    assert await _rev(engine) == 1


async def test_a_transaction_open_on_one_table_does_not_block_a_write_to_another(
    engine,
):
    """The bump is deferred to commit, so the counter row is not locked while
    a transaction works. With an immediate statement trigger the second writer
    would wait here until the first committed."""
    before = await _rev(engine)
    async with engine.connect() as slow, engine.connect() as quick:
        slow_tx = await slow.begin()
        await slow.execute(
            text(
                "INSERT INTO items (id, type, title, status) "
                "VALUES (gen_random_uuid(), 'game', 'Slow', 'backlog')"
            )
        )
        # Uncommitted: nothing is visible and the counter has not moved.
        assert await _rev(engine) == before

        async def quick_write():
            async with quick.begin():
                await quick.execute(
                    text(
                        "INSERT INTO catalogue_runs (id, source) "
                        "VALUES (gen_random_uuid(), 'quick')"
                    )
                )

        await asyncio.wait_for(quick_write(), timeout=5)
        assert await _rev(engine) == before + 1
        await slow_tx.commit()
    # Each transaction bumped once, in commit order.
    assert await _rev(engine) == before + 2


async def test_a_cache_hit_is_one_primary_key_read(engine, sessionmaker_for_test):
    cache: PublicNextCache[str] = PublicNextCache()
    statements: list[str] = []

    @event.listens_for(engine.sync_engine, "before_cursor_execute")
    def _record(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    async def build(session, now):
        return "body"

    async with sessionmaker_for_test() as session:
        assert await cache.get(session, NOW, build) == "body"
        statements.clear()
        assert await cache.get(session, NOW, build) == "body"
    assert len(statements) == 1
    assert "public_revision" in statements[0]
    assert "WHERE public_revision.id" in statements[0]


async def test_the_fingerprint_is_the_day_and_the_revision(
    engine, sessionmaker_for_test
):
    async with sessionmaker_for_test() as session:
        key = await next_fingerprint(session, NOW)
    assert key == (NOW.date(), await _rev(engine))


async def test_the_bodies_read_only_tables_the_triggers_cover(
    engine, sessionmaker_for_test
):
    """The coverage guard: record every statement `load_public_next` and
    `load_pick_for_me` run on seeded data and check each table they read is
    covered by a trigger (or is `pick_events`, whose rows are read only for
    days before today's UTC midnight, so the day in the key carries them). A
    table either body starts reading without a trigger would serve stale."""
    import re

    from models import Base, PickEvent
    from public.outputs import load_public_next
    from public.pick_for_me import load_pick_for_me

    item_id = uuid.uuid4()
    async with sessionmaker_for_test() as session:
        session.add(_item())
        session.add(
            Item(
                id=item_id,
                type=ItemType.COMIC,
                title="Saga",
                status=ItemStatus.BACKLOG,
                is_public=True,
            )
        )
        await session.flush()
        volume_id = uuid.uuid4()
        session.add_all(_rows_for(item_id, volume_id).values())
        await session.commit()

    statements: list[str] = []

    @event.listens_for(engine.sync_engine, "before_cursor_execute")
    def _record(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    async with sessionmaker_for_test() as session:
        await load_public_next(session, NOW)
    async with sessionmaker_for_test() as session:
        await load_pick_for_me(session, NOW)

    known = set(Base.metadata.tables)
    read = {
        name
        for statement in statements
        for name in re.findall(r'(?:FROM|JOIN)\s+"?(\w+)"?', statement)
        if name in known
    }
    allowed = set(PUBLIC_REVISION_TABLES) | {PickEvent.__tablename__}
    assert {"items", "recommendations"} <= read, "the recorder saw nothing"
    assert read <= allowed, f"read without a trigger: {sorted(read - allowed)}"
