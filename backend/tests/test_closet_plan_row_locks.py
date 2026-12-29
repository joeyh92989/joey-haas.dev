"""Row locks on stored outfit plans.

Covers `store()` (closet/today/plan.py): when `auto` skips a pinned or worn
row it ends the transaction its `FOR UPDATE` read opened, so the row is free
for another writer, without changing the row or expiring what the caller had
loaded (#1330).

Covers `_weather_check` (closet/today/jobs.py): before it strips a leftover
weather note it locks the row and reads it again, so a Wore this that committed
since its first read is not written over, and a row the session had already
loaded is read again rather than trusted (#1329). Wore this is the real race (it
takes only `wore_lock`, so it can land when the run crosses midnight); a pin,
swap, apply-a-look or override takes `job_lock`, which the job holds, so the
other states are checked defensively. A pinned day is counted as noted only when
the locked row is still pinned.
"""

from datetime import date, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from closet.today import jobs
from closet.today import plan as today_plan
from closet.wardrobe.profile_rules import load_profile, profile_out
from models import ClosetSetting, OutfitPlan, OutfitPlanState
from tests.closet_today_support import today_deps
from tests.test_closet_snapshot import wear_it
from tests.test_closet_today import DAY as SEED_DAY
from tests.test_closet_week_job import START, plan_the_week, seed_forecast

pytestmark = pytest.mark.asyncio

DAY = date(2026, 11, 14)
KEY = (DAY, "casual", False)
STORED = {"day": DAY.isoformat(), "occasion": "casual", "bike": False, "lead": None}


@pytest.mark.parametrize("state", [OutfitPlanState.PINNED, OutfitPlanState.WORN])
async def test_an_auto_store_that_skips_a_row_releases_its_lock(
    sessionmaker_for_test, state
):
    async with sessionmaker_for_test() as session:
        session.add(
            OutfitPlan(day=DAY, occasion="casual", bike=False, body=STORED, state=state)
        )
        session.add(ClosetSetting(key="test.setting", value={"enabled": True}))
        await session.commit()

    async with sessionmaker_for_test() as session:
        row = await session.get(OutfitPlan, KEY)
        setting = await session.get(ClosetSetting, "test.setting")

        body = {**STORED, "ranked_by": "model"}
        assert await today_plan.store(today_deps(), session, body, auto=True) is None

        assert not session.in_transaction()
        async with sessionmaker_for_test() as other:
            # NOWAIT: a lock still held fails at once instead of hanging.
            locked = await other.scalar(
                select(OutfitPlan)
                .where(
                    OutfitPlan.day == DAY,
                    OutfitPlan.occasion == "casual",
                    OutfitPlan.bike.is_(False),
                )
                .with_for_update(nowait=True)
            )
            assert locked.state == state
            assert locked.body == STORED
            await other.rollback()
        # Loaded before the call and still readable: nothing was expired.
        assert (row.state, row.body) == (state, STORED)
        assert setting.value == {"enabled": True}


# --- the weather check (#1329) --------------------------------------------

CHECKED = START + timedelta(days=2)  # a Tuesday: an office day
CHECKED_KEY = (CHECKED, "office", False)
OLD_NOTE = "3 degrees colder than when you pinned this"
NEW_NOTE = "32 degrees colder than when you pinned this"


async def planned_day(factory, *, note: bool) -> dict:
    """The planned week with `CHECKED`'s forecast moved, and with `note`, a
    weather note left on its (projected) row. Returns the row's body."""
    await plan_the_week(factory)
    await seed_forecast(factory, 2, 10, 20)
    async with factory() as session:
        row = await session.get(OutfitPlan, CHECKED_KEY)
        if note:
            row.body = {**row.body, "notes": [*row.body.get("notes", []), OLD_NOTE]}
        await session.commit()
        return row.body


async def stored_row(factory) -> OutfitPlan:
    async with factory() as session:
        return await session.get(OutfitPlan, CHECKED_KEY)


async def pin_with_a_note(factory) -> None:
    """Another writer pins the day and changes its body."""
    async with factory() as session:
        row = await session.get(OutfitPlan, CHECKED_KEY)
        row.state = OutfitPlanState.PINNED
        row.body = {**row.body, "notes": [*row.body.get("notes", []), "kept"]}
        await session.commit()


def after_first_read(monkeypatch, session, then) -> list[bool]:
    """Run `then()` once, right after `session`'s first unlocked read of the
    checked row: between the check's read and its write."""
    real = AsyncSession.get
    fired: list[bool] = []

    async def hooked(self, entity, ident, **kwargs):
        out = await real(self, entity, ident, **kwargs)
        if (
            self is session
            and entity is OutfitPlan
            and ident == CHECKED_KEY
            and not kwargs.get("with_for_update")
            and not fired
        ):
            fired.append(True)
            await then()
        return out

    monkeypatch.setattr(AsyncSession, "get", hooked)
    return fired


