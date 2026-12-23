"""Saved trips, swap and check (#846, task 5): the swap pool rule, every 422,
ticks that outlive a swap, concurrent ticks and the row lock."""

from __future__ import annotations

import asyncio
import uuid

import pytest

from models import Garment, GarmentStatus
from tests.test_closet_trips import URL, client_for, make, record
from tests.test_closet_trips_plan import closet, garment, plan_url, row_of

pytestmark = pytest.mark.asyncio

DAY = "2027-03-01"


def swaps_url(trip: dict) -> str:
    return f"{URL}/{trip['id']}/swaps"


def checked_url(trip: dict) -> str:
    return f"{URL}/{trip['id']}/checked"


async def planned(client, count=1, **kwargs) -> tuple[dict, dict]:
    trip = await make(client, count=count, **kwargs)
    read = (await client.post(plan_url(trip))).json()
    return trip, read


def worn(read: dict, day: int, slot: str) -> str:
    return next(p["id"] for p in read["day_plans"][day]["outfit"] if p["slot"] == slot)


async def spare_top(factory, ids, read, day=0) -> str:
    current = worn(read, day, "top")
    return next(i for k, i in ids.items() if k.startswith("top") and i != current)


def listed(read: dict, slot: str) -> list[str]:
    group = next((g for g in read["packing"] if g["slot"] == slot), None)
    return [i["id"] for i in group["items"]] if group else []


async def test_a_swap_shows_in_the_outfit_and_the_packing_list(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        old = worn(first, 0, "top")
        new = await spare_top(sessionmaker_for_test, ids, first)
        response = await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
        )
        assert response.status_code == 200, response.text
        read = response.json()
        assert (await client.get(f"{URL}/{trip['id']}")).json() == read
    top = next(p for p in read["day_plans"][0]["outfit"] if p["slot"] == "top")
    assert top["id"] == new and top["swapped"] is True
    assert new in listed(read, "top") and old not in listed(read, "top")
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert row.swaps == {DAY: {"top": new}}


async def test_a_swapped_out_piece_stays_listed_while_another_day_wears_it(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test)
    spare = await garment(sessionmaker_for_test, "bottom", "Test spare bottom")
    async with client_for(sessionmaker_for_test) as client:
        # Fewest pieces, so one bottom is worn both days.
        trip, first = await planned(client, count=2, pack_light=True)
        assert worn(first, 0, "bottom") == worn(first, 1, "bottom") == ids["bottom"]
        read = (
            await client.put(
                swaps_url(trip),
                json={"day": DAY, "slot": "bottom", "garment_id": spare},
            )
        ).json()
    assert sorted(listed(read, "bottom")) == sorted([spare, ids["bottom"]])
    by_id = {i["id"]: i["days"] for g in read["packing"] for i in g["items"]}
    assert by_id[spare] == [DAY] and by_id[ids["bottom"]] == ["2027-03-02"]


async def test_swap_null_clears_and_is_idempotent(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        new = await spare_top(sessionmaker_for_test, ids, first)
        await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
        )
        clear = {"day": DAY, "slot": "top", "garment_id": None}
        cleared = await client.put(swaps_url(trip), json=clear)
        again = await client.put(swaps_url(trip), json=clear)
    assert cleared.status_code == 200 and again.status_code == 200
    assert cleared.json() == again.json() == first
    assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {}


async def test_clearing_one_slot_keeps_the_days_other_swaps(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    spare_mid = await garment(sessionmaker_for_test, "mid", "Test other sweater")
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        # Not the plan's own sweater, or the swap would store nothing.
        mid = spare_mid if worn(first, 0, "mid") == ids["mid"] else ids["mid"]
        new = await spare_top(sessionmaker_for_test, ids, first)
        for slot, gid in (("top", new), ("mid", mid)):
            r = await client.put(
                swaps_url(trip), json={"day": DAY, "slot": slot, "garment_id": gid}
            )
            assert r.status_code == 200, r.text
        await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": None}
        )
    assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {
        DAY: {"mid": mid}
    }


