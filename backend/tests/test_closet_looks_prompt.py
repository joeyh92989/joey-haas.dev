"""Saved looks in the ranking prompt (#837): which looks `liked_looks` hands the
prompt, and that the plan route sends them with no extra model call."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest

from closet import today_routes as closet_today_routes
from closet.looks_routes import liked_looks
from closet.today_routes import create_closet_today_router
from models import (
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentStatus,
    Look,
    LookGarment,
)
from tests.test_closet_today import DAY, FakeProvider, client_for, seed

pytestmark = pytest.mark.asyncio

LINE = "Outfits the owner liked: "


async def save_look(
    factory,
    ids,
    names,
    *,
    occasion: str | None = "office",
    applied: date | None = None,
    **kw,
):
    """A look over the seeded garments `names` (slot = the garment's category)."""
    async with factory() as session:
        rows = [await session.get(Garment, ids[n]) for n in names]
        look = Look(name="Test look", occasion=occasion, last_applied_on=applied, **kw)
        session.add(look)
        await session.flush()
        for row in rows:
            session.add(
                LookGarment(look_id=look.id, slot=row.category, garment_id=row.id)
            )
        await session.commit()
        return look.id


async def read(factory, occasion="office", excluded=frozenset()):
    async with factory() as session:
        return await liked_looks(session, occasion, excluded)


async def test_looks_come_back_by_name_most_recently_applied_first(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    old, new = date(2026, 11, 1), date(2026, 11, 8)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"], applied=old)
    await save_look(
        sessionmaker_for_test, ids, ["white shirt", "grey trousers"], applied=new
    )
    got = await read(sessionmaker_for_test)
    assert got == [["white shirt", "grey trousers"], ["navy oxford", "chinos"]]


async def test_a_never_applied_look_follows_the_applied_ones_newest_saved_first(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford"])
    await save_look(sessionmaker_for_test, ids, ["white shirt"])
    await save_look(sessionmaker_for_test, ids, ["grey trousers"], applied=DAY)
    got = await read(sessionmaker_for_test)
    assert got == [["grey trousers"], ["white shirt"], ["navy oxford"]]


async def test_other_occasions_and_untagged_looks_are_left_out(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford"], occasion="weekend")
    await save_look(sessionmaker_for_test, ids, ["white shirt"], occasion=None)
    await save_look(sessionmaker_for_test, ids, ["grey trousers"], occasion="office")
    assert await read(sessionmaker_for_test, "office") == [["grey trousers"]]


async def test_a_look_with_an_inactive_piece_is_left_out_whole(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"])
    await save_look(sessionmaker_for_test, ids, ["white shirt", "grey trousers"])
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, ids["chinos"])
        row.status = GarmentStatus.PACKED
        await session.commit()
    assert await read(sessionmaker_for_test) == [["white shirt", "grey trousers"]]


async def test_a_look_with_a_piece_that_changed_category_is_left_out(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"])
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, ids["chinos"])
        row.category = GarmentCategory.SHOES
        await session.commit()
    assert await read(sessionmaker_for_test) == []


async def test_a_look_with_a_piece_turned_down_for_the_day_is_left_out(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"])
    got = await read(sessionmaker_for_test, excluded=frozenset({ids["chinos"]}))
    assert got == []


async def test_the_cap_is_three_and_skipped_looks_do_not_use_it_up(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, ids["grey trousers"])
        row.status = GarmentStatus.PACKED
        await session.commit()
    # The newest look is unavailable; four more qualify.
    await save_look(sessionmaker_for_test, ids, ["grey trousers"], applied=DAY)
    for n, name in enumerate(["navy oxford", "white shirt", "chinos", "sneakers"]):
        await save_look(
            sessionmaker_for_test,
            ids,
            [name],
            applied=DAY - timedelta(days=n + 1),
        )
    got = await read(sessionmaker_for_test)
    assert got == [["navy oxford"], ["white shirt"], ["chinos"]]


async def test_the_plan_call_sends_the_looks_and_makes_no_extra_call(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"], applied=DAY)
    await save_look(sessionmaker_for_test, ids, ["white shirt"], occasion="weekend")
    provider = FakeProvider(None)
    async with client_for(sessionmaker_for_test, provider) as client:
        await client.post("/api/closet/plan", json={})
    assert len(provider.calls) == 1
    prompt = provider.calls[0][0]
    assert f"{LINE}navy oxford + chinos." in prompt
    assert prompt.count(LINE) == 1
    assert "white shirt" not in prompt.split("Garments:\n")[0]


async def test_no_looks_leaves_the_plan_prompt_without_the_line(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    provider = FakeProvider(None)
    async with client_for(sessionmaker_for_test, provider) as client:
        await client.post("/api/closet/plan", json={})
    assert LINE not in provider.calls[0][0]


async def test_a_look_with_a_nameless_piece_shows_it_as_unnamed_slot(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"])
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, ids["chinos"])
        row.name = None
        await session.commit()
    category = row.category.value
    assert await read(sessionmaker_for_test) == [["navy oxford", f"unnamed {category}"]]


async def test_the_looks_line_collapses_whitespace_in_names(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"], applied=DAY)
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, ids["chinos"])
        row.name = "  slim \n  chinos "
        await session.commit()
    provider = FakeProvider(None)
    async with client_for(sessionmaker_for_test, provider) as client:
        await client.post("/api/closet/plan", json={})
    assert f"{LINE}navy oxford + slim chinos." in provider.calls[0][0]


async def test_a_rules_only_plan_skips_the_looks_read(
    sessionmaker_for_test, monkeypatch
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"], applied=DAY)

    async def boom(*args, **kwargs):
        raise AssertionError("liked_looks must not run without the model")

    monkeypatch.setattr(closet_today_routes, "liked_looks", boom)
    router = create_closet_today_router(
        sessionmaker_for_test, provider_factory=None, today=lambda: DAY
    )
    async with sessionmaker_for_test() as session:
        plan = await router.make_plan(  # type: ignore[attr-defined]
            session, DAY, "office", False, use_model=False
        )
    assert plan is not None


async def test_a_locked_piece_turned_down_does_not_knock_its_look_out(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    await save_look(sessionmaker_for_test, ids, ["navy oxford", "chinos"], applied=DAY)
    async with sessionmaker_for_test() as session:
        session.add(
            GarmentFeedback(
                garment_id=uuid.UUID(ids["chinos"]),
                kind=GarmentFeedbackKind.NOT_TODAY,
                day=DAY,
            )
        )
        await session.commit()
    provider = FakeProvider(None)
    async with client_for(sessionmaker_for_test, provider) as client:
        await client.post("/api/closet/plan", json={"lock": ids["chinos"]})
    assert f"{LINE}navy oxford + chinos." in provider.calls[0][0]
