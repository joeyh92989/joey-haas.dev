"""Saved trips never touch home history (#846, D4): create, plan, re-plan, swap,
check and patch change `closet_trips` only. Snapshots of every other closet
table are equal before and after, no garment becomes `packed`, and the route
module imports none of the plan writers."""

from __future__ import annotations

import ast
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import inspect, select

import closet_trips_routes
from models import (
    ClosetSetting,
    Garment,
    GarmentDecision,
    GarmentOutcome,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitSource,
    Wear,
)
from tests.test_closet_trips import URL, client_for, make
from tests.test_closet_trips_plan import closet, garment, plan_url

pytestmark = pytest.mark.asyncio

TABLES = (
    OutfitPlan,
    Wear,
    Outfit,
    OutfitGarment,
    Garment,
    GarmentDecision,
    ClosetSetting,
)


async def snapshot(factory) -> dict[str, list[dict]]:
    out = {}
    async with factory() as session:
        for model in TABLES:
            columns = [c.key for c in inspect(model).mapper.column_attrs]
            rows = await session.scalars(select(model))
            out[model.__tablename__] = sorted(
                ({c: repr(getattr(row, c)) for c in columns} for row in rows.unique()),
                key=repr,
            )
    return out


async def seed_history(factory, ids: dict[str, str]) -> None:
    import uuid

    await garment(factory, "top", "Test untagged top", status=GarmentStatus.UNTAGGED)
    gone = await garment(factory, "top", "Test gone top", status=GarmentStatus.GONE)
    async with factory() as session:
        outfit = Outfit(
            worn_on=date(2027, 2, 20), occasion="weekend", source=OutfitSource.PLANNED
        )
        session.add(outfit)
        await session.flush()
        session.add(
            OutfitGarment(
                outfit_id=outfit.id, garment_id=uuid.UUID(ids["top0"]), slot="top"
            )
        )
        session.add(
            Wear(
                garment_id=uuid.UUID(ids["top0"]),
                worn_on=date(2027, 2, 20),
                outfit_id=outfit.id,
            )
        )
        session.add(
            OutfitPlan(
                day=date(2027, 3, 1),
                occasion="weekend",
                bike=False,
                body={"lead": {"top": ids["top1"]}},
            )
        )
        session.add(
            GarmentDecision(
                garment_id=uuid.UUID(gone),
                outcome=GarmentOutcome.SOLD,
                decided_on=date(2027, 2, 1),
            )
        )
        session.add(ClosetSetting(key="plan.last_run", value={"state": "ok"}))
        await session.commit()


async def test_trip_routes_leave_home_history_untouched(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=3)
    await seed_history(sessionmaker_for_test, ids)
    before = await snapshot(sessionmaker_for_test)
    assert before["outfit_plans"] and before["wears"] and before["garment_decisions"]
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        planned = (await client.post(plan_url(trip))).json()
        await client.post(plan_url(trip))
        top = next(
            p["id"] for p in planned["day_plans"][0]["outfit"] if p["slot"] == "top"
        )
        other = next(i for k, i in ids.items() if k.startswith("top") and i != top)
        r = await client.put(
            f"{URL}/{trip['id']}/swaps",
            json={"day": "2027-03-01", "slot": "top", "garment_id": other},
        )
        assert r.status_code == 200, r.text
        r = await client.put(
            f"{URL}/{trip['id']}/checked",
            json={"garment_id": ids["bottom"], "checked": True},
        )
        assert r.status_code == 200, r.text
        r = await client.patch(f"{URL}/{trip['id']}", json={"name": "Test renamed"})
        assert r.status_code == 200, r.text
        await client.post(plan_url(trip))
    assert await snapshot(sessionmaker_for_test) == before


async def test_a_plan_never_marks_or_changes_a_garment(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    await seed_history(sessionmaker_for_test, ids)

    async def statuses() -> dict:
        async with sessionmaker_for_test() as session:
            return {g.id: g.status for g in await session.scalars(select(Garment))}

    before = await statuses()
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        await client.post(plan_url(trip))
    after = await statuses()
    assert after == before
    assert GarmentStatus.PACKED not in after.values()


async def test_the_routes_module_does_not_import_the_plan_writers():
    source = Path(closet_trips_routes.__file__).read_text()
    tree = ast.parse(source)
    banned = {"make_plan", "store", "make_week", "closet_review_routes"}
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            names.add((node.module or "").split(".")[0])
            names |= {a.name for a in node.names}
        elif isinstance(node, ast.Name):
            names.add(node.id)
        elif isinstance(node, ast.Attribute):
            names.add(node.attr)
    assert not banned & names
    # No assignment to a garment's status anywhere in the module.
    for node in ast.walk(tree):
        targets = []
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
            targets = [node.target]
        for target in targets:
            assert not (isinstance(target, ast.Attribute) and target.attr == "status")
