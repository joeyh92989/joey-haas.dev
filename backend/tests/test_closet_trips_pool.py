"""Saved trips, the swap pool (#847, task 0): `GET /trips/{id}/pool` offers
exactly the pieces `PUT /trips/{id}/swaps` accepts for that day and slot."""

from __future__ import annotations

import uuid

import pytest

from tests.test_closet_trips import URL, client_for, make
from tests.test_closet_trips_plan import closet, garment, plan_url
from tests.test_closet_trips_swaps import DAY, planned, swaps_url

pytestmark = pytest.mark.asyncio

PIECE_KEYS = {"id", "name", "image", "cutout_luma", "primary_hex", "available"}


def pool_url(trip: dict) -> str:
    return f"{URL}/{trip['id']}/pool"


async def test_the_pool_lists_pieces_with_exact_keys(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=3)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        response = await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
    assert response.status_code == 200, response.text
    pool = response.json()
    assert len(pool) >= 1
    assert all(set(p) == PIECE_KEYS for p in pool)
    assert all(p["available"] is True for p in pool)
    tops = {i for k, i in ids.items() if k.startswith("top")}
    assert {p["id"] for p in pool} <= tops


async def test_every_piece_in_the_pool_is_accepted_by_the_swap(sessionmaker_for_test):
    await closet(sessionmaker_for_test, tops=3)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        pool = (
            await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
        ).json()
        assert pool
        for piece in pool:
            r = await client.put(
                swaps_url(trip),
                json={"day": DAY, "slot": "top", "garment_id": piece["id"]},
            )
            assert r.status_code == 200, (piece, r.text)


async def test_the_pool_leaves_out_a_piece_the_swap_refuses(sessionmaker_for_test):
    ids = await closet(sessionmaker_for_test, tops=2)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        pool = (
            await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
        ).json()
    assert ids["shoes"] not in {p["id"] for p in pool}


async def test_the_pool_404s_for_an_unknown_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        r = await client.get(
            f"{URL}/{uuid.uuid4()}/pool", params={"day": DAY, "slot": "top"}
        )
    assert r.status_code == 404


async def test_the_pool_422s_for_an_unplanned_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client)
        r = await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
    assert r.status_code == 422 and r.json()["detail"] == "Plan the trip first"


async def test_the_pool_refuses_a_bad_day_or_slot(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        for params in (
            {"day": "2027-03-09", "slot": "top"},
            {"day": "not-a-date", "slot": "top"},
            {"day": DAY, "slot": "hat"},
        ):
            r = await client.get(pool_url(trip), params=params)
            assert r.status_code == 422, (params, r.text)
            assert isinstance(r.json()["detail"], str)
        for params in ({"slot": "top"}, {"day": DAY}, {}):
            r = await client.get(pool_url(trip), params=params)
            assert r.status_code == 422, (params, r.text)


async def test_the_pool_refuses_a_slot_the_day_lacks(sessionmaker_for_test):
    await closet(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        trip = await make(client, count=1)
        await client.post(plan_url(trip))
        await garment(sessionmaker_for_test, "outer", "Test coat", warmth=5)
        r = await client.get(pool_url(trip), params={"day": DAY, "slot": "outer"})
    assert r.status_code == 422, r.text
    assert isinstance(r.json()["detail"], str)


async def test_the_pool_is_401_signed_out(sessionmaker_for_test):
    some = "00000000-0000-0000-0000-000000000001"
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        r = await client.get(f"{URL}/{some}/pool", params={"day": DAY, "slot": "top"})
    assert r.status_code == 401


async def test_the_pool_leaves_out_retired_and_ineligible_tops(sessionmaker_for_test):
    """A listed top and a formality-5 top (outside the weekend band, even
    widened) are not offered, and the swap refuses each with a 422."""
    from models import GarmentStatus

    ids = await closet(sessionmaker_for_test, tops=3)
    listed = await garment(
        sessionmaker_for_test, "top", "Test listed top", status=GarmentStatus.LISTED
    )
    gone = await garment(
        sessionmaker_for_test, "top", "Test gone top", status=GarmentStatus.GONE
    )
    formal = await garment(sessionmaker_for_test, "top", "Test tux top", formality=5)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        response = await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
        assert response.status_code == 200, response.text
        offered = {p["id"] for p in response.json()}
        assert offered, "the active tops are offered"
        assert offered <= {i for k, i in ids.items() if k.startswith("top")}
        for refused in (listed, gone, formal):
            assert refused not in offered
            r = await client.put(
                swaps_url(trip),
                json={"day": DAY, "slot": "top", "garment_id": refused},
            )
            assert r.status_code == 422, (refused, r.text)
            assert isinstance(r.json()["detail"], str)


async def test_the_pool_order_is_the_day_pool_order(sessionmaker_for_test):
    from datetime import date

    from closet.today.reading import load_pieces
    from closet.trip import TripDay, day_pool

    await closet(sessionmaker_for_test, tops=4)
    async with client_for(sessionmaker_for_test) as client:
        trip, _ = await planned(client)
        response = await client.get(pool_url(trip), params={"day": DAY, "slot": "top"})
    assert response.status_code == 200, response.text
    day = trip["days"][0]
    async with sessionmaker_for_test() as session:
        pieces, _, _ = await load_pieces(session, date.fromisoformat(trip["starts_on"]))
    expected = [
        s.piece.id
        for s in day_pool(
            pieces,
            TripDay(date.fromisoformat(DAY), day["occasion"], day["low"], day["high"]),
            "top",
        )
    ]
    assert [p["id"] for p in response.json()] == expected
    assert len(expected) >= 2