async def test_swap_refusals(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    retired = await garment(
        sessionmaker_for_test, "top", "Test retired", status=GarmentStatus.GONE
    )
    shoes = ids["shoes"]
    async with client_for(sessionmaker_for_test) as client:
        unplanned = await make(client, start="2027-05-01")
        r = await client.put(
            swaps_url(unplanned),
            json={"day": "2027-05-01", "slot": "top", "garment_id": ids["top0"]},
        )
        assert r.status_code == 422 and r.json()["detail"] == "Plan the trip first"
        trip, first = await planned(client)
        top = await spare_top(sessionmaker_for_test, ids, first)

        async def put(**body):
            return await client.put(swaps_url(trip), json=body)

        good = {"day": DAY, "slot": "top", "garment_id": top}
        for bad in (
            {**good, "day": "2027-03-09"},
            {**good, "day": None},
            {**good, "slot": "hat"},
            {**good, "slot": None},
            {**good, "garment_id": "not-a-uuid"},
            {**good, "garment_id": 7},
            {**good, "garment_id": str(uuid.uuid4())},
            {**good, "garment_id": retired},
            {**good, "garment_id": shoes},  # wrong category for the slot
        ):
            r = await put(**bad)
            assert r.status_code == 422, (bad, r.text)
            assert isinstance(r.json()["detail"], str)
        assert (await put(**good)).status_code == 200
    assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {
        DAY: {"top": top}
    }


async def test_swap_refuses_a_slot_the_day_lacks(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=1)
        await client.post(plan_url(trip))
        # A piece in a slot outside `closet.domain.day_slots` for this mild day.
        outer = await garment(sessionmaker_for_test, "outer", "Test coat", warmth=5)
        r = await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "outer", "garment_id": outer}
        )
    assert r.status_code == 422, r.text
    assert ids  # closet seeded


async def test_swap_and_check_404_for_an_unknown_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        some = str(uuid.uuid4())
        r1 = await client.put(
            f"{URL}/{some}/swaps", json={"day": DAY, "slot": "top", "garment_id": None}
        )
        r2 = await client.put(
            f"{URL}/{some}/checked", json={"garment_id": some, "checked": True}
        )
    assert r1.status_code == 404 and r2.status_code == 404


