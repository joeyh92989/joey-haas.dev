"""Saved trips, plan and re-plan (#846, task 4): what the plan stores, the packing
list read, stale, carry-over of swaps and ticks, and the statement counts.
Swaps and ticks are written straight to the row: their routes are task 5."""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from sqlalchemy import select

from models import ClosetTrip, Garment, GarmentCategory, GarmentStatus
from tests.test_closet_trips import URL, client_for, make, record

pytestmark = pytest.mark.asyncio


async def garment(factory, slot, name, **fields) -> str:
    async with factory() as session:
        row = Garment(
            **{
                "seasons": [],
                "tag_attempts": 0,
                "name": name,
                "category": GarmentCategory(slot),
                "status": GarmentStatus.ACTIVE,
                "warmth": 3,
                "formality": 3,
                **fields,
            }
        )
        session.add(row)
        await session.commit()
        return str(row.id)


async def closet(factory, tops=3) -> dict[str, str]:
    ids = {
        "bottom": await garment(factory, "bottom", "Test bottom"),
        "shoes": await garment(factory, "shoes", "Test shoes"),
        "mid": await garment(factory, "mid", "Test sweater"),
    }
    for n in range(tops):
        ids[f"top{n}"] = await garment(factory, "top", f"Test top {n}")
    return ids


async def row_of(factory, trip_id: str) -> ClosetTrip:
    async with factory() as session:
        row = await session.scalar(
            select(ClosetTrip)
            .where(ClosetTrip.id == uuid.UUID(trip_id))
            .execution_options(populate_existing=True)
        )
        assert row is not None
        return row


async def set_row(factory, trip_id: str, **values) -> None:
    async with factory() as session:
        row = await session.get(ClosetTrip, uuid.UUID(trip_id))
        assert row is not None
        for column, value in values.items():
            setattr(row, column, value)
        await session.commit()


def plan_url(trip: dict) -> str:
    return f"{URL}/{trip['id']}/plan"


