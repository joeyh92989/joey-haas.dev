"""`follow_on` without a snapshot (the backfill, swap, apply, queue run and week
job call it so, #833): a Wore this that commits mid-walk is never written over,
and the walk never plans a day before today."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from closet import domain as closet
from closet.today import facts, feedback, plan, plans, reading, week
from closet.wardrobe.profile_rules import load_profile, profile_out
from models import OutfitPlan, OutfitPlanState
from tests.closet_today_support import today_deps
from tests.test_closet_snapshot import wear_it
from tests.test_closet_today import DAY
from tests.test_closet_week import boom
from tests.test_closet_week_edit import (
    edit_row,
    follow_setup,
    row_on,
)

pytestmark = pytest.mark.asyncio


async def changed_day(factory, lead_of: int, days_back: int) -> closet.ProjectedDay:
    """A changed day `days_back` before today whose lead is row `lead_of`'s."""
    row = await row_on(factory, lead_of)
    garments = row.body["lead"]["garments"]
    return closet.ProjectedDay(
        DAY - timedelta(days=days_back),
        frozenset(g["id"] for g in garments),
        closet.outfit_key([(g["slot"], g["id"]) for g in garments]),
    )


async def walk(factory, fake, through):
    deps = today_deps(provider_factory=boom, today=lambda: DAY)
    async with factory() as session:
        profile = profile_out(await load_profile(session))
        return await week.follow_on(
            deps, session, profile, [fake], through, after=fake.day
        )


def pause_before_today(monkeypatch, name, then):
    """Run `then()` inside the module-level coroutine `name`, once, when it is
    called for today: the walk is mid-way, before today's write."""
    real = getattr(reading, name)
    fired: list[bool] = []

    async def hooked(session, *args, **kwargs):
        out = await real(session, *args, **kwargs)
        if DAY in args and not fired:
            fired.append(True)
            await then()
        return out

    # `reading` owns the name; patch every module that reads it.
    for module in (reading, facts, feedback, plan, plans, week):
        if getattr(module, name, None) is real:
            monkeypatch.setattr(module, name, hooked)
    return fired


@pytest.mark.parametrize("pinned", [True, False])
async def test_a_wore_this_mid_walk_is_not_written_over(
    sessionmaker_for_test, monkeypatch, pinned
):
    factory = sessionmaker_for_test
    await follow_setup(factory)
    # A pinned body with a stale note: the walk would rewrite it without.
    saturday = (
        {**(await row_on(factory, 4)).body, "notes": ["stale"]}
        if pinned
        else ((await row_on(factory, 4)).body)
    )
    await edit_row(
        factory,
        0,
        body=saturday,
        state=OutfitPlanState.PINNED if pinned else OutfitPlanState.PROJECTED,
    )
    fake = await changed_day(factory, 4, 2)  # repeats today's top
    after = (await row_on(factory, 1)).body
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(factory, 0))

    # Pinned: the note path reads the worn history; projected: the re-plan
    # loads the day's pieces. Both come right before the write.
    fired = pause_before_today(
        monkeypatch, "worn_history" if pinned else "load_pieces", wore
    )
    moved = await walk(factory, fake, DAY + timedelta(days=1))
    assert fired
    row = await row_on(factory, 0)
    assert row.state == OutfitPlanState.WORN
    assert row.body == {**saturday, "worn_garments": worn}  # not replaced
    assert moved == []
    assert (await row_on(factory, 1)).body == after


async def test_the_walk_never_plans_a_day_before_today(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await follow_setup(factory)
    fake = await changed_day(factory, 3, 3)
    today_row = await row_on(factory, 0)
    past = today_row.body  # a past projected day repeating the changed top
    past = {**past, "lead": (await row_on(factory, 3)).body["lead"]}
    async with factory() as session:
        session.add(
            OutfitPlan(
                day=DAY - timedelta(days=1),
                occasion=today_row.occasion,
                bike=today_row.bike,
                state=OutfitPlanState.PROJECTED,
                body=past,
            )
        )
        await session.commit()
    moved = await walk(factory, fake, DAY + timedelta(days=1))
    async with factory() as session:
        yesterday = await session.scalar(
            select(OutfitPlan).where(OutfitPlan.day == DAY - timedelta(days=1))
        )
    assert yesterday is not None and yesterday.body == past
    assert DAY - timedelta(days=1) not in moved
