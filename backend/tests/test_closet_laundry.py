"""Laundry (#830): the hamper routes, laundry day and its undo."""

import uuid
from datetime import UTC, date, datetime

import pytest
from sqlalchemy import select

from closet import insights_routes
from closet.wardrobe import garment_out, laundry, listing
from models import ClosetSetting, Garment, GarmentStatus
from tests.test_closet_routes import _garment, client_for

pytestmark = pytest.mark.asyncio

DAY = date(2026, 12, 11)
LATER = date(2026, 12, 18)
EARLIER = datetime(2026, 12, 1, 8, 30, tzinfo=UTC)


@pytest.fixture(autouse=True)
def frozen_day(monkeypatch):
    days = {"today": DAY}
    for module in (garment_out, laundry, listing, insights_routes):
        monkeypatch.setattr(module, "owner_today", lambda: days["today"])
    return days


async def _fresh(factory, garment_id) -> Garment:
    async with factory() as session:
        row = await session.get(Garment, uuid.UUID(str(garment_id)))
        await session.refresh(row)
        return row


async def test_hamper_sets_the_time_and_answers_the_garment(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test, status=GarmentStatus.ACTIVE)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(f"/api/closet/garments/{row.id}/hamper")
    assert answer.status_code == 200
    body = answer.json()
    assert body["id"] == str(row.id)
    assert body["in_hamper_since"] is not None
    assert body["last_washed_on"] is None
    assert (await _fresh(sessionmaker_for_test, row.id)).in_hamper_since is not None


async def test_hamper_twice_keeps_the_first_time(sessionmaker_for_test):
    row = await _garment(
        sessionmaker_for_test, status=GarmentStatus.PACKED, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(f"/api/closet/garments/{row.id}/hamper")
    assert answer.status_code == 200
    assert (await _fresh(sessionmaker_for_test, row.id)).in_hamper_since == EARLIER


async def test_clearing_the_hamper_is_idempotent_and_keeps_last_washed(
    sessionmaker_for_test,
):
    row = await _garment(
        sessionmaker_for_test,
        status=GarmentStatus.ACTIVE,
        in_hamper_since=EARLIER,
        last_washed_on=date(2026, 11, 1),
    )
    async with client_for(sessionmaker_for_test) as client:
        first = await client.delete(f"/api/closet/garments/{row.id}/hamper")
        second = await client.delete(f"/api/closet/garments/{row.id}/hamper")
    assert first.status_code == second.status_code == 200
    assert second.json()["in_hamper_since"] is None
    assert second.json()["last_washed_on"] == "2026-11-01"
    fresh = await _fresh(sessionmaker_for_test, row.id)
    assert fresh.in_hamper_since is None
    assert fresh.last_washed_on == date(2026, 11, 1)


async def test_hamper_404_for_an_unknown_garment(sessionmaker_for_test):
    some = uuid.uuid4()
    async with client_for(sessionmaker_for_test) as client:
        put = await client.post(f"/api/closet/garments/{some}/hamper")
        gone = await client.delete(f"/api/closet/garments/{some}/hamper")
    assert (put.status_code, gone.status_code) == (404, 404)


@pytest.mark.parametrize("status", [GarmentStatus.LISTED, GarmentStatus.GONE])
async def test_hamper_409_for_a_listed_or_gone_piece(sessionmaker_for_test, status):
    row = await _garment(sessionmaker_for_test, status=status)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(f"/api/closet/garments/{row.id}/hamper")
    assert answer.status_code == 409
    assert (await _fresh(sessionmaker_for_test, row.id)).in_hamper_since is None


async def test_patch_cannot_set_the_laundry_fields(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test, status=GarmentStatus.ACTIVE)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.patch(
            f"/api/closet/garments/{row.id}",
            json={
                "in_hamper_since": EARLIER.isoformat(),
                "last_washed_on": "2026-12-01",
            },
        )
    assert answer.status_code == 200
    fresh = await _fresh(sessionmaker_for_test, row.id)
    assert fresh.in_hamper_since is None
    assert fresh.last_washed_on is None


async def test_laundry_clears_the_hamper_and_stamps_the_day(sessionmaker_for_test):
    a = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    b = await _garment(
        sessionmaker_for_test, status=GarmentStatus.PACKED, in_hamper_since=EARLIER
    )
    clean = await _garment(sessionmaker_for_test, status=GarmentStatus.ACTIVE)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post("/api/closet/laundry")
    assert answer.status_code == 200
    body = answer.json()
    assert sorted(body["ids"]) == sorted([str(a.id), str(b.id)])
    assert body["washed_on"] == "2026-12-11"
    for row in (a, b):
        fresh = await _fresh(sessionmaker_for_test, row.id)
        assert fresh.in_hamper_since is None
        assert fresh.last_washed_on == DAY
    assert (await _fresh(sessionmaker_for_test, clean.id)).last_washed_on is None


async def test_laundry_with_an_empty_hamper_keeps_the_earlier_undo(
    sessionmaker_for_test, frozen_day
):
    row = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        first = (await client.post("/api/closet/laundry")).json()
        frozen_day["today"] = LATER
        empty = await client.post("/api/closet/laundry")
        undo = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": first["ids"], "token": first["token"]},
        )
    assert empty.json() == {
        "ids": [],
        "washed_on": "2026-12-18",
        "token": None,
    }
    assert undo.status_code == 200
    assert undo.json() == {"restored": [str(row.id)], "skipped": 0}