async def test_check_and_uncheck_are_idempotent(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        body = {"garment_id": ids["bottom"], "checked": True}
        first = await client.put(checked_url(trip), json=body)
        second = await client.put(checked_url(trip), json=body)
        assert first.status_code == 200 and second.status_code == 200
        assert first.json() == second.json()
        assert (await row_of(sessionmaker_for_test, trip["id"])).checked == [
            ids["bottom"]
        ]
        assert first.json()["checked_count"] == 1
        item = next(
            i for g in first.json()["packing"] for i in g["items"] if i["checked"]
        )
        assert item["id"] == ids["bottom"]
        off = {"garment_id": ids["bottom"], "checked": False}
        a = await client.put(checked_url(trip), json=off)
        b = await client.put(checked_url(trip), json=off)
    assert a.json() == b.json() and a.json()["checked_count"] == 0
    assert (await row_of(sessionmaker_for_test, trip["id"])).checked == []


async def test_check_refusals(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=1)
    unpacked = await garment(sessionmaker_for_test, "accessory", "Test belt")
    async with client_for(sessionmaker_for_test) as client:
        unplanned = await make(client, start="2027-05-01")
        r = await client.put(
            checked_url(unplanned), json={"garment_id": ids["bottom"], "checked": True}
        )
        assert r.status_code == 422 and r.json()["detail"] == "Plan the trip first"
        trip, _ = await planned(client)
        for body in (
            {"garment_id": unpacked, "checked": True},
            {"garment_id": str(uuid.uuid4()), "checked": True},
            {"garment_id": "nope", "checked": True},
            {"garment_id": None, "checked": True},
            {"garment_id": ids["bottom"], "checked": "yes"},
            {"garment_id": ids["bottom"]},
        ):
            r = await client.put(checked_url(trip), json=body)
            assert r.status_code == 422, (body, r.text)
            assert isinstance(r.json()["detail"], str)
    assert (await row_of(sessionmaker_for_test, trip["id"])).checked == []


async def test_a_tick_on_a_swapped_out_piece_is_hidden_then_returns(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        old = worn(first, 0, "top")
        new = await spare_top(sessionmaker_for_test, ids, first)
        await client.put(checked_url(trip), json={"garment_id": old, "checked": True})
        swapped = (
            await client.put(
                swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
            )
        ).json()
        assert swapped["checked_count"] == 0
        assert old not in listed(swapped, "top")
        assert (await row_of(sessionmaker_for_test, trip["id"])).checked == [old]
        back = (
            await client.put(
                swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": None}
            )
        ).json()
    assert back["checked_count"] == 1
    item = next(i for g in back["packing"] for i in g["items"] if i["id"] == old)
    assert item["checked"] is True


async def test_a_swap_to_the_plans_own_piece_stores_nothing(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        own = worn(first, 0, "top")
        new = await spare_top(sessionmaker_for_test, ids, first)
        await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
        )
        response = await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": own}
        )
        assert response.status_code == 200, response.text
        read = response.json()
    top = next(p for p in read["day_plans"][0]["outfit"] if p["slot"] == "top")
    assert top["id"] == own and top["swapped"] is False
    assert (await row_of(sessionmaker_for_test, trip["id"])).swaps == {}


async def test_unticking_a_swapped_out_piece_is_allowed_but_ticking_is_not(
    sessionmaker_for_test,
):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        old = worn(first, 0, "top")
        new = await spare_top(sessionmaker_for_test, ids, first)
        await client.put(checked_url(trip), json={"garment_id": old, "checked": True})
        await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
        )
        assert old not in listed(
            (await client.get(f"{URL}/{trip['id']}")).json(), "top"
        )
        tick = await client.put(
            checked_url(trip), json={"garment_id": old, "checked": True}
        )
        assert tick.status_code == 422
        untick = await client.put(
            checked_url(trip), json={"garment_id": old, "checked": False}
        )
        assert untick.status_code == 200, untick.text
        assert (await row_of(sessionmaker_for_test, trip["id"])).checked == []
        # Unticking a piece never ticked and off the list is still refused.
        never = await client.put(
            checked_url(trip), json={"garment_id": str(uuid.uuid4()), "checked": False}
        )
        assert never.status_code == 422


async def test_two_checks_at_once_both_land(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        a, b = await asyncio.gather(
            client.put(
                checked_url(trip), json={"garment_id": ids["bottom"], "checked": True}
            ),
            client.put(
                checked_url(trip), json={"garment_id": ids["shoes"], "checked": True}
            ),
        )
        final = (await client.get(f"{URL}/{trip['id']}")).json()
    assert a.status_code == 200 and b.status_code == 200
    assert set((await row_of(sessionmaker_for_test, trip["id"])).checked) == {
        ids["bottom"],
        ids["shoes"],
    }
    assert final["checked_count"] == 2


async def test_swap_and_check_read_the_trip_for_update(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        new = await spare_top(sessionmaker_for_test, ids, first)
        seen, stop = record(sessionmaker_for_test)
        try:
            await client.put(
                swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
            )
            await client.put(
                checked_url(trip), json={"garment_id": new, "checked": True}
            )
        finally:
            stop()
    reads = [
        s for s in seen if "FROM closet_trips" in s and s.lstrip().startswith("SELECT")
    ]
    assert len([s for s in reads if "FOR UPDATE" in s]) == 2


async def test_swap_does_not_touch_garments(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, first = await planned(client)
        new = await spare_top(sessionmaker_for_test, ids, first)
        await client.put(
            swaps_url(trip), json={"day": DAY, "slot": "top", "garment_id": new}
        )
    async with sessionmaker_for_test() as session:
        row = await session.get(Garment, uuid.UUID(new))
        assert row is not None and row.status == GarmentStatus.ACTIVE
