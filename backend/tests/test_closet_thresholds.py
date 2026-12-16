"""Wears-before-wash thresholds (#832): dirty is derived at read time."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from closet import insights_routes
from closet.today.base import LAUNDRY_UNPINNED_NOTE
from closet.today.reading import load_pieces
from closet.wardrobe import garment_out, laundry, listing
from models import (
    ClosetProfile,
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanState,
    Wear,
)
from tests.test_closet_routes import _garment, client_for
from tests.test_closet_today import client_for as today_client
from tests.test_closet_week import day_top, pin, plan_week, seed_week
from tests.test_closet_week_edit import (
    edit_client,
    lead_top,
    planned_week,
    row_on,
    swap,
)
from tests.test_closet_week_read import by_day, iso, read_client

pytestmark = pytest.mark.asyncio

DAY = date(2026, 12, 11)


@pytest.fixture(autouse=True)
def frozen_day(monkeypatch):
    for module in (garment_out, laundry, listing, insights_routes):
        monkeypatch.setattr(module, "owner_today", lambda: DAY)


async def thresholds(factory, **by_category):
    async with factory() as session:
        row = await session.get(ClosetProfile, 1)
        if row is None:
            row = ClosetProfile(id=1)
            session.add(row)
        row.wears_before_wash = by_category
        await session.commit()


async def wear(factory, garment_id, *days_ago):
    """Wears dated `days_ago` days before the test day (old enough that the
    planner's own wear window ignores them)."""
    async with factory() as session:
        for n in days_ago:
            session.add(
                Wear(garment_id=uuid.UUID(str(garment_id)), worn_on=DAY - timedelta(n))
            )
        await session.commit()


async def piece(factory, **fields):
    fields.setdefault("status", GarmentStatus.ACTIVE)
    fields.setdefault("category", GarmentCategory.TOP)
    return await _garment(factory, **fields)


async def read_one(factory, garment_id) -> dict:
    async with client_for(factory) as client:
        return (await client.get(f"/api/closet/garments/{garment_id}")).json()


async def fresh(factory, garment_id) -> Garment:
    async with factory() as session:
        row = await session.get(Garment, uuid.UUID(str(garment_id)))
        await session.refresh(row)
        return row


# --- the threshold boundary ------------------------------------------------


@pytest.mark.parametrize(
    ("wears", "dirty"), [(0, False), (2, False), (3, True), (5, True)]
)
async def test_dirty_at_the_threshold_and_clean_one_wear_below(
    sessionmaker_for_test, wears, dirty
):
    await thresholds(sessionmaker_for_test, top=3)
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, *range(40, 40 + wears))
    body = await read_one(sessionmaker_for_test, row.id)
    assert body["in_hamper"] is dirty
    assert body["in_hamper_since"] is None  # derived, never stored
    assert (await fresh(sessionmaker_for_test, row.id)).in_hamper_since is None


async def test_a_null_last_washed_on_counts_every_wear(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=2)
    row = await piece(sessionmaker_for_test, last_washed_on=None)
    await wear(sessionmaker_for_test, row.id, 400, 300)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is True


async def test_only_wears_after_the_wash_count(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=2)
    row = await piece(sessionmaker_for_test, last_washed_on=DAY - timedelta(10))
    await wear(sessionmaker_for_test, row.id, 30, 20, 12)  # before the wash
    await wear(sessionmaker_for_test, row.id, 5)  # one since
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False
    await wear(sessionmaker_for_test, row.id, 2)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is True


async def test_a_wear_on_the_laundry_day_counts_as_washed(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=2)
    washed = DAY - timedelta(3)
    row = await piece(sessionmaker_for_test, last_washed_on=washed)
    await wear(sessionmaker_for_test, row.id, 3)  # the laundry day itself
    await wear(sessionmaker_for_test, row.id, 2)  # strictly after: one wear
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False


async def test_a_category_with_no_threshold_never_goes_in(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=1)
    shoes = await piece(sessionmaker_for_test, category=GarmentCategory.SHOES)
    await wear(sessionmaker_for_test, shoes.id, *range(40, 80))
    assert (await read_one(sessionmaker_for_test, shoes.id))["in_hamper"] is False


async def test_no_profile_row_means_no_thresholds(sessionmaker_for_test):
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, *range(40, 80))
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False


