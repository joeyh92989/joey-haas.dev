"""GET /api/closet/history: worn days, newest first (#834)."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from models import (
    Garment,
    GarmentCategory,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitSource,
)
from tests.test_closet_today import DAY, client_for

pytestmark = pytest.mark.asyncio


async def add_garment(factory, name: str, category: str) -> str:
    async with factory() as session:
        row = Garment(
            name=name,
            category=GarmentCategory(category),
            warmth=2,
            formality=3,
            seasons=[],
            status=GarmentStatus.ACTIVE,
            tag_attempts=0,
        )
        session.add(row)
        await session.commit()
        return str(row.id)


async def add_outfit(
    factory,
    offset: int,
    garments: dict[str, str],
    *,
    occasion: str = "office",
    bike: bool = False,
    not_this: str | None = None,
) -> str:
    async with factory() as session:
        outfit = Outfit(
            worn_on=DAY + timedelta(days=offset),
            occasion=occasion,
            bike=bike,
            source=OutfitSource.PLANNED,
            not_this=not_this,
        )
        session.add(outfit)
        await session.flush()
        for slot, gid in garments.items():
            session.add(
                OutfitGarment(
                    outfit_id=outfit.id,
                    garment_id=uuid.UUID(gid),
                    slot=GarmentCategory(slot),
                )
            )
        await session.commit()
        return str(outfit.id)


async def seeded(factory, offsets):
    top = await add_garment(factory, "teal henley", "top")
    bottom = await add_garment(factory, "sand shorts", "bottom")
    for offset in offsets:
        await add_outfit(factory, offset, {"top": top, "bottom": bottom})
    return top, bottom


async def test_history_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/closet/history")).status_code == 401


async def test_empty(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/closet/history")
    assert response.status_code == 200
    assert response.json() == {"days": [], "total": 0, "limit": 30, "offset": 0}


async def test_newest_first_with_the_wore_shape(sessionmaker_for_test):
    top, bottom = await seeded(sessionmaker_for_test, [-3, 0, -1])
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/history")).json()
    assert [d["day"] for d in body["days"]] == [
        (DAY + timedelta(days=o)).isoformat() for o in (0, -1, -3)
    ]
    assert body["total"] == 3
    first = body["days"][0]
    assert set(first) == {"day", "occasion", "bike", "source", "garments", "editable"}
    assert first["occasion"] == "office"
    assert first["bike"] is False
    assert first["source"] == "planned"
    assert sorted(first["garments"], key=lambda g: g["slot"]) == [
        {"slot": "bottom", "id": bottom},
        {"slot": "top", "id": top},
    ]


async def test_one_item_per_day_and_feedback_rows_are_left_out(sessionmaker_for_test):
    top, _ = await seeded(sessionmaker_for_test, [-1])
    await add_outfit(sessionmaker_for_test, -2, {"top": top}, not_this="too warm")
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/history")).json()
    assert [d["day"] for d in body["days"]] == [(DAY - timedelta(days=1)).isoformat()]
    assert body["total"] == 1


async def test_the_latest_outfit_of_a_day_wins(sessionmaker_for_test):
    old = await add_garment(sessionmaker_for_test, "old tee", "top")
    new = await add_garment(sessionmaker_for_test, "new shirt", "top")
    older = await add_outfit(sessionmaker_for_test, -1, {"top": old})
    newer = await add_outfit(sessionmaker_for_test, -1, {"top": new})
    async with sessionmaker_for_test() as session:
        for outfit_id, hour in ((older, 8), (newer, 18)):
            row = await session.get(Outfit, uuid.UUID(outfit_id))
            row.created_at = datetime(2026, 12, 1, hour, tzinfo=timezone.utc)
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/history")).json()
    assert body["total"] == 1
    assert body["days"][0]["garments"] == [{"slot": "top", "id": new}]


async def test_paging(sessionmaker_for_test):
    await seeded(sessionmaker_for_test, range(0, -5, -1))
    async with client_for(sessionmaker_for_test) as client:
        page = (await client.get("/api/closet/history?limit=2&offset=1")).json()
        past = (await client.get("/api/closet/history?limit=2&offset=9")).json()
    assert [d["day"] for d in page["days"]] == [
        (DAY - timedelta(days=o)).isoformat() for o in (1, 2)
    ]
    assert (page["total"], page["limit"], page["offset"]) == (5, 2, 1)
    assert past["days"] == [] and past["total"] == 5


@pytest.mark.parametrize(
    ("query", "status"),
    [
        ("limit=0", 422),
        ("limit=101", 422),
        ("limit=100", 200),
        ("limit=1", 200),
        ("offset=-1", 422),
        ("offset=0", 200),
    ],
)
async def test_bounds(sessionmaker_for_test, query, status):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/closet/history?{query}")
    assert response.status_code == status


async def test_editable_flag_boundaries(sessionmaker_for_test):
    await seeded(sessionmaker_for_test, [1, 0, -14, -15])
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/history")).json()
    editable = {
        (date.fromisoformat(d["day"]) - DAY).days: d["editable"] for d in body["days"]
    }
    assert editable == {1: False, 0: True, -14: True, -15: False}
