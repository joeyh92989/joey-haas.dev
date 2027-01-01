"""Model CRUD smoke for the Closet tables (migration 0014).

The migration tests prove the schema; this proves the ORM mapping writes and
reads it: enum values, the bytea image, the JSONB defaults and the cascades.
"""

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from models import (
    ClosetDayOverride,
    ClosetProfile,
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentDecision,
    GarmentImage,
    GarmentOutcome,
    GarmentStatus,
    GarmentTagSource,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanState,
    OutfitSource,
    Wear,
)


@pytest.mark.asyncio
async def test_closet_rows_round_trip(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        garment = Garment()
        session.add(garment)
        await session.flush()
        assert garment.status is GarmentStatus.UNTAGGED
        assert garment.tag_attempts == 0
        session.add(
            GarmentImage(garment_id=garment.id, webp=b"RIFF", width=4, height=5)
        )

        garment.name = "Oxford, blue"
        garment.category = GarmentCategory.TOP
        garment.seasons = [3, 4, 5]
        garment.tag_source = GarmentTagSource.MANUAL
        garment.status = GarmentStatus.ACTIVE

        outfit = Outfit(
            worn_on=date(2026, 11, 9), occasion="office", source=OutfitSource.PLANNED
        )
        session.add(outfit)
        await session.flush()
        session.add(
            OutfitGarment(
                outfit_id=outfit.id, garment_id=garment.id, slot=GarmentCategory.TOP
            )
        )
        session.add(
            Wear(garment_id=garment.id, worn_on=date(2026, 11, 9), outfit_id=outfit.id)
        )
        session.add(
            OutfitPlan(
                day=date(2026, 11, 10), occasion="office", bike=False, body={"lead": []}
            )
        )
        session.add(ClosetProfile())
        session.add(
            GarmentDecision(
                garment_id=garment.id,
                outcome=GarmentOutcome.KEPT,
                decided_on=date(2026, 11, 9),
            )
        )
        session.add(ClosetSetting(key="tag.last_run", value={"state": "ok"}))
        await session.commit()

    async with sessionmaker_for_test() as session:
        stored = (await session.execute(select(Garment))).scalar_one()
        assert stored.category is GarmentCategory.TOP
        assert stored.seasons == [3, 4, 5]
        image = await session.get(GarmentImage, stored.id)
        assert (image.webp, image.width, image.height) == (b"RIFF", 4, 5)
        profile = await session.get(ClosetProfile, 1)
        assert (profile.repeat_top_days, profile.tag_budget) == (5, 5)
        assert profile.plan_budget == 4
        assert profile.plan_day == 6

        await session.delete(stored)
        await session.commit()

    async with sessionmaker_for_test() as session:
        for model in (GarmentImage, Wear, OutfitGarment, GarmentDecision):
            count = await session.scalar(select(func.count()).select_from(model))
            assert count == 0, model.__name__
        assert await session.scalar(select(func.count()).select_from(Outfit)) == 1


@pytest.mark.asyncio
async def test_plan_state_defaults_to_projected(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(
            OutfitPlan(day=date(2026, 11, 10), occasion="office", bike=False, body={})
        )
        await session.commit()
    async with sessionmaker_for_test() as session:
        plan = (await session.execute(select(OutfitPlan))).scalar_one()
        assert plan.state is OutfitPlanState.PROJECTED
        plan.state = OutfitPlanState.PINNED
        await session.commit()
    async with sessionmaker_for_test() as session:
        plan = (await session.execute(select(OutfitPlan))).scalar_one()
        assert plan.state is OutfitPlanState.PINNED


@pytest.mark.asyncio
async def test_day_override_round_trips_with_null_fields(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(ClosetDayOverride(day=date(2026, 11, 12)))
        session.add(
            ClosetDayOverride(day=date(2026, 11, 13), occasion="casual", bike=True)
        )
        await session.commit()
    async with sessionmaker_for_test() as session:
        empty = await session.get(ClosetDayOverride, date(2026, 11, 12))
        assert empty.occasion is None
        assert empty.bike is None
        assert empty.updated_at is not None
        full = await session.get(ClosetDayOverride, date(2026, 11, 13))
        assert (full.occasion, full.bike) == ("casual", True)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("outcome", "price"),
    [
        (GarmentOutcome.KEPT, "5.00"),
        (GarmentOutcome.SOLD, "0"),
        (GarmentOutcome.SOLD, "-1"),
    ],
)
async def test_only_a_sale_takes_a_price_above_zero(
    sessionmaker_for_test, outcome, price
):
    async with sessionmaker_for_test() as session:
        garment = Garment()
        session.add(garment)
        await session.flush()
        session.add(
            GarmentDecision(
                garment_id=garment.id,
                outcome=outcome,
                decided_on=date(2026, 11, 9),
                sold_price=Decimal(price),
            )
        )
        with pytest.raises(IntegrityError, match="garment_decisions_sold_price"):
            await session.flush()