async def check(session):
    profile = profile_out(await load_profile(session))
    return await jobs._weather_check(session, profile, CHECKED, CHECKED)


async def test_a_wore_this_between_the_read_and_the_write_is_kept(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    before = await planned_day(factory, note=True)
    worn: list[str] = []

    async def wore():
        # `wear_it` counts its offset from the closet tests' own `DAY` (`SEED_DAY`).
        worn.extend(await wear_it(factory, (CHECKED - SEED_DAY).days))

    async with factory() as session:
        fired = after_first_read(monkeypatch, session, wore)
        moved, noted = await check(session)
        assert not session.in_transaction()
    assert fired
    row = await stored_row(factory)
    assert row.state == OutfitPlanState.WORN
    assert row.body == {**before, "worn_garments": worn}
    assert (moved, noted) == ([], 0)


async def test_a_pin_between_the_read_and_the_write_gets_the_pinned_rules(
    sessionmaker_for_test, monkeypatch
):
    """Defensive: the pin route takes `job_lock`, which the job holds, but a row
    found pinned at the locked read still follows the pinned rules."""
    factory = sessionmaker_for_test
    before = await planned_day(factory, note=True)

    async with factory() as session:
        fired = after_first_read(monkeypatch, session, lambda: pin_with_a_note(factory))
        moved, noted = await check(session)
    assert fired
    row = await stored_row(factory)
    assert row.state == OutfitPlanState.PINNED
    # Only the weather note is replaced, as on any pinned day.
    kept = [n for n in before["notes"] if n != OLD_NOTE]
    assert row.body == {**before, "notes": [*kept, "kept", NEW_NOTE]}
    assert (moved, noted) == ([], 1)


async def test_a_row_the_session_had_loaded_is_read_again(sessionmaker_for_test):
    factory = sessionmaker_for_test
    before = await planned_day(factory, note=False)

    async with factory() as session:
        loaded = await session.get(OutfitPlan, CHECKED_KEY)
        assert loaded.state == OutfitPlanState.PROJECTED
        await session.commit()
        await pin_with_a_note(factory)
        moved, noted = await check(session)
    row = await stored_row(factory)
    assert row.body == {**before, "notes": [*before.get("notes", []), "kept", NEW_NOTE]}
    assert (moved, noted) == ([], 1)


async def lock_checked_row(factory) -> None:
    """Lock the checked row from another session, failing at once if it is held."""
    async with factory() as other:
        await other.get(OutfitPlan, CHECKED_KEY, with_for_update={"nowait": True})
        await other.rollback()


async def test_the_note_is_stripped_under_a_row_lock(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    await planned_day(factory, note=True)
    reads: list[bool] = []

    async with factory() as session:
        real = AsyncSession.get

        async def probed(self, entity, ident, **kwargs):
            out = await real(self, entity, ident, **kwargs)
            if self is session and entity is OutfitPlan and ident == CHECKED_KEY:
                reads.append(True)
                # The second read is the one the strip writes from.
                if len(reads) == 2:
                    with pytest.raises(DBAPIError, match="could not obtain lock"):
                        await lock_checked_row(factory)
            return out

        monkeypatch.setattr(AsyncSession, "get", probed)
        await check(session)
        monkeypatch.undo()
        assert len(reads) == 2
        await lock_checked_row(factory)
    assert OLD_NOTE not in (await stored_row(factory)).body.get("notes", [])


@pytest.mark.parametrize("landed", ["wore", "unpin", "gone"])
async def test_a_pinned_day_changed_before_the_locked_read_is_not_counted(
    sessionmaker_for_test, monkeypatch, landed
):
    factory = sessionmaker_for_test
    await planned_day(factory, note=False)
    await pin_with_a_note(factory)

    async def change():
        if landed == "wore":
            await wear_it(factory, (CHECKED - SEED_DAY).days)
            return
        async with factory() as other:
            row = await other.get(OutfitPlan, CHECKED_KEY)
            if landed == "unpin":
                row.state = OutfitPlanState.PROJECTED
            else:
                await other.delete(row)
            await other.commit()

    async with factory() as session:
        fired = after_first_read(monkeypatch, session, change)
        assert await check(session) == ([], 0)
    assert fired
    row = await stored_row(factory)
    assert row is None or NEW_NOTE not in row.body.get("notes", [])