async def test_a_changed_threshold_applies_with_no_backfill(sessionmaker_for_test):
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, 40, 41, 42)
    await thresholds(sessionmaker_for_test, top=4)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False
    await thresholds(sessionmaker_for_test, top=3)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is True
    await thresholds(sessionmaker_for_test)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False


@pytest.mark.parametrize("status", [GarmentStatus.LISTED, GarmentStatus.GONE])
async def test_a_piece_outside_the_closet_never_derives(sessionmaker_for_test, status):
    await thresholds(sessionmaker_for_test, top=1)
    row = await piece(sessionmaker_for_test, status=status)
    await wear(sessionmaker_for_test, row.id, 40)
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False


async def test_an_explicit_hamper_piece_reads_in_hamper_without_wears(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        row = await piece(sessionmaker_for_test)
        body = (await client.post(f"/api/closet/garments/{row.id}/hamper")).json()
    assert body["in_hamper"] is True
    assert body["in_hamper_since"] is not None


async def test_the_list_counts_and_flags_derived_pieces(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=2)
    dirty = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, dirty.id, 40, 41)
    clean = await piece(sessionmaker_for_test)
    explicit = await piece(sessionmaker_for_test, category=GarmentCategory.BOTTOM)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(f"/api/closet/garments/{explicit.id}/hamper")
        listed = (await client.get("/api/closet/garments")).json()
    assert listed["counts"]["in_hamper"] == 2
    flags = {g["id"]: g["in_hamper"] for g in listed["garments"]}
    assert flags == {str(dirty.id): True, str(clean.id): False, str(explicit.id): True}


# --- the planner and the plans ----------------------------------------------


async def test_load_pieces_marks_a_derived_piece_for_the_laundry_rule(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=2)
    dirty = await piece(sessionmaker_for_test, name="a")
    clean = await piece(sessionmaker_for_test, name="b")
    await wear(sessionmaker_for_test, dirty.id, 40, 41)
    async with sessionmaker_for_test() as session:
        pieces, _, _ = await load_pieces(session, DAY)
    assert {p.id: p.in_hamper for p in pieces} == {
        str(dirty.id): True,
        str(clean.id): False,
    }


async def dirty_a_planned_top(factory, offset=1):
    """Plan a week, then make the plan's top derive dirty. Returns its id."""
    ids = await planned_week(factory)
    top = lead_top((await row_on(factory, offset)).body)["id"]
    await thresholds(factory, top=2)
    await wear(factory, top, 60, 61)
    return ids, top


async def test_a_projected_row_naming_a_derived_piece_reads_stale_laundry(
    sessionmaker_for_test,
):
    _, _top = await dirty_a_planned_top(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:
        day = by_day((await client.get("/api/closet/week")).json())[iso(1)]
    assert day["stale"] == "laundry"


async def test_today_replans_a_row_naming_a_derived_piece(sessionmaker_for_test):
    _, top = await dirty_a_planned_top(sessionmaker_for_test, offset=0)
    async with edit_client(sessionmaker_for_test) as client:
        today = (await client.get("/api/closet/today")).json()
    ids = {g["id"] for g in today["plan"]["lead"]["garments"]}
    assert top not in ids


async def test_swap_refuses_a_derived_piece_in_the_wash(sessionmaker_for_test):
    ids = await planned_week(sessionmaker_for_test)
    original = lead_top((await row_on(sessionmaker_for_test, 1)).body)["id"]
    unused = next(i for n, i in ids.items() if n.startswith("top") and i != original)
    await thresholds(sessionmaker_for_test, top=2)
    await wear(sessionmaker_for_test, unused, 60, 61)
    async with edit_client(sessionmaker_for_test) as client:
        answer = await swap(client, 1, "top", unused)
    assert answer.status_code == 422
    assert answer.json()["detail"] == "That piece is in the wash"


# --- laundry day, undo, and taking a piece out -------------------------------


async def test_did_laundry_washes_a_derived_piece_and_undo_restores_it(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=2)
    old = DAY - timedelta(20)
    dirty = await piece(sessionmaker_for_test, last_washed_on=old)
    await wear(sessionmaker_for_test, dirty.id, 5, 4)
    clean = await piece(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        assert done["ids"] == [str(dirty.id)]
        row = await fresh(sessionmaker_for_test, dirty.id)
        assert (row.in_hamper_since, row.last_washed_on) == (None, DAY)
        assert (await read_one(sessionmaker_for_test, dirty.id))["in_hamper"] is False
        undone = (
            await client.post(
                "/api/closet/laundry/undo",
                json={"ids": done["ids"], "token": done["token"]},
            )
        ).json()
    assert undone == {"restored": [str(dirty.id)], "skipped": 0}
    row = await fresh(sessionmaker_for_test, dirty.id)
    assert (row.in_hamper_since, row.last_washed_on) == (None, old)
    assert (await read_one(sessionmaker_for_test, dirty.id))["in_hamper"] is True
    assert (await fresh(sessionmaker_for_test, clean.id)).last_washed_on is None


async def test_did_laundry_washes_derived_and_explicit_pieces_together(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=2)
    derived = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, derived.id, 5, 4)
    explicit = await piece(sessionmaker_for_test, category=GarmentCategory.BOTTOM)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(f"/api/closet/garments/{explicit.id}/hamper")
        done = (await client.post("/api/closet/laundry")).json()
        listed = (await client.get("/api/closet/garments")).json()
    assert sorted(done["ids"]) == sorted([str(derived.id), str(explicit.id)])
    assert listed["counts"]["in_hamper"] == 0


async def test_delete_on_a_derived_piece_makes_it_clean(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=2)
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, 5, 4)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.delete(f"/api/closet/garments/{row.id}/hamper")
    body = answer.json()
    assert (body["in_hamper"], body["last_washed_on"]) == (False, "2026-12-11")
    assert (await read_one(sessionmaker_for_test, row.id))["in_hamper"] is False


