"""The shared PublicNextInputs loader (#1009): one read of items,
recommendations and holds per miss, the same inputs the separate loaders
produced, and no private row inside it."""

from datetime import UTC, datetime, time

import pytest
from sqlalchemy import select

from comics.domain import held_ranges
from comics.store import load_holds_many
from models import Item, ItemType, PickAction, PickEvent
from next_load import catalogue_times, load_next, row_of
from public_next_inputs import PrivateGame, load_public_next_inputs
from public_outputs import load_public_next
from public_pick_for_me import load_pick_for_me
from public_picks import PublicInputs, build_public_sets
from tests.test_public_loaders_snapshot import NOW, _seed
from tests.test_public_query_counts import counting, per_table

pytestmark = pytest.mark.asyncio


async def _old_public_inputs(session, now) -> PublicInputs:
    """The oracle: public_picks.load_public_inputs as it was before the shared
    loader (kept here so the new one is compared against the old reads)."""
    from public_comics import read_marks_by_item
    from shelf.picker_routes import load_play_records, to_picker_item

    rows = list(
        (await session.execute(select(Item).where(Item.is_public.is_(True)))).scalars()
    )
    ids = [row.id for row in rows]
    plays = await load_play_records(session, ids)
    midnight = datetime.combine(now.astimezone(UTC).date(), time.min, tzinfo=UTC)
    never = (
        await session.execute(
            select(PickEvent.item_id).where(
                PickEvent.item_id.in_(ids),
                PickEvent.action == PickAction.NEVER,
                PickEvent.created_at < midnight,
            )
        )
    ).scalars()
    comic_ids = [row.id for row in rows if row.type == ItemType.COMIC]
    marks = await read_marks_by_item(session, comic_ids)
    holds = await load_holds_many(session, comic_ids)
    return PublicInputs(
        rows={str(row.id): row for row in rows},
        items=[
            to_picker_item(
                row,
                play=plays.get(row.id),
                read_marks=marks.get(row.id, 0),
                held=held_ranges(holds.get(row.id)),
            )
            for row in rows
        ],
        never=frozenset(str(item_id) for item_id in never),
    )


async def test_one_miss_reads_items_recommendations_and_holds_once(
    sessionmaker_for_test, engine
):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        with counting(engine) as seen:
            await load_public_next(session, NOW)
    reads = per_table(seen)
    # The public rows whole, and the private games as a projection.
    assert reads["items"] == 2
    private = [sql for sql in seen if "is_public IS false" in sql]
    assert len(private) == 1
    assert "items.notes" not in private[0]
    assert "items.source_metadata" not in private[0]
    assert reads["recommendations"] == 1
    assert reads["comic_volumes"] == 1  # the holds
    assert reads["comic_issues"] == 1
    assert len(seen) == 12  # was 18

    async with sessionmaker_for_test() as session:
        with counting(engine) as seen:
            await load_pick_for_me(session, NOW)
    reads = per_table(seen)
    assert (reads["items"], reads["recommendations"], reads["comic_volumes"]) == (
        1,
        0,
        1,
    )
    assert len(seen) == 6
    # Pick for me reads no private row at all.
    assert not [sql for sql in seen if "is_public IS false" in sql]


async def test_the_loader_gives_what_the_separate_loaders_gave(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(session, NOW)
        old_next = await load_next(session, public=True)
        old_picks = await _old_public_inputs(session, NOW)
        old_times = await catalogue_times(session)
    store = inputs.store
    assert store is not None
    assert [row_of(c).id for c in store.data.candidates] == [
        row_of(c).id for c in old_next.candidates
    ]
    assert store.data.generated_at == old_next.generated_at
    assert [i.id for i in store.data.public_games] == [
        i.id for i in old_next.public_games
    ]
    assert store.data.taste == old_next.taste
    assert [g.title for g in store.data.private_games] == [
        g.title for g in old_next.private_games
    ]
    assert inputs.picks.never == old_picks.never
    assert inputs.picks.items == old_picks.items
    assert list(inputs.picks.rows) == list(old_picks.rows)
    today = NOW.date()
    assert build_public_sets(
        inputs.picks.items, inputs.picks.never, today
    ) == build_public_sets(old_picks.items, old_picks.never, today)
    assert store.catalogue == old_times
    assert store.last_finish is not None and store.last_finish.title == "Gamma Tale"


async def test_no_private_row_is_inside_the_loader(sessionmaker_for_test):
    """Private games are reduced to titles and identity at once; every `Item`
    the inputs hold is public."""
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(session, NOW)
    store = inputs.store
    assert store is not None
    held = [
        *inputs.picks.rows.values(),
        *store.data.public_games,
        *store.comics,
    ]
    if store.last_finish is not None:
        held.append(store.last_finish)
    assert held and all(isinstance(item, Item) and item.is_public for item in held)
    assert store.data.private_games
    assert all(isinstance(g, PrivateGame) for g in store.data.private_games)
    assert {g.title for g in store.data.private_games} == {
        "Secret Saga",
        "Owned Answer",
    }
    assert not any(
        "Secret Saga" in picker.title for picker in inputs.picks.items
    )  # the profile is public rows only


async def test_pick_for_me_skips_what_only_next_reads(sessionmaker_for_test, engine):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(session, NOW, store=False)
    assert inputs.store is None
    assert inputs.picks.rows
