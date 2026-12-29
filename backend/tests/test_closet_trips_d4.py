"""Saved trips never touch home history (#846, D4): create, plan, re-plan, swap,
check and patch change `closet_trips` only. A snapshot of every table but
`closet_trips` and `alembic_version` is equal before and after, no garment
becomes `packed`, and the route module imports none of the plan writers."""

from __future__ import annotations

import ast
import hashlib
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import select

from closet import trips_routes as closet_trips_routes
from models import (
    Base,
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

# The tables a trip route may write; everything else in the schema is snapshotted.
EXEMPT = {"closet_trips", "alembic_version"}


async def snapshot(factory) -> dict[str, tuple[int, str]]:
    """Per table: row count and a hash of every row's text, ordered by primary
    key. Covers every table in the metadata, so a write anywhere is caught."""
    out = {}
    async with factory() as session:
        for table in Base.metadata.sorted_tables:
            if table.name in EXEMPT:
                continue
            order = list(table.primary_key.columns) or list(table.columns)
            rows = (
                await session.execute(
                    select(*table.columns).order_by(*order)  # type: ignore[arg-type]
                )
            ).all()
            digest = hashlib.sha256(
                "\n".join(repr(tuple(r)) for r in rows).encode()
            ).hexdigest()
            out[table.name] = (len(rows), digest)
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
    for table in ("outfit_plans", "wears", "garment_decisions", "garments"):
        assert before[table][0] > 0, table
    assert "closet_trips" not in before and "alembic_version" not in before
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        first = await client.post(plan_url(trip))
        assert first.status_code == 200, first.text
        planned = first.json()
        again = await client.post(plan_url(trip))
        assert again.status_code == 200, again.text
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
        replan = await client.post(plan_url(trip))
        assert replan.status_code == 200, replan.text
        r = await client.patch(f"{URL}/{trip['id']}", json={"pack_light": True})
        assert r.status_code == 200, r.text
        light = await client.post(plan_url(trip))
        assert light.status_code == 200, light.text
        gone = await client.delete(f"{URL}/{trip['id']}")
        assert gone.status_code == 204, gone.text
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
        response = await client.post(plan_url(trip))
        assert response.status_code == 200, response.text
        read = response.json()
        assert read["planned"] is True and read["packing"]
    after = await statuses()
    assert after == before
    assert GarmentStatus.PACKED not in after.values()


async def test_the_routes_module_does_not_import_the_plan_writers():
    source = Path(closet_trips_routes.__file__).read_text()
    tree = ast.parse(source)
    banned = {"make_plan", "store", "make_week", "review_routes"}
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                names |= set(a.name.split("."))
        elif isinstance(node, ast.ImportFrom):
            names |= set((node.module or "").split("."))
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
