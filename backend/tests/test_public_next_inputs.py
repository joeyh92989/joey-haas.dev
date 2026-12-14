"""The shared PublicNextInputs loader (#1009): one read of items,
recommendations and holds per miss, the same inputs the separate loaders
produced, and no private row inside it."""

import pytest

from models import Item
from next_load import catalogue_times, load_next
from public_next_inputs import PrivateGame, load_public_next_inputs
from public_outputs import load_public_next
from public_pick_for_me import load_pick_for_me
from public_picks import load_public_inputs, public_picks
from tests.test_public_loaders_snapshot import NOW, _seed
from tests.test_public_query_counts import counting, per_table

pytestmark = pytest.mark.asyncio


async def test_one_miss_reads_items_recommendations_and_holds_once(
    sessionmaker_for_test, engine
):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        with counting(engine) as seen:
            await load_public_next(session, NOW)
    reads = per_table(seen)
    assert reads["items"] == 1
    assert reads["recommendations"] == 1
    assert reads["comic_volumes"] == 1  # the holds
    assert reads["comic_issues"] == 1
    assert len(seen) == 11  # was 18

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


async def test_the_loader_gives_what_the_separate_loaders_gave(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(session, NOW)
        old_next = await load_next(session, public=True)
        old_picks = await load_public_inputs(session, NOW)
        old_sets = await public_picks(session, NOW)
        old_times = await catalogue_times(session)
    store = inputs.store
    assert [c.payload.id for c in store.data.candidates] == [
        c.payload.id for c in old_next.candidates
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
    assert list(inputs.picks.rows) == list(old_picks.rows) == list(old_sets.rows)
    assert store.catalogue == old_times
    assert store.last_finish is not None and store.last_finish.title == "Gamma Tale"


async def test_no_private_row_is_inside_the_loader(sessionmaker_for_test):
    """Private games are reduced to titles and identity at once; every `Item`
    the inputs hold is public."""
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(session, NOW)
    store = inputs.store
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