async def test_undo_restores_both_columns_exactly(sessionmaker_for_test):
    washed = await _garment(
        sessionmaker_for_test,
        status=GarmentStatus.ACTIVE,
        in_hamper_since=EARLIER,
        last_washed_on=date(2026, 11, 1),
    )
    never = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        undo = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": done["ids"], "token": done["token"]},
        )
    assert undo.status_code == 200
    assert sorted(undo.json()["restored"]) == sorted([str(washed.id), str(never.id)])
    assert undo.json()["skipped"] == 0
    one = await _fresh(sessionmaker_for_test, washed.id)
    assert (one.in_hamper_since, one.last_washed_on) == (EARLIER, date(2026, 11, 1))
    two = await _fresh(sessionmaker_for_test, never.id)
    assert (two.in_hamper_since, two.last_washed_on) == (EARLIER, None)


async def test_undo_after_a_partial_set_skips_what_changed(
    sessionmaker_for_test, frozen_day
):
    back = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    again = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    still = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        # One goes back in the hamper; another is washed again by hand.
        await client.post(f"/api/closet/garments/{back.id}/hamper")
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, again.id)
            row.last_washed_on = LATER
            await session.commit()
        undo = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": done["ids"], "token": done["token"]},
        )
    assert undo.json() == {"restored": [str(still.id)], "skipped": 2}
    assert (await _fresh(sessionmaker_for_test, still.id)).in_hamper_since == EARLIER
    assert (await _fresh(sessionmaker_for_test, again.id)).last_washed_on == LATER
    assert (await _fresh(sessionmaker_for_test, back.id)).last_washed_on == DAY


async def test_undo_only_touches_the_ids_it_is_given(sessionmaker_for_test):
    a = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    b = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    stranger = uuid.uuid4()
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        undo = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": [str(a.id), str(stranger)], "token": done["token"]},
        )
    assert undo.json() == {"restored": [str(a.id)], "skipped": 0}
    assert (await _fresh(sessionmaker_for_test, a.id)).in_hamper_since == EARLIER
    assert (await _fresh(sessionmaker_for_test, b.id)).in_hamper_since is None


async def test_a_second_undo_is_409(sessionmaker_for_test):
    row = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        done = (await client.post("/api/closet/laundry")).json()
        first = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": done["ids"], "token": done["token"]},
        )
        second = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": done["ids"], "token": done["token"]},
        )
    assert first.status_code == 200
    assert second.status_code == 409
    assert (await _fresh(sessionmaker_for_test, row.id)).in_hamper_since == EARLIER


async def test_undo_with_no_laundry_is_409(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            "/api/closet/laundry/undo", json={"ids": [], "token": "x"}
        )
    assert answer.status_code == 409


async def test_a_second_laundry_replaces_the_undo_record(
    sessionmaker_for_test, frozen_day
):
    a = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        first = (await client.post("/api/closet/laundry")).json()
        await client.post(f"/api/closet/garments/{a.id}/hamper")
        frozen_day["today"] = LATER
        second = (await client.post("/api/closet/laundry")).json()
        undo = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": second["ids"], "token": second["token"]},
        )
    assert first["ids"] == second["ids"] == [str(a.id)]
    assert undo.json() == {"restored": [str(a.id)], "skipped": 0}
    # Restored to the state the second run found: in the hamper, washed DAY.
    fresh = await _fresh(sessionmaker_for_test, a.id)
    assert fresh.in_hamper_since is not None
    assert fresh.last_washed_on == DAY
    async with sessionmaker_for_test() as session:
        left = await session.scalar(
            select(ClosetSetting).where(ClosetSetting.key == "laundry.undo")
        )
    assert left is None


async def test_the_list_counts_the_hamper(sessionmaker_for_test):
    await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    await _garment(
        sessionmaker_for_test, status=GarmentStatus.PACKED, in_hamper_since=EARLIER
    )
    await _garment(
        sessionmaker_for_test, status=GarmentStatus.LISTED, in_hamper_since=EARLIER
    )
    await _garment(sessionmaker_for_test, status=GarmentStatus.ACTIVE)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/garments")).json()
    assert body["counts"]["in_hamper"] == 2
    assert sum(1 for g in body["garments"] if g["in_hamper_since"]) == 3


async def test_laundry_routes_are_401_signed_out(sessionmaker_for_test):
    some = uuid.uuid4()
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        answers = [
            await client.post(f"/api/closet/garments/{some}/hamper"),
            await client.delete(f"/api/closet/garments/{some}/hamper"),
            await client.post("/api/closet/laundry"),
            await client.post(
                "/api/closet/laundry/undo", json={"ids": [], "token": "x"}
            ),
        ]
    assert [a.status_code for a in answers] == [401] * 4


async def test_a_stale_token_after_a_second_run_is_409_and_changes_nothing(
    sessionmaker_for_test, frozen_day
):
    a = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        first = (await client.post("/api/closet/laundry")).json()
        await client.post(f"/api/closet/garments/{a.id}/hamper")
        frozen_day["today"] = LATER
        second = (await client.post("/api/closet/laundry")).json()
        stale = await client.post(
            "/api/closet/laundry/undo",
            json={"ids": first["ids"], "token": first["token"]},
        )
    assert first["token"] != second["token"]
    assert stale.status_code == 409
    fresh = await _fresh(sessionmaker_for_test, a.id)
    assert fresh.in_hamper_since is None
    assert fresh.last_washed_on == LATER


async def test_laundry_leaves_a_listed_piece_flagged_in_the_hamper(
    sessionmaker_for_test,
):
    listed = await _garment(
        sessionmaker_for_test, status=GarmentStatus.LISTED, in_hamper_since=EARLIER
    )
    active = await _garment(
        sessionmaker_for_test, status=GarmentStatus.ACTIVE, in_hamper_since=EARLIER
    )
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.post("/api/closet/laundry")).json()
    assert body["ids"] == [str(active.id)]
    fresh = await _fresh(sessionmaker_for_test, listed.id)
    assert fresh.in_hamper_since == EARLIER
    assert fresh.last_washed_on is None
