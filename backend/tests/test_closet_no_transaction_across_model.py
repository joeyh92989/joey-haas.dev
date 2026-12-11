"""The closet's model call holds no database transaction (#645).

`make_plan` reads, then waits on the model for up to a minute or more. With
`rank.images` off (the default) it used to read the setting after its commit
and wait with that read's transaction open. And `store` read the stored row
through the identity map, so a change made during the wait was invisible to it.
"""

import uuid

import pytest
from sqlalchemy import select

from models import Garment, GarmentStatus, OutfitPlan, OutfitPlanQueue, OutfitPlanState
from tests.test_closet_today import (
    DAY,
    FakeProvider,
    client_for,
    paint,
    seed,
    switch_on,
)
from tests.test_closet_week import seed_week
from tests.test_closet_week_job import WeekProvider, week_client
from tests.test_no_transaction_across_slow_calls import Recorder

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("images", [False, True])
async def test_make_plan_holds_no_transaction_through_the_model(
    sessionmaker_for_test, images
):
    ids = await seed(sessionmaker_for_test)
    if images:
        await paint(sessionmaker_for_test, ids)
        await switch_on(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)

    class Probe(FakeProvider):
        async def complete_json(self, *args, **kwargs):
            rec.check()
            return await super().complete_json(*args, **kwargs)

    async with client_for(rec, Probe(None, None)) as client:
        today = await client.get("/api/closet/today")
        planned = await client.post(
            "/api/closet/plan", json={"day": DAY.isoformat(), "occasion": "office"}
        )
    assert today.status_code == 200 and planned.status_code == 200
    assert rec.held_during_calls
    rec.assert_released()


async def test_a_wear_recorded_during_the_model_call_is_not_overwritten(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    ids = await seed(factory)
    async with client_for(factory, FakeProvider(None)) as client:
        plan = (await client.get("/api/closet/today")).json()["plan"]
    victim = plan["lead"]["garments"][0]["id"]
    async with factory() as session:  # the stored plan is now stale
        garment = await session.get(Garment, uuid.UUID(victim))
        garment.status = GarmentStatus.PACKED
        await session.commit()

    class Wearing(FakeProvider):
        async def complete_json(self, *args, **kwargs):
            # Wore this lands while the model thinks: the row is the record.
            async with factory() as other:
                row = (await other.scalars(select(OutfitPlan))).one()
                row.state = OutfitPlanState.WORN
                row.queue_state = OutfitPlanQueue.NONE
                row.body = {**row.body, "worn_garments": [ids["blue shirt"]]}
                await other.commit()
            return await super().complete_json(*args, **kwargs)

    async with client_for(factory, Wearing(None)) as client:
        again = await client.get("/api/closet/today")
    assert again.status_code == 200
    async with factory() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [ids["blue shirt"]]
    assert row.queue_state == OutfitPlanQueue.NONE


async def test_a_pin_made_during_the_model_call_survives_get_today(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await seed(factory)
    async with client_for(factory, FakeProvider(None)) as client:
        plan = (await client.get("/api/closet/today")).json()["plan"]
    victim = plan["lead"]["garments"][0]["id"]
    async with factory() as session:  # the stored plan is now stale
        garment = await session.get(Garment, uuid.UUID(victim))
        garment.status = GarmentStatus.PACKED
        await session.commit()

    class Pinning(FakeProvider):
        async def complete_json(self, *args, **kwargs):
            async with factory() as other:
                row = (await other.scalars(select(OutfitPlan))).one()
                row.state = OutfitPlanState.PINNED
                await other.commit()
            return await super().complete_json(*args, **kwargs)

    async with client_for(factory, Pinning(None)) as client:
        again = await client.get("/api/closet/today")
    assert again.status_code == 200 and again.json()["plan"] is not None
    async with factory() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
    # GET /today never overwrites a pin the owner made meanwhile.
    assert row.state == OutfitPlanState.PINNED
    assert row.body["lead"] == plan["lead"]


async def test_the_week_job_holds_no_transaction_through_the_model(
    sessionmaker_for_test,
):
    """The weekly baseline (#560) plans seven days, reads photos, then waits
    on one long call: nothing may be open while it does."""
    await seed_week(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)

    async def check():
        rec.check()

    async with week_client(rec, WeekProvider(during=check)) as client:
        response = await client.post("/api/closet/jobs/week")
    assert response.status_code == 200 and response.json()["days_full"] == 7
    assert rec.held_during_calls
    rec.assert_released()
