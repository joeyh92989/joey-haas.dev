"""Trip warnings (#1291): rain and snow per day, warm shoes and outer layers
first, the too-cold list on a day and the needs-washing mark on the packing
list."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest

from closet.domain import Piece
from closet.trip import TripDay, day_pool, plan_trip, too_cold
from closet.wardrobe.base import LAUNDRY_STATUSES
from models import ClosetProfile, Garment, GarmentStatus, Wear
from tests.test_closet_trips import URL, body, client_for, days_for, make, record
from tests.test_closet_trips_pack_light import patch, swap, worn
from tests.test_closet_trips_plan import garment, plan_url, row_of

DAY = "2027-03-01"
START = date(2027, 3, 1)


def piece(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"Test {category} {id}")
    kw.setdefault("warmth", 3)
    kw.setdefault("formality", 3)
    return Piece(id=id, category=category, **kw)


def base() -> list[Piece]:
    return [piece("t", "top"), piece("b", "bottom")]


def day(n: int = 0, low: int = 65, high: int = 75, **kw) -> TripDay:
    return TripDay(START + timedelta(days=n), "weekend", low, high, **kw)


def shoes_worn(plan) -> list[str]:
    return [dict(d.outfit.pieces)["shoes"].id for d in plan.days]


# --- the solver ------------------------------------------------------------------


def test_a_trip_day_is_dry_by_default():
    plan = plan_trip([*base(), piece("s", "shoes")], [day()])
    assert plan.days[0].read.wet is False and plan.days[0].read.snow is False


def test_the_typed_read_carries_wet_and_snow():
    plan = plan_trip(base(), [day(wet=True, snow=True)])
    assert plan.days[0].read.wet is True and plan.days[0].read.snow is True


@pytest.mark.parametrize("pack_light", [False, True])
def test_a_snow_day_wears_a_boot_over_a_multi_day_sneaker(pack_light):
    pieces = [
        *base(),
        piece("sneaker", "shoes", name="Test sneaker"),
        piece("boot", "shoes", name="Test hiker", subtype="boots", warmth=4),
    ]
    days = [day(0), day(1), day(2, snow=True), day(3)]
    plan = plan_trip(pieces, days, pack_light=pack_light)
    assert shoes_worn(plan)[2] == "boot"
    assert "boot" in [i.piece.id for i in plan.capsule]


def test_a_snow_day_with_no_boot_keeps_its_shoes():
    plan = plan_trip([*base(), piece("s", "shoes")], [day(snow=True)])
    assert shoes_worn(plan) == ["s"] and plan.gaps == ()


@pytest.mark.parametrize("pack_light", [False, True])
def test_warm_enough_shoes_and_outer_go_first(pack_light):
    # -10/5 asks warmth 5: shoes may be one step short, an outer none.
    pieces = [
        *base(),
        piece("m", "mid"),
        piece("thin", "shoes", name="Test sneaker", warmth=3),
        piece("thick", "shoes", name="Test winter shoe", warmth=4),
        piece("shell", "outer", warmth=4),
        piece("parka", "outer", warmth=5),
    ]
    # The sneaker and the shell have the better summed score over the trip.
    days = [
        day(0, -10, 5),
        *(day(n) for n in range(1, 5)),
        *(day(n, 45, 55) for n in (5, 6)),
    ]
    plan = plan_trip(pieces, days, pack_light=pack_light)
    outfit = plan.days[0].outfit
    assert outfit is not None
    first = {slot: p.id for slot, p in outfit.pieces}
    assert first["shoes"] == "thick" and first["outer"] == "parka"
    # The full pool, which a swap chooses from, is not narrowed.
    assert {s.piece.id for s in day_pool(pieces, days[0], "shoes")} == {
        "thin",
        "thick",
    }
    assert len(day_pool(pieces, days[0], "outer")) == 2


def test_boot_narrowing_comes_before_warmth():
    pieces = [
        *base(),
        piece("warm", "shoes", name="Test winter shoe", warmth=5),
        piece("boot", "shoes", name="Test rain boot", warmth=2),
    ]
    plan = plan_trip(pieces, [day(low=-10, high=5, snow=True)])
    assert shoes_worn(plan) == ["boot"]


def test_among_boots_the_warm_one_goes_first():
    pieces = [
        *base(),
        piece("a", "shoes", name="Test ankle boot", warmth=2),
        piece("b", "shoes", name="Test winter boot", warmth=5),
    ]
    # Over the six mild days the ankle boot has the better summed score.
    days = [day(0, -10, 5, snow=True), *(day(n) for n in range(1, 7))]
    plan = plan_trip(pieces, days)
    assert shoes_worn(plan)[0] == "b"


def pool_ids(pieces: list[Piece], trip_day: TripDay, slot: str) -> set[str]:
    return {s.piece.id for s in day_pool(pieces, trip_day, slot)}


@pytest.mark.parametrize(
    ("boot", "step"),
    [
        ({"formality": 4}, "formality"),
        ({"formality": None}, "untagged"),
        ({"warmth": None, "formality": None}, "untagged"),
    ],
)
def test_a_snow_day_reaches_past_the_strict_rules_for_a_boot(boot, step):
    # A weekend asks formality 1 to 3, so the sneaker keeps the strict pool full.
    pieces = [
        *base(),
        piece("sneaker", "shoes", name="Test sneaker"),
        piece("boot", "shoes", name="Test boot", **boot),
    ]
    days = [day(0, snow=True), day(1)]
    plan = plan_trip(pieces, days)
    assert shoes_worn(plan) == ["boot", "sneaker"]
    assert step in plan.days[0].relaxed["shoes"]
    assert "shoes" not in plan.days[1].relaxed
    assert pool_ids(pieces, days[0], "shoes") == {"sneaker", "boot"}
    assert pool_ids(pieces, days[1], "shoes") == {"sneaker"}


@pytest.mark.parametrize("slot", ["shoes", "outer"])
@pytest.mark.parametrize("snow", [False, True])
def test_a_cold_day_reaches_past_the_strict_rules_for_a_warm_piece(slot, snow):
    pieces = [
        *base(),
        piece("m", "mid"),
        piece("thin", slot, name="Test light", warmth=2),
        piece("warm", slot, name="Test heavy", warmth=5, formality=4),
    ]
    cold = day(low=-10, high=5, snow=snow)
    plan = plan_trip(pieces, [cold])
    outfit = plan.days[0].outfit
    assert outfit is not None
    assert {s: p.id for s, p in outfit.pieces}[slot] == "warm"
    assert plan.days[0].relaxed[slot] == ("formality",)
    assert pool_ids(pieces, cold, slot) == {"thin", "warm"}


def test_a_warm_boot_outside_the_band_beats_a_cold_one_inside_it():
    pieces = [
        *base(),
        piece("thin", "shoes", name="Test rain boot", warmth=2),
        piece("warm", "shoes", name="Test snow boot", warmth=5, formality=4),
        piece("shoe", "shoes", name="Test winter shoe", warmth=5),
    ]
    plan = plan_trip(pieces, [day(low=-10, high=5, snow=True)])
    assert shoes_worn(plan) == ["warm"]


def test_a_piece_no_relaxation_admits_stays_out():
    # Formality 5 is two steps outside a weekend's band.
    pieces = [
        *base(),
        piece("sneaker", "shoes", name="Test sneaker"),
        piece("boot", "shoes", name="Test boot", warmth=5, formality=5),
    ]
    cold = day(low=-10, high=5, snow=True)
    assert shoes_worn(plan_trip(pieces, [cold])) == ["sneaker"]
    assert pool_ids(pieces, cold, "shoes") == {"sneaker"}


@pytest.mark.parametrize(
    ("low", "warmth", "expected"),
    [
        (-10, {"shoes": 3, "outer": 4}, ("shoes", "outer")),
        (-10, {"shoes": 4, "outer": 5}, ()),
        (-10, {"shoes": None, "outer": None}, ()),
        (-10, {}, ()),
        (65, {"shoes": 3, "outer": 1}, ()),  # a warm day has no outer slot
        (65, {"shoes": 2}, ()),
    ],
)
def test_too_cold(low, warmth, expected):
    got = too_cold(day(low=low, high=low + 10), warmth)
    assert sorted(got) == sorted(expected)


# --- the routes ------------------------------------------------------------------


def flags(days: list[dict]) -> list[tuple[bool, bool]]:
    return [(d["wet"], d["snow"]) for d in days]


def wet_days(start: str = DAY, count: int = 3) -> list[dict]:
    days = days_for(start, count)
    days[0] = {**days[0], "wet": True}
    days[1] = {**days[1], "snow": True, "wet": False}
    return days


FLAGS = [(True, False), (False, True), (False, False)]


async def dressed(factory, **shoe) -> dict[str, str]:
    return {
        "top": await garment(factory, "top", "Test top"),
        "bottom": await garment(factory, "bottom", "Test bottom"),
        "shoes": await garment(factory, "shoes", "Test sneaker", **shoe),
    }


def item(read: dict, gid: str) -> dict:
    return next(i for g in read["packing"] for i in g["items"] if i["id"] == gid)


@pytest.mark.asyncio
@pytest.mark.parametrize("key", ["wet", "snow"])
@pytest.mark.parametrize("value", [None, 0, 1, "true", [], {}])
async def test_a_wet_or_snow_that_is_not_a_boolean_is_a_422(
    sessionmaker_for_test, key, value
):
    bad = days_for(DAY, 3, **{key: value})
    async with client_for(sessionmaker_for_test) as client:
        created = await client.post(URL, json=body(days=bad))
        trip = await make(client)
        patched = await client.patch(f"{URL}/{trip['id']}", json={"days": bad})
    word = {"wet": "Rain", "snow": "Snow"}[key]
    for response in (created, patched):
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == f"{word} for {DAY} is true or false"


@pytest.mark.asyncio
async def test_wet_and_snow_round_trip_beside_pack_light(sessionmaker_for_test):
    await dressed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, days=wet_days(), pack_light=True)
        assert flags(trip["days"]) == FLAGS and trip["pack_light"] is True
        stored = (await row_of(sessionmaker_for_test, trip["id"])).days
        assert [d.get("wet") for d in stored] == [True, None, None]
        assert [d.get("snow") for d in stored] == [None, True, None]

        renamed = await patch(client, trip, name="Test renamed")
        assert flags(renamed["days"]) == FLAGS and renamed["pack_light"] is True

        planned = (await client.post(plan_url(trip))).json()
        assert flags(planned["day_plans"]) == FLAGS and planned["stale"] is False
        plan = (await row_of(sessionmaker_for_test, trip["id"])).plan
        assert plan is not None
        assert [d.get("wet") for d in plan["days"]] == [True, None, None]
        assert [d.get("snow") for d in plan["days"]] == [None, True, None]
        assert (await client.get(f"{URL}/{trip['id']}")).json() == planned

        repatched = await patch(client, trip, days=wet_days())
        assert repatched["pack_light"] is True and repatched["stale"] is False
        dry = await patch(client, trip, days=days_for(DAY, 3))
    assert flags(dry["days"]) == [(False, False)] * 3
    assert dry["stale"] is True and dry["pack_light"] is True
    assert flags(dry["day_plans"]) == FLAGS  # the plan's days until a re-plan


@pytest.mark.asyncio
async def test_a_trip_stored_without_wet_or_snow(sessionmaker_for_test):
    ids = await dressed(sessionmaker_for_test)
    spare = await garment(sessionmaker_for_test, "shoes", "Test spare sneaker")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        await client.post(plan_url(trip))
        row = await row_of(sessionmaker_for_test, trip["id"])
        assert row.plan is not None and row.days == days_for(DAY, 3)
        assert all("wet" not in d and "snow" not in d for d in row.plan["days"])
        read = (await client.get(f"{URL}/{trip['id']}")).json()
        assert read["stale"] is False
        assert flags(read["days"]) == flags(read["day_plans"]) == [(False, False)] * 3
        other = spare if worn(read, "shoes")[0] == ids["shoes"] else ids["shoes"]
        swapped = await swap(client, trip, DAY, "shoes", other)
        assert worn(swapped, "shoes")[0] == other and swapped["stale"] is False
        again = (await client.post(plan_url(trip))).json()
    assert again["stale"] is False and worn(again, "shoes")[0] == other


@pytest.mark.asyncio
async def test_a_snow_day_pool_and_swap_read_the_plan_entry(sessionmaker_for_test):
    await dressed(sessionmaker_for_test)
    boot = await garment(sessionmaker_for_test, "shoes", "Test zz boot")
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, days=days_for(DAY, 3, snow=True))
        planned = (await client.post(plan_url(trip))).json()
        assert worn(planned, "shoes") == [boot] * 3
        pool = await client.get(f"{URL}/{trip['id']}/pool?day={DAY}&slot=shoes")
    # The boot's snow bonus ranks it first.
    assert pool.json()[0]["id"] == boot and len(pool.json()) == 2


@pytest.mark.asyncio
async def test_a_cold_day_with_only_sneakers_warns_until_a_warm_pair_is_swapped_in(
    sessionmaker_for_test,
):
    await dressed(sessionmaker_for_test, warmth=2)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=1, days=days_for(DAY, 1, low=-10, high=5))
        read = (await client.post(plan_url(trip))).json()
        assert read["day_plans"][0]["cold"] == ["shoes"]
        warm = await garment(
            sessionmaker_for_test, "shoes", "Test winter shoe", warmth=5
        )
        swapped = await swap(client, trip, DAY, "shoes", warm)
        assert swapped["day_plans"][0]["cold"] == []
        back = await swap(client, trip, DAY, "shoes", None)
    assert back["day_plans"][0]["cold"] == ["shoes"]


@pytest.mark.asyncio
async def test_a_warm_pair_outside_the_band_is_packed_and_can_be_swapped(
    sessionmaker_for_test,
):
    ids = await dressed(sessionmaker_for_test, warmth=2)
    warm = await garment(
        sessionmaker_for_test, "shoes", "Test winter shoe", warmth=5, formality=4
    )
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=1, days=days_for(DAY, 1, low=-10, high=5))
        read = (await client.post(plan_url(trip))).json()
        assert worn(read, "shoes") == [warm] and read["day_plans"][0]["cold"] == []
        pool = await client.get(f"{URL}/{trip['id']}/pool?day={DAY}&slot=shoes")
        assert {p["id"] for p in pool.json()} == {ids["shoes"], warm}
        cold = await swap(client, trip, DAY, "shoes", ids["shoes"])
        assert cold["day_plans"][0]["cold"] == ["shoes"]
        back = await swap(client, trip, DAY, "shoes", warm)
        assert back["day_plans"][0]["cold"] == []
        again = (await client.post(plan_url(trip))).json()
    assert worn(again, "shoes") == [warm]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "marked"),
    [(s, s in LAUNDRY_STATUSES) for s in GarmentStatus],
)
async def test_a_hamper_stamp_counts_only_on_a_piece_that_is_laundered(
    sessionmaker_for_test, status, marked
):
    ids = await dressed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        await client.post(plan_url(trip))
        async with sessionmaker_for_test() as session:
            top = await session.get(Garment, uuid.UUID(ids["top"]))
            assert top is not None
            top.in_hamper_since = date(2027, 2, 1)
            top.status = status
            await session.commit()
        read = (await client.get(f"{URL}/{trip['id']}")).json()
    assert item(read, ids["top"])["needs_washing"] is marked


@pytest.mark.asyncio
async def test_the_needs_washing_mark(sessionmaker_for_test):
    ids = await dressed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        clean = (await client.post(plan_url(trip))).json()
        assert all(item(clean, gid)["needs_washing"] is False for gid in ids.values())

        async with sessionmaker_for_test() as session:
            top = await session.get(Garment, uuid.UUID(ids["top"]))
            assert top is not None
            top.in_hamper_since = date(2027, 2, 1)
            session.add(ClosetProfile(id=1, sizes={}, wears_before_wash={"bottom": 1}))
            session.add(
                Wear(garment_id=uuid.UUID(ids["bottom"]), worn_on=date(2027, 2, 1))
            )
            await session.commit()
        seen, stop = record(sessionmaker_for_test)
        read = (await client.get(f"{URL}/{trip['id']}")).json()
        stop()
        assert item(read, ids["top"])["needs_washing"] is True
        assert item(read, ids["bottom"])["needs_washing"] is True
        assert item(read, ids["shoes"])["needs_washing"] is False
        assert sum("FROM wears" in s for s in seen) == 1

        # A re-plan still packs them.
        again = (await client.post(plan_url(trip))).json()
        assert item(again, ids["top"])["needs_washing"] is True

        async with sessionmaker_for_test() as session:
            for slot in ("top", "bottom"):
                row = await session.get(Garment, uuid.UUID(ids[slot]))
                assert row is not None
                row.in_hamper_since = None
                row.last_washed_on = date(2027, 2, 2)
            await session.commit()
        washed = (await client.get(f"{URL}/{trip['id']}")).json()
        assert all(item(washed, gid)["needs_washing"] is False for gid in ids.values())

        async with sessionmaker_for_test() as session:
            gone = await session.get(Garment, uuid.UUID(ids["shoes"]))
            await session.delete(gone)
            await session.commit()
        missing = (await client.get(f"{URL}/{trip['id']}")).json()
    assert item(missing, ids["shoes"])["needs_washing"] is False
