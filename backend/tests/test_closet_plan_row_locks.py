"""Row locks on stored outfit plans.

Covers `store()` (closet/today/plan.py): when `auto` skips a pinned or worn
row it ends the transaction its `FOR UPDATE` read opened, so the row is free
for another writer, without changing the row or expiring what the caller had
loaded (#1330).
"""

from datetime import date

import pytest
from sqlalchemy import select

from closet.today import plan as today_plan
from models import ClosetSetting, OutfitPlan, OutfitPlanState
from tests.closet_today_support import today_deps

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