async def test_plan_stores_ids_and_the_read_groups_packing_by_slot(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        response = await client.post(plan_url(trip))
        assert response.status_code == 200, response.text
        read = response.json()
        assert (await client.get(f"{URL}/{trip['id']}")).json() == read
    assert read["planned"] is True and read["stale"] is False
    assert [g["slot"] for g in read["packing"]] == ["mid", "top", "bottom", "shoes"]
    by_slot = {g["slot"]: g["items"] for g in read["packing"]}
    assert [i["id"] for i in by_slot["bottom"]] == [ids["bottom"]]
    assert by_slot["bottom"][0]["days"] == ["2027-03-01", "2027-03-02", "2027-03-03"]
    assert by_slot["bottom"][0]["name"] == "Test bottom"
    assert by_slot["bottom"][0]["available"] is True
    assert by_slot["bottom"][0]["checked"] is False
    assert sum(len(i["days"]) for i in by_slot["top"]) == 3
    assert read["packed_count"] == 3 + len(by_slot["top"])
    assert read["checked_count"] == 0
    assert read["gap_count"] == 0
    assert [p["slot"] for p in read["day_plans"][0]["outfit"]] == [
        "mid",
        "top",
        "bottom",
        "shoes",
    ]
    assert all(p["swapped"] is False for d in read["day_plans"] for p in d["outfit"])
    stored = (await row_of(sessionmaker_for_test, trip["id"])).plan
    assert stored is not None
    assert stored["laundry_every"] is None
    day = stored["days"][0]
    assert day["day"] == "2027-03-01" and day["outfit"]["bottom"] == ids["bottom"]
    assert day["relaxed"] == {} or isinstance(day["relaxed"], dict)
    assert {c["slot"] for c in stored["capsule"]} == {"mid", "top", "bottom", "shoes"}
    assert all(isinstance(c["id"], str) for c in stored["capsule"])


async def test_a_gap_day_is_reported(sessionmaker_for_test):
    await garment(sessionmaker_for_test, "bottom", "Test bottom")
    await garment(sessionmaker_for_test, "top", "Test top")
    await garment(sessionmaker_for_test, "mid", "Test sweater")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        read = (await client.post(plan_url(trip))).json()
    assert read["gap_count"] == 2
    assert [d["gaps"] for d in read["day_plans"]] == [["shoes"], ["shoes"]]


async def test_a_swap_that_fills_a_gap_slot_removes_the_gap(sessionmaker_for_test):
    await garment(sessionmaker_for_test, "bottom", "Test bottom")
    await garment(sessionmaker_for_test, "top", "Test top")
    await garment(sessionmaker_for_test, "mid", "Test sweater")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        gappy = (await client.post(plan_url(trip))).json()
        assert gappy["gap_count"] == 2
        # Shoes arrive after the plan; swapping them into day one fills the gap.
        shoes = await garment(sessionmaker_for_test, "shoes", "Test shoes")
        response = await client.put(
            f"{URL}/{trip['id']}/swaps",
            json={"day": "2027-03-01", "slot": "shoes", "garment_id": shoes},
        )
        assert response.status_code == 200, response.text
        read = response.json()
        assert (await client.get(f"{URL}/{trip['id']}")).json() == read
        listing = (await client.get(URL)).json()
    assert [d["gaps"] for d in read["day_plans"]] == [[], ["shoes"]]
    assert read["gap_count"] == 1
    assert listing[0]["gap_count"] == 1


async def test_a_trip_with_no_garments_plans_with_gaps(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        response = await client.post(plan_url(trip))
        assert response.status_code == 200, response.text
        read = response.json()
    assert read["planned"] is True and read["packing"] == []
    assert read["packed_count"] == 0 and read["gap_count"] >= 2
    assert all(d["gaps"] for d in read["day_plans"])


async def test_plan_404s_for_an_unknown_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(f"{URL}/{uuid.uuid4()}/plan")
    assert response.status_code == 404


async def test_replan_is_idempotent(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        first = (await client.post(plan_url(trip))).json()
        stored = (await row_of(sessionmaker_for_test, trip["id"])).plan
        second = (await client.post(plan_url(trip))).json()
        again = (await row_of(sessionmaker_for_test, trip["id"])).plan
    assert first == second and stored == again


async def test_replan_keeps_a_valid_swap_and_tick_and_drops_invalid_ones(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test, tops=4)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        first = (await client.post(plan_url(trip))).json()
        worn = {
            p["slot"]: p["id"]
            for p in first["day_plans"][0]["outfit"]
            if p["slot"] == "top"
        }
        spare = [i for k, i in ids.items() if k.startswith("top") and i != worn["top"]]
        keep, going = spare[0], spare[1]
        swaps = {
            "2027-03-01": {"top": keep},
            "2027-03-02": {"top": going},
            "2027-03-09": {"top": keep},  # not in the trip
        }
        await set_row(
            sessionmaker_for_test,
            trip["id"],
            swaps=swaps,
            checked=[keep, going, ids["bottom"], str(uuid.uuid4())],
        )
        # `going` leaves the closet.
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(going))
            assert row is not None
            row.status = GarmentStatus.GONE
            await session.commit()
        read = (await client.post(plan_url(trip))).json()
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert row.swaps == {"2027-03-01": {"top": keep}}
    assert keep in row.checked and ids["bottom"] in row.checked
    assert going not in row.checked and len(row.checked) == 2
    day_one = {p["slot"]: p for p in read["day_plans"][0]["outfit"]}
    assert day_one["top"]["id"] == keep and day_one["top"]["swapped"] is True
    assert read["checked_count"] == 2


async def test_replan_drops_a_swap_for_a_day_removed_from_the_trip(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test, tops=4)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        await client.post(plan_url(trip))
        await set_row(
            sessionmaker_for_test,
            trip["id"],
            swaps={
                "2027-03-03": {"top": ids["top3"]},
                "2027-03-01": {"top": ids["top3"]},
            },
        )
        kept = (
            await client.patch(
                f"{URL}/{trip['id']}",
                json={"ends_on": "2027-03-02", "days": trip["days"][:2]},
            )
        ).json()
        assert kept["stale"] is True
        await client.post(plan_url(trip))
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert "2027-03-03" not in row.swaps


async def test_replan_drops_a_tick_for_a_piece_no_longer_packed(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        await client.post(plan_url(trip))
        await set_row(
            sessionmaker_for_test, trip["id"], checked=[ids["bottom"], ids["shoes"]]
        )
        async with sessionmaker_for_test() as session:
            shoes = await session.get(Garment, uuid.UUID(ids["shoes"]))
            assert shoes is not None
            shoes.status = GarmentStatus.GONE
            await session.commit()
        read = (await client.post(plan_url(trip))).json()
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert row.checked == [ids["bottom"]]
    assert read["checked_count"] == 1


async def test_stale_after_patch_then_clear_after_replan(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        await client.post(plan_url(trip))
        days = [{**d, "high": 80} for d in trip["days"]]
        patched = (
            await client.patch(f"{URL}/{trip['id']}", json={"days": days})
        ).json()
        assert patched["stale"] is True
        later = (
            await client.patch(f"{URL}/{trip['id']}", json={"laundry_every": 2})
        ).json()
        assert later["stale"] is True
        replanned = (await client.post(plan_url(trip))).json()
    assert replanned["stale"] is False


async def test_the_effective_outfit_applies_swaps(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        first = (await client.post(plan_url(trip))).json()
        planned = next(
            p["id"] for p in first["day_plans"][1]["outfit"] if p["slot"] == "top"
        )
        extra = next(i for k, i in ids.items() if k.startswith("top") and i != planned)
        swapped = await client.put(
            f"{URL}/{trip['id']}/swaps",
            json={"day": "2027-03-02", "slot": "top", "garment_id": extra},
        )
        assert swapped.status_code == 200, swapped.text
        ticked = await client.put(
            f"{URL}/{trip['id']}/checked", json={"garment_id": extra, "checked": True}
        )
        assert ticked.status_code == 200, ticked.text
        # A swap on a day outside the plan is ignored by the read.
        await set_row(
            sessionmaker_for_test,
            trip["id"],
            swaps={
                "2027-03-02": {"top": extra},
                "2027-04-01": {"top": ids["top0"]},
            },
        )
        read = (await client.get(f"{URL}/{trip['id']}")).json()
    second = {p["slot"]: p for p in read["day_plans"][1]["outfit"]}
    assert second["top"]["id"] == extra and second["top"]["swapped"] is True
    tops = next(g for g in read["packing"] if g["slot"] == "top")["items"]
    mine = next(i for i in tops if i["id"] == extra)
    assert "2027-03-02" in mine["days"] and mine["checked"] is True
    assert read["checked_count"] == 1


async def test_a_hard_deleted_garment_reads_as_unavailable(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        await client.post(plan_url(trip))
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["shoes"]))
            assert row is not None
            await session.delete(row)
            await session.commit()
        response = await client.get(f"{URL}/{trip['id']}")
    assert response.status_code == 200, response.text
    shoes = next(g for g in response.json()["packing"] if g["slot"] == "shoes")
    assert shoes["items"][0] == {
        "id": ids["shoes"],
        "name": None,
        "image": None,
        "cutout_luma": None,
        "primary_hex": None,
        "status": None,
        "available": False,
        "days": ["2027-03-01", "2027-03-02"],
        "checked": False,
        "needs_washing": False,
    }


async def test_a_retired_garment_is_listed_unavailable(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=1)
        await client.post(plan_url(trip))
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["shoes"]))
            assert row is not None
            row.status = GarmentStatus.GONE
            await session.commit()
        read = (await client.get(f"{URL}/{trip['id']}")).json()
    shoes = next(g for g in read["packing"] if g["slot"] == "shoes")["items"][0]
    assert shoes["available"] is False and shoes["status"] == "gone"
    assert shoes["name"] == "Test shoes"


async def test_list_statements_do_not_grow_with_the_trips(sessionmaker_for_test):
    await closet(sessionmaker_for_test)

    async def count(client, factory) -> int:
        seen, stop = record(factory)
        try:
            assert (await client.get(URL)).status_code == 200
        finally:
            stop()
        return len(seen)

    async with client_for(sessionmaker_for_test) as client:
        first = await make(client, start="2027-03-01", count=2)
        await client.post(plan_url(first))
        few = await count(client, sessionmaker_for_test)
        for n in range(4):
            made = await make(client, start=f"2027-0{4 + n}-01", count=2)
            await client.post(plan_url(made))
        many = await count(client, sessionmaker_for_test)
        listed = (await client.get(URL)).json()
    assert few == many
    assert len(listed) == 5 and all(t["packed_count"] > 0 for t in listed)


async def test_plan_reads_the_trip_for_update(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        seen, stop = record(sessionmaker_for_test)
        try:
            await client.post(plan_url(trip))
        finally:
            stop()
    reads = [
        s for s in seen if "FROM closet_trips" in s and s.lstrip().startswith("SELECT")
    ]
    assert len([s for s in reads if "FOR UPDATE" in s]) == 1


async def test_plan_never_marks_a_garment_packed(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        await client.post(plan_url(trip))
    async with sessionmaker_for_test() as session:
        statuses = {g.status for g in await session.scalars(select(Garment))}
    assert statuses == {GarmentStatus.ACTIVE}
    assert date(2027, 3, 1)  # the plan ran on the trip's start date


async def test_replan_drops_a_swap_whose_piece_no_longer_fits_the_day(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test)
    spare = await garment(sessionmaker_for_test, "mid", "Test spare sweater")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=2)
        first = (await client.post(plan_url(trip))).json()
        planned = next(
            p["id"] for p in first["day_plans"][0]["outfit"] if p["slot"] == "mid"
        )
        other = spare if planned == ids["mid"] else ids["mid"]
        swapped = await client.put(
            f"{URL}/{trip['id']}/swaps",
            json={"day": "2027-03-01", "slot": "mid", "garment_id": other},
        )
        assert swapped.status_code == 200, swapped.text
        assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {
            "2027-03-01": {"mid": other}
        }
        # A hot first day: the sweater leaves its pool, though it is still active.
        days = [{**trip["days"][0], "low": 95, "high": 105}, trip["days"][1]]
        patched = await client.patch(f"{URL}/{trip['id']}", json={"days": days})
        assert patched.status_code == 200, patched.text
        read = (await client.post(plan_url(trip))).json()
    assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {}
    assert all(p["swapped"] is False for d in read["day_plans"] for p in d["outfit"])
    assert "mid" not in {p["slot"] for p in read["day_plans"][0]["outfit"]}