async def test_delete_on_an_explicit_piece_leaves_last_washed_alone(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=5)
    row = await piece(sessionmaker_for_test, last_washed_on=date(2026, 11, 1))
    async with client_for(sessionmaker_for_test) as client:
        await client.post(f"/api/closet/garments/{row.id}/hamper")
        answer = await client.delete(f"/api/closet/garments/{row.id}/hamper")
    body = answer.json()
    assert (body["in_hamper"], body["last_washed_on"]) == (False, "2026-11-01")


async def test_delete_on_a_derived_and_explicit_piece_clears_both(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=2)
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, 5, 4)
    async with client_for(sessionmaker_for_test) as client:
        put = (await client.post(f"/api/closet/garments/{row.id}/hamper")).json()
        gone = (await client.delete(f"/api/closet/garments/{row.id}/hamper")).json()
    assert put["in_hamper"] is True
    assert (gone["in_hamper"], gone["in_hamper_since"]) == (False, None)


async def test_laundry_with_nothing_dirty_stores_no_undo(sessionmaker_for_test):
    await thresholds(sessionmaker_for_test, top=3)
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, 5, 4)
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
    assert done["token"] is None
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(ClosetSetting)) is None


# --- the profile field ---------------------------------------------------------


async def test_the_profile_round_trips_thresholds(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        before = (await client.get("/api/closet/profile")).json()
        saved = await client.patch(
            "/api/closet/profile",
            json={"wears_before_wash": {"top": 3, "bottom": 12, "shoes": None}},
        )
        after = (await client.get("/api/closet/profile")).json()
        cleared = (
            await client.patch("/api/closet/profile", json={"wears_before_wash": {}})
        ).json()
        untouched = (
            await client.patch("/api/closet/profile", json={"plan_day": 1})
        ).json()
    assert before["wears_before_wash"] == {}
    assert saved.status_code == 200
    assert after["wears_before_wash"] == {"top": 3, "bottom": 12}
    assert cleared["wears_before_wash"] == {}
    assert untouched["wears_before_wash"] == {}


async def test_an_omitted_threshold_field_is_left_alone(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await client.patch(
            "/api/closet/profile", json={"wears_before_wash": {"top": 3}}
        )
        again = (await client.patch("/api/closet/profile", json={"plan_day": 2})).json()
    assert again["wears_before_wash"] == {"top": 3}


@pytest.mark.parametrize(
    "value",
    [
        {"hat": 3},
        {"top": 0},
        {"top": 31},
        {"top": -1},
        {"top": 2.5},
        {"top": "3"},
        {"top": True},
        {"top": [2]},
    ],
)
async def test_a_bad_threshold_is_422_and_stores_nothing(sessionmaker_for_test, value):
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.patch(
            "/api/closet/profile", json={"wears_before_wash": value}
        )
        after = (await client.get("/api/closet/profile")).json()
    assert answer.status_code == 422
    assert after["wears_before_wash"] == {}


@pytest.mark.parametrize("value", [1, 30])
async def test_the_threshold_range_includes_both_ends(sessionmaker_for_test, value):
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.patch(
            "/api/closet/profile", json={"wears_before_wash": {"outer": value}}
        )
    assert answer.json()["wears_before_wash"] == {"outer": value}


# --- rollout, races and the week ------------------------------------------------


async def test_a_pinned_today_row_with_a_derived_lead_is_unpinned_with_its_note(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with today_client(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        top = day_top(first[0])
        await thresholds(sessionmaker_for_test, top=2)
        await wear(sessionmaker_for_test, top, 60, 61)
        today = (await client.get("/api/closet/today")).json()
    assert today["plan"]["notes"] == [LAUNDRY_UNPINNED_NOTE]
    assert day_top({"plan": today["plan"]}) != top


async def test_a_worn_row_naming_a_derived_piece_is_never_stale(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with today_client(sessionmaker_for_test, no_model=True) as client:
        assert (await plan_week(client, 0, 1)).status_code == 200
    async with sessionmaker_for_test() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        row.state = OutfitPlanState.WORN
        top = next(g["id"] for g in row.body["lead"]["garments"] if g["slot"] == "top")
        await session.commit()
    await thresholds(sessionmaker_for_test, top=2)
    await wear(sessionmaker_for_test, top, 60, 61)
    async with read_client(sessionmaker_for_test) as client:
        day = by_day((await client.get("/api/closet/week")).json())[iso(0)]
    assert (day["state"], day["stale"]) == ("worn", None)


async def test_a_wear_between_a_wash_and_its_undo_counts_after_the_undo(
    sessionmaker_for_test,
):
    await thresholds(sessionmaker_for_test, top=3)
    old = DAY - timedelta(20)
    row = await piece(sessionmaker_for_test, last_washed_on=old)
    await wear(sessionmaker_for_test, row.id, 5, 4, 3)
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        await wear(sessionmaker_for_test, row.id, 0)  # worn on the wash day
        washed = await read_one(sessionmaker_for_test, row.id)
        await client.post(
            "/api/closet/laundry/undo",
            json={"ids": done["ids"], "token": done["token"]},
        )
    back = await read_one(sessionmaker_for_test, row.id)
    assert (washed["in_hamper"], washed["wears_since_wash"]) == (False, 0)
    assert (back["in_hamper"], back["wears_since_wash"]) == (True, 4)


async def test_a_piece_cleared_after_the_candidate_read_is_not_washed(
    sessionmaker_for_test, monkeypatch
):
    await thresholds(sessionmaker_for_test, top=2)
    row = await piece(sessionmaker_for_test)
    await wear(sessionmaker_for_test, row.id, 5, 4)
    real = laundry.derived_dirty
    calls = []

    async def raced(session, rows):
        found = await real(session, rows)
        calls.append(found)
        if len(calls) == 1:
            # Another request washes it between the read and the row lock.
            async with sessionmaker_for_test() as other:
                (garment,) = (await other.scalars(select(Garment))).all()
                garment.last_washed_on = DAY
                await other.commit()
        return found

    monkeypatch.setattr(laundry, "derived_dirty", raced)
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
    assert calls[0] == {row.id}
    assert calls[1] == set()
    assert (done["ids"], done["token"]) == ([], None)
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(ClosetSetting)) is None


async def test_wore_this_over_the_threshold_stales_tomorrow_not_today(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    await thresholds(sessionmaker_for_test, outer=1, mid=1)
    async with today_client(sessionmaker_for_test, no_model=True) as client:
        days = (await plan_week(client, 0, 2)).json()["days"]
        lead = days[0]["plan"]["lead"]["garments"]
        worn = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "source": "planned",
                "garments": [{"slot": g["slot"], "id": g["id"]} for g in lead],
            },
        )
        assert worn.status_code == 201
    async with read_client(sessionmaker_for_test) as client:
        week = by_day((await client.get("/api/closet/week")).json())
    assert (week[iso(0)]["state"], week[iso(0)]["stale"]) == ("worn", None)
    assert week[iso(1)]["stale"] == "laundry"
