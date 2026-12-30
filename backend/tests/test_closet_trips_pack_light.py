"""Saved trips and outfit variety (#1290): the Pack light flag on the trip and
its plan, plans saved before it, and the limits a plan misses."""

from __future__ import annotations

import pytest

from models import ClosetTrip
from tests.test_closet_trips import URL, body, client_for, days_for, make
from tests.test_closet_trips_plan import closet, garment, plan_url, row_of, set_row

pytestmark = pytest.mark.asyncio

DAY = "2027-03-01"
NOT_BOOLEAN = "Pack light is true or false"


def worn(read: dict, slot: str) -> list[str]:
    return [
        next(p["id"] for p in day["outfit"] if p["slot"] == slot)
        for day in read["day_plans"]
    ]


def missed(read: dict) -> list[str]:
    return [m["slot"] for m in read["missed"]]


async def patch(client, trip: dict, **fields) -> dict:
    response = await client.patch(f"{URL}/{trip['id']}", json=fields)
    assert response.status_code == 200, response.text
    return response.json()


async def swap(client, trip: dict, day: str, slot: str, gid: str | None) -> dict:
    response = await client.put(
        f"{URL}/{trip['id']}/swaps",
        json={"day": day, "slot": slot, "garment_id": gid},
    )
    assert response.status_code == 200, response.text
    return response.json()


def stored_flags(row: ClosetTrip) -> list[bool | None]:
    return [d.get("pack_light") for d in row.days]


@pytest.mark.parametrize(
    ("fields", "expected"),
    [({}, False), ({"pack_light": False}, False), ({"pack_light": True}, True)],
)
async def test_create_with_and_without_pack_light(
    sessionmaker_for_test, fields, expected
):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, **fields)
        listed = (await client.get(URL)).json()[0]
    assert made["pack_light"] is expected and listed["pack_light"] is expected
    assert made["missed"] == []
    # The stored Pack light flag is not a day field; the weather flags always read.
    assert made["days"] == days_for(DAY, 3, wet=False, snow=False)
    row = await row_of(sessionmaker_for_test, made["id"])
    assert stored_flags(row) == [True if expected else None] * 3
    if not expected:
        assert row.days == days_for(DAY, 3)


@pytest.mark.parametrize("value", [None, 0, 1, "true", [], {}])
async def test_a_pack_light_that_is_not_a_boolean_is_a_422(
    sessionmaker_for_test, value
):
    async with client_for(sessionmaker_for_test) as client:
        created = await client.post(URL, json=body(pack_light=value))
        trip = await make(client)
        patched = await client.patch(f"{URL}/{trip['id']}", json={"pack_light": value})
    for response in (created, patched):
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == NOT_BOOLEAN


async def test_a_patch_without_pack_light_keeps_it(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, pack_light=True)
        renamed = await patch(client, trip, name="Test renamed")
        redated = await patch(
            client,
            trip,
            starts_on="2027-04-01",
            ends_on="2027-04-02",
            days=days_for("2027-04-01", 2),
        )
    assert renamed["pack_light"] is True and redated["pack_light"] is True
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert stored_flags(row) == [True, True]


async def test_toggling_pack_light_is_stale_until_replanned(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    await garment(sessionmaker_for_test, "bottom", "Test spare bottom")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        varied = (await client.post(plan_url(trip))).json()
        plan = (await row_of(sessionmaker_for_test, trip["id"])).plan
        assert plan is not None and plan["pack_light"] is False
        assert len(set(worn(varied, "bottom"))) == 2

        on = await patch(client, trip, pack_light=True)
        assert on["pack_light"] is True and on["stale"] is True
        assert (await client.get(URL)).json()[0]["stale"] is True
        # Back to what the plan was made with.
        assert (await patch(client, trip, pack_light=False))["stale"] is False
        await patch(client, trip, pack_light=True)

        light = (await client.post(plan_url(trip))).json()
        assert light["stale"] is False and light["missed"] == []
        assert len(set(worn(light, "bottom"))) == 1
        plan = (await row_of(sessionmaker_for_test, trip["id"])).plan
        assert plan is not None and plan["pack_light"] is True
        assert (await patch(client, trip, pack_light=False))["stale"] is True


async def test_a_trip_saved_before_pack_light(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test)
    spare = await garment(sessionmaker_for_test, "bottom", "Test spare bottom")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3, pack_light=True)
        await client.post(plan_url(trip))
        row = await row_of(sessionmaker_for_test, trip["id"])
        assert row.plan is not None
        old_plan = {k: v for k, v in row.plan.items() if k != "pack_light"}
        await set_row(
            sessionmaker_for_test,
            trip["id"],
            days=days_for(DAY, 3),
            plan=old_plan,
        )

        read = (await client.get(f"{URL}/{trip['id']}")).json()
        assert read["pack_light"] is False and read["stale"] is False
        assert read["missed"] == []  # though one bottom is worn all three days
        assert len(set(worn(read, "bottom"))) == 1

        first_bottom = worn(read, "bottom")[0]
        other = spare if first_bottom == ids["bottom"] else ids["bottom"]
        swapped = await swap(client, trip, DAY, "bottom", other)
        assert worn(swapped, "bottom")[0] == other and swapped["missed"] == []
        tick = await client.put(
            f"{URL}/{trip['id']}/checked",
            json={"garment_id": ids["shoes"], "checked": True},
        )
        assert tick.status_code == 200, tick.text

        again = (await client.post(plan_url(trip))).json()
    assert again["stale"] is False
    assert len(set(worn(again, "bottom"))) == 2  # the variety behaviour
    row = await row_of(sessionmaker_for_test, trip["id"])
    assert row.plan is not None and row.plan["pack_light"] is False
    assert row.swaps == {DAY: {"bottom": other}}
    assert row.checked == [ids["shoes"]]


async def test_missed_names_the_slots_with_too_few_pieces(sessionmaker_for_test):
    await closet(sessionmaker_for_test, tops=3)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        read = (await client.post(plan_url(trip))).json()
        assert read["missed"] == [
            {"slot": "mid", "limit": 2},
            {"slot": "bottom", "limit": 2},
        ]
        await patch(client, trip, pack_light=True)
        light = (await client.post(plan_url(trip))).json()
    assert light["missed"] == []


async def test_missed_follows_swaps(sessionmaker_for_test):
    await closet(sessionmaker_for_test, tops=3)
    await garment(sessionmaker_for_test, "bottom", "Test spare bottom")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3)
        read = (await client.post(plan_url(trip))).json()
        bottoms = worn(read, "bottom")
        assert "bottom" not in missed(read)
        twice = max(set(bottoms), key=bottoms.count)
        day = next(
            d["day"]
            for d, gid in zip(read["day_plans"], bottoms, strict=True)
            if gid != twice
        )
        swapped = await swap(client, trip, day, "bottom", twice)
        assert "bottom" in missed(swapped)
        back = await swap(client, trip, day, "bottom", None)
    assert "bottom" not in missed(back)


@pytest.mark.parametrize(("laundry_every", "tops_missed"), [(None, True), (1, False)])
async def test_missed_counts_tops_between_washes(
    sessionmaker_for_test, laundry_every, tops_missed
):
    await closet(sessionmaker_for_test, tops=1)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=3, laundry_every=laundry_every)
        read = (await client.post(plan_url(trip))).json()
        assert ("top" in missed(read)) is tops_missed
        # The plan's own interval counts, not one edited since.
        edited = await patch(client, trip, laundry_every=1 if tops_missed else None)
    assert ("top" in missed(edited)) is tops_missed
