"""The week engine (#557): per-day overrides of the weekly pattern."""

from datetime import timedelta

import pytest

import closet
from closet_today_routes import create_closet_today_router, effective
from models import ClosetDayOverride, Wear
from tests.test_closet_today import DAY, client_for, count, seed

pytestmark = pytest.mark.asyncio

PROFILE = {
    "weekly_occasions": ["office"] * 5 + ["weekend"] * 2,
    "weekly_bike": [True, False, False, False, False, False, False],
}


def iso(offset):
    return (DAY + timedelta(days=offset)).isoformat()


async def test_effective_falls_back_per_field():
    monday = DAY - timedelta(days=1)
    assert effective(PROFILE, None, monday) == ("office", True)
    assert effective(PROFILE, ClosetDayOverride(day=monday), monday) == ("office", True)
    only_occasion = ClosetDayOverride(day=monday, occasion="weekend")
    assert effective(PROFILE, only_occasion, monday) == ("weekend", True)
    only_bike = ClosetDayOverride(day=monday, bike=False)
    assert effective(PROFILE, only_bike, monday) == ("office", False)


async def test_put_upserts_and_today_default_follows(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        put = await client.put(
            f"/api/closet/days/{iso(0)}", json={"occasion": "weekend", "bike": True}
        )
        again = await client.put(f"/api/closet/days/{iso(0)}", json={"bike": False})
        today = (await client.get("/api/closet/today?stored_only=true")).json()
    assert put.status_code == 200
    assert put.json() == {
        "day": iso(0),
        "occasion": "weekend",
        "bike": True,
        "override": {"occasion": "weekend", "bike": True},
    }
    assert again.json()["override"] == {"occasion": None, "bike": False}
    assert again.json()["occasion"] == "office"  # NULL falls back
    assert today["defaults"] == {"occasion": "office", "bike": False}
    assert await count(sessionmaker_for_test, ClosetDayOverride) == 1


async def test_override_changes_the_default_chip(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
        today = (await client.get("/api/closet/today?stored_only=true")).json()
    assert today["defaults"]["occasion"] == "weekend"


async def test_both_null_and_delete_clear_the_row(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "office"})
        cleared = await client.put(f"/api/closet/days/{iso(1)}", json={})
        assert cleared.json()["override"] is None
        assert await count(sessionmaker_for_test, ClosetDayOverride) == 0
        await client.put(f"/api/closet/days/{iso(2)}", json={"bike": True})
        gone = await client.delete(f"/api/closet/days/{iso(2)}")
        again = await client.delete(f"/api/closet/days/{iso(2)}")
    assert gone.status_code == 204 and again.status_code == 204
    assert await count(sessionmaker_for_test, ClosetDayOverride) == 0


@pytest.mark.parametrize("offset", [-1, 15])
async def test_days_outside_the_window_are_422(sessionmaker_for_test, offset):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        put = await client.put(
            f"/api/closet/days/{iso(offset)}", json={"occasion": "office"}
        )
        delete = await client.delete(f"/api/closet/days/{iso(offset)}")
    assert put.status_code == 422 and delete.status_code == 422


async def test_window_edges_and_unknown_occasion(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        edge = await client.put(f"/api/closet/days/{iso(14)}", json={"bike": True})
        bad = await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "gala"})
    assert edge.status_code == 200 and bad.status_code == 422


async def test_list_days_gives_effective_pairs_and_overrides(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        rows = (await client.get(f"/api/closet/days?from={iso(0)}&to={iso(2)}")).json()
        too_long = await client.get(f"/api/closet/days?from={iso(0)}&to={iso(31)}")
        max_ok = await client.get(f"/api/closet/days?from={iso(0)}&to={iso(30)}")
        backwards = await client.get(f"/api/closet/days?from={iso(2)}&to={iso(0)}")
    assert [r["day"] for r in rows] == [iso(0), iso(1), iso(2)]
    assert rows[0]["override"] is None
    assert rows[1]["occasion"] == "weekend"
    assert rows[1]["override"] == {"occasion": "weekend", "bike": None}
    assert too_long.status_code == 422 and backwards.status_code == 422
    assert max_ok.status_code == 200 and len(max_ok.json()) == 31


async def test_days_routes_are_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (
            await client.get(f"/api/closet/days?from={iso(0)}&to={iso(1)}")
        ).status_code == 401
        assert (
            await client.put(f"/api/closet/days/{iso(0)}", json={})
        ).status_code == 401


def planner(factory, provider_factory=None):
    return create_closet_today_router(
        factory, provider_factory=provider_factory, today=lambda: DAY
    ).make_plan


def boom():
    raise AssertionError("a provider was built")


def tops_of(plan):
    return {g["id"] for g in plan["lead"]["garments"] if g["slot"] == "top"}


async def test_use_model_false_builds_no_provider(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test, boom)
    async with sessionmaker_for_test() as session:
        plan = await make_plan(session, DAY, "office", False, use_model=False)
    assert plan["ranked_by"] == "template"
    assert plan["model_note"] is None
    assert plan["lead"] is not None


async def test_projected_top_counts_as_worn_recently(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        base = await make_plan(session, DAY, "office", False, use_model=False)
    (top,) = tops_of(base)
    yesterday = closet.ProjectedDay(
        DAY - timedelta(days=1),
        frozenset({top}),
        frozenset({top}),
    )
    async with sessionmaker_for_test() as session:
        plan = await make_plan(
            session, DAY, "office", False, projected=[yesterday], use_model=False
        )
        assert top not in tops_of(plan)
    assert await count(sessionmaker_for_test, Wear) == 0
    assert set(ids.values()) >= tops_of(plan)


async def test_only_days_before_the_plans_day_count(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        base = await make_plan(session, DAY, "office", False, use_model=False)
    (top,) = tops_of(base)
    later = [
        closet.ProjectedDay(DAY, frozenset({top}), frozenset({top})),
        closet.ProjectedDay(
            DAY + timedelta(days=1), frozenset({top}), frozenset({top})
        ),
    ]
    async with sessionmaker_for_test() as session:
        plan = await make_plan(
            session, DAY, "office", False, projected=later, use_model=False
        )
    assert tops_of(plan) == {top}


async def test_with_projection_moves_last_worn_and_counts_the_window():
    piece = closet.Piece(id="a", name="a", category="top", wears_30=1)
    other = closet.Piece(id="b", name="b", category="top")
    day = DAY
    projected = [
        closet.ProjectedDay(day - timedelta(days=2), frozenset({"a"}), frozenset()),
        closet.ProjectedDay(day - timedelta(days=1), frozenset({"a"}), frozenset()),
    ]
    a, b = closet.with_projection([piece, other], projected, day, 30)
    assert a.last_worn == day - timedelta(days=1)
    assert a.wears_30 == 3
    assert b == other


async def test_recent_keys_include_projected_outfits_in_the_window():
    request = closet.Request(day=DAY, occasion="office", repeat_outfit_weeks=2)
    inside = closet.ProjectedDay(
        DAY - timedelta(days=1), frozenset(), frozenset({"x", "y"})
    )
    outside = closet.ProjectedDay(DAY, frozenset(), frozenset({"z"}))
    keys = closet.recent_keys([], request, [inside, outside])
    assert keys == {frozenset({"x", "y"})}
