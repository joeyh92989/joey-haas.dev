"""Backfill and undo a past wear (#833): `POST /wore` with a `day`, and
`DELETE /wore/{day}`. Garment names are made up."""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet import today_routes as closet_today_routes
from closet.routes import load_profile, profile_out
from closet.today_routes import create_closet_today_router, effective, load_pieces
from models import (
    ClosetProfile,
    Garment,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
    Wear,
)
from tests.test_closet_follow_on_locks import pause_before_today
from tests.test_closet_snapshot import wear_it
from tests.test_closet_today import DAY, client_for
from tests.test_closet_week import boom, iso, seed_week, tops_of
from tests.test_closet_week_edit import edit_client, edit_row, follow_setup, row_on

pytestmark = pytest.mark.asyncio


def outfit(ids, top, day=None, *, bottom="chinos", shoes="sneakers"):
    """A Wore this body: `top` is a garment name or id string."""
    body = {
        "occasion": "office",
        "bike": False,
        "source": "planned",
        "garments": [
            {"slot": "top", "id": ids.get(top, top)},
            {"slot": "bottom", "id": ids[bottom]},
            {"slot": "shoes", "id": ids[shoes]},
        ],
    }
    if day is not None:
        body["day"] = day.isoformat()
    return body


async def rows(factory, model):
    async with factory() as session:
        return list((await session.scalars(select(model))).all())


async def wear_days(factory, garment_id):
    async with factory() as session:
        return list(
            await session.scalars(
                select(Wear.worn_on)
                .where(Wear.garment_id == uuid.UUID(garment_id))
                .order_by(Wear.worn_on)
            )
        )


async def add_row_for(factory, offset, **fields):
    """A stored plan row on `offset` under the key the day's wear would pick."""
    async with factory() as session:
        profile = profile_out(await load_profile(session))
        occasion, bike = effective(profile, None, DAY + timedelta(days=offset))
        source = await session.scalar(select(OutfitPlan).where(OutfitPlan.day == DAY))
        assert source is not None
        row = OutfitPlan(
            day=DAY + timedelta(days=offset),
            occasion=occasion,
            bike=bike,
            state=fields.pop("state", OutfitPlanState.PROJECTED),
            body=fields.pop("body", source.body),
            **fields,
        )
        session.add(row)
        await session.commit()
        return row.occasion, row.bike


def locked_client(factory, lock):
    """A signed-in client whose router uses `lock` as the planner's job lock."""
    router = create_closet_today_router(
        factory, provider_factory=boom, today=lambda: DAY, lock=lock
    )
    app = FastAPI()
    app.include_router(router)

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


AFTER_TODAY = "Wore this is for today or a past day"
TOO_OLD = "Only the last 14 days can be filled in"


# --- the horizon ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("offset", "status", "detail"),
    [
        (1, 422, AFTER_TODAY),
        (-15, 422, TOO_OLD),
        (-14, 201, None),
        (0, 201, None),
        (-1, 201, None),
    ],
)
async def test_the_horizon(sessionmaker_for_test, offset, status, detail):
    ids = await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY + timedelta(days=offset))
        )
    assert response.status_code == status
    if detail is not None:
        assert response.json()["detail"] == detail
        assert await rows(sessionmaker_for_test, Outfit) == []


@pytest.mark.parametrize(
    ("offset", "status", "detail"),
    [
        (1, 422, AFTER_TODAY),
        (-15, 422, TOO_OLD),
        (-14, 404, "Nothing was worn that day"),
    ],
)
async def test_delete_window(sessionmaker_for_test, offset, status, detail):
    """-14 is inside the window (404: nothing worn), -15 and +1 are outside."""
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.delete(f"/api/closet/wore/{iso(offset)}")
    assert response.status_code == status
    assert response.json()["detail"] == detail


async def test_the_horizon_is_checked_before_any_lock(sessionmaker_for_test):
    """A 422 never waits for, nor takes, a lock: a held `job_lock` still 422s
    (not the 409 a day inside the window gets)."""
    ids = await seed_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock, locked_client(sessionmaker_for_test, lock) as client:
        late = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY + timedelta(days=1))
        )
        old = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY - timedelta(days=15))
        )
        undo_late = await client.delete(f"/api/closet/wore/{iso(1)}")
        undo_old = await client.delete(f"/api/closet/wore/{iso(-15)}")
        inside = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY - timedelta(days=1))
        )
    assert (late.status_code, late.json()["detail"]) == (422, AFTER_TODAY)
    assert (old.status_code, old.json()["detail"]) == (422, TOO_OLD)
    assert (undo_late.status_code, undo_late.json()["detail"]) == (422, AFTER_TODAY)
    assert (undo_old.status_code, undo_old.json()["detail"]) == (422, TOO_OLD)
    assert inside.status_code == 409  # the lock really is held


# --- replace --------------------------------------------------------------------


async def test_two_backfills_for_a_day_leave_one_outfit(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    day = DAY - timedelta(days=3)
    async with edit_client(sessionmaker_for_test) as client:
        first = await client.post("/api/closet/wore", json=outfit(ids, "top 0", day))
        second = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 1", day, shoes="brown boots")
        )
    assert first.status_code == second.status_code == 201
    (kept,) = await rows(sessionmaker_for_test, Outfit)
    wears = await rows(sessionmaker_for_test, Wear)
    assert {w.outfit_id for w in wears} == {kept.id}
    assert {str(w.garment_id) for w in wears} == {
        ids["top 1"],
        ids["chinos"],
        ids["brown boots"],
    }
    assert second.json()["worn"]["id"] == str(kept.id)


# --- the repeat rules -----------------------------------------------------------


async def test_a_backfill_moves_a_projected_day_that_now_repeats_it(
    sessionmaker_for_test,
):
    ids, tops = await follow_setup(sessionmaker_for_test)
    wed = (await row_on(sessionmaker_for_test, 1)).body
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/closet/wore",
            json=outfit(ids, tops[1], DAY - timedelta(days=2)),
        )
    assert response.status_code == 201
    out = response.json()
    assert out["moved"][0] == iso(1)  # the change carries forward from there
    assert set(out) == {"worn", "moved"}
    assert tops[1] not in tops_of((await row_on(sessionmaker_for_test, 1)).body)
    assert (await row_on(sessionmaker_for_test, 1)).body != wed


async def test_a_pinned_day_that_repeats_it_stays(sessionmaker_for_test):
    ids, tops = await follow_setup(sessionmaker_for_test)
    await edit_row(sessionmaker_for_test, 1, state=OutfitPlanState.PINNED)
    wed = await row_on(sessionmaker_for_test, 1)
    async with edit_client(sessionmaker_for_test) as client:
        out = (
            await client.post(
                "/api/closet/wore",
                json=outfit(ids, tops[1], DAY - timedelta(days=2)),
            )
        ).json()
    after = await row_on(sessionmaker_for_test, 1)
    assert out["moved"] == []
    assert after.state == OutfitPlanState.PINNED
    assert after.body["lead"] == wed.body["lead"]
    assert after.body != wed.body  # only its note changed
    assert after.body.get("notes")
    assert "Repeats" in " ".join(
        n if isinstance(n, str) else str(n) for n in after.body["notes"]
    )


async def test_a_stale_laundry_day_is_left_alone(sessionmaker_for_test):
    """The backfilled wear makes the top dirty, so the day that repeats it is
    stale: `follow_on` leaves it, and the week job fixes it."""
    ids, tops = await follow_setup(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        profile = await session.get(ClosetProfile, 1)
        if profile is None:
            profile = ClosetProfile(id=1)
            session.add(profile)
        profile.wears_before_wash = {"top": 1}
        await session.commit()
    wed = (await row_on(sessionmaker_for_test, 1)).body
    async with edit_client(sessionmaker_for_test) as client:
        out = (
            await client.post(
                "/api/closet/wore",
                json=outfit(ids, tops[1], DAY - timedelta(days=2)),
            )
        ).json()
    assert out["moved"] == []
    assert (await row_on(sessionmaker_for_test, 1)).body == wed


# --- the plan row ---------------------------------------------------------------


async def test_a_stored_row_for_the_day_becomes_worn(sessionmaker_for_test):
    ids, _ = await follow_setup(sessionmaker_for_test)
    day = DAY - timedelta(days=2)
    occasion, bike = await add_row_for(sessionmaker_for_test, -2)
    async with edit_client(sessionmaker_for_test) as client:
        response = await client.post("/api/closet/wore", json=outfit(ids, "top 7", day))
    assert response.status_code == 201
    row = await row_on(sessionmaker_for_test, -2)
    assert (row.occasion, row.bike) == (occasion, bike)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [
        ids["top 7"],
        ids["chinos"],
        ids["sneakers"],
    ]


# --- undo -----------------------------------------------------------------------


async def test_undo_removes_the_outfit_and_resets_the_row(sessionmaker_for_test):
    ids, _ = await follow_setup(sessionmaker_for_test)
    day = DAY - timedelta(days=2)
    await add_row_for(sessionmaker_for_test, -2)
    async with edit_client(sessionmaker_for_test) as client:
        await client.post("/api/closet/wore", json=outfit(ids, "top 7", day))
        gone = await client.delete(f"/api/closet/wore/{day.isoformat()}")
        again = await client.delete(f"/api/closet/wore/{day.isoformat()}")
    assert gone.status_code == 204 and gone.content == b""
    assert await rows(sessionmaker_for_test, Outfit) == []
    assert await rows(sessionmaker_for_test, OutfitGarment) == []
    assert await rows(sessionmaker_for_test, Wear) == []
    row = await row_on(sessionmaker_for_test, -2)
    assert row.state == OutfitPlanState.PROJECTED
    assert "worn_garments" not in row.body
    assert again.status_code == 404
    assert again.json()["detail"] == "Nothing was worn that day"


async def test_undo_recomputes_wears_and_last_worn(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    older, newer = DAY - timedelta(days=6), DAY - timedelta(days=2)
    async with edit_client(sessionmaker_for_test) as client:
        for day in (older, newer):
            await client.post("/api/closet/wore", json=outfit(ids, "top 0", day))
        before = await wear_days(sessionmaker_for_test, ids["top 0"])
        await client.delete(f"/api/closet/wore/{newer.isoformat()}")
        after = await wear_days(sessionmaker_for_test, ids["top 0"])
    assert before == [older, newer]
    assert after == [older]
    async with sessionmaker_for_test() as session:
        pieces, _, _ = await load_pieces(session, DAY)
    (top,) = (p for p in pieces if p.id == ids["top 0"])
    assert (top.last_worn, top.wears_30) == (older, 1)


async def test_undo_rebuilds_a_template_row_back_into_the_queue(
    sessionmaker_for_test,
):
    ids, _ = await follow_setup(sessionmaker_for_test)
    await edit_row(
        sessionmaker_for_test, 0, queue_state=OutfitPlanQueue.NONE, queue_attempts=2
    )
    async with edit_client(sessionmaker_for_test) as client:
        await client.post("/api/closet/wore", json=outfit(ids, "top 7"))
        done = await client.delete(f"/api/closet/wore/{iso(0)}")
    assert done.status_code == 204
    row = await row_on(sessionmaker_for_test, 0)
    assert row.state == OutfitPlanState.PROJECTED
    assert "worn_garments" not in row.body
    assert row.queue_state == OutfitPlanQueue.WAITING
    assert row.queue_attempts == 0


async def test_undo_of_a_past_day_does_not_requeue_its_row(sessionmaker_for_test):
    """A past day is never planned again, so its queue stays as it was."""
    ids, _ = await follow_setup(sessionmaker_for_test)
    day = DAY - timedelta(days=2)
    await add_row_for(sessionmaker_for_test, -2, queue_state=OutfitPlanQueue.NONE)
    async with edit_client(sessionmaker_for_test) as client:
        await client.post("/api/closet/wore", json=outfit(ids, "top 7", day))
        done = await client.delete(f"/api/closet/wore/{day.isoformat()}")
    assert done.status_code == 204
    row = await row_on(sessionmaker_for_test, -2)
    assert row.state == OutfitPlanState.PROJECTED
    assert row.queue_state == OutfitPlanQueue.NONE


async def test_undo_of_today_leaves_today_servable(sessionmaker_for_test):
    ids, _ = await follow_setup(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await client.post("/api/closet/wore", json=outfit(ids, "top 7"))
        done = await client.delete(f"/api/closet/wore/{iso(0)}")
        today = await client.get("/api/closet/today?stored_only=true")
    assert done.status_code == 204
    assert today.status_code == 200
    assert today.json()["worn"] is None
    assert today.json()["plan"] is not None


# --- today is unchanged ---------------------------------------------------------


async def test_a_today_wore_needs_no_job_lock(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock, locked_client(sessionmaker_for_test, lock) as client:
        response = await client.post("/api/closet/wore", json=outfit(ids, "top 0"))
        explicit = await client.post("/api/closet/wore", json=outfit(ids, "top 1", DAY))
    assert response.status_code == explicit.status_code == 201
    assert response.json()["moved"] == explicit.json()["moved"] == []


async def test_a_past_day_backfill_is_409_while_the_planner_runs(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock, locked_client(sessionmaker_for_test, lock) as client:
        response = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY - timedelta(days=1))
        )
        undo = await client.delete(f"/api/closet/wore/{iso(-1)}")
    assert response.status_code == 409
    assert response.json()["detail"] == "Planning is already running"
    assert await rows(sessionmaker_for_test, Outfit) == []
    assert undo.status_code == 404  # an undo never takes job_lock


# --- garments -------------------------------------------------------------------


async def test_a_packed_garment_is_allowed_on_a_past_day_but_not_today(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        top = await session.get(Garment, uuid.UUID(ids["top 0"]))
        top.status = GarmentStatus.PACKED
        await session.commit()
    async with edit_client(sessionmaker_for_test) as client:
        past = await client.post(
            "/api/closet/wore", json=outfit(ids, "top 0", DAY - timedelta(days=1))
        )
        now = await client.post("/api/closet/wore", json=outfit(ids, "top 0"))
    assert past.status_code == 201
    assert now.status_code == 422
    assert now.json()["detail"] == "Only an active garment can be worn or turned down"


async def test_a_past_day_needs_an_existing_tagged_garment(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        bare = Garment(name="bare tee", tag_attempts=0)
        session.add(bare)
        await session.commit()
        bare_id = str(bare.id)
    day = DAY - timedelta(days=1)
    async with edit_client(sessionmaker_for_test) as client:
        missing = await client.post(
            "/api/closet/wore", json=outfit(ids, str(uuid.uuid4()), day)
        )
        untagged = await client.post("/api/closet/wore", json=outfit(ids, bare_id, day))
    assert missing.status_code == untagged.status_code == 422
    assert missing.json()["detail"] == "Save the garment from the photo as owned first"
    assert untagged.json()["detail"] == "Save the garment from the photo as owned first"


# --- concurrency ----------------------------------------------------------------


@pytest.mark.parametrize("pinned", [True, False])
async def test_a_wore_this_mid_backfill_walk_is_not_written_over(
    sessionmaker_for_test, monkeypatch, pinned
):
    factory = sessionmaker_for_test
    ids, _ = await follow_setup(factory)
    today_body = {**(await row_on(factory, 0)).body, "notes": ["stale"]}
    await edit_row(
        factory,
        0,
        body=today_body,
        state=OutfitPlanState.PINNED if pinned else OutfitPlanState.PROJECTED,
    )
    after = (await row_on(factory, 1)).body
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(factory, 0))

    fired = pause_before_today(
        monkeypatch, "worn_history" if pinned else "load_pieces", wore
    )
    # The top today's plan holds, worn two days back: it repeats it.
    today_top = next(iter(tops_of(today_body)))
    async with edit_client(factory) as client:
        response = await client.post(
            "/api/closet/wore",
            json=outfit(ids, today_top, DAY - timedelta(days=2)),
        )
    assert response.status_code == 201
    assert fired
    row = await row_on(factory, 0)
    assert row.state == OutfitPlanState.WORN
    assert row.body == {**today_body, "worn_garments": worn}
    assert iso(0) not in response.json()["moved"]
    assert (await row_on(factory, 1)).body == after


async def test_the_walk_reaches_the_days_after_the_planning_weeks_last_day(
    sessionmaker_for_test,
):
    """`through` is today + 14 days, so a backfill on the planning week's last
    day still reaches the days after it."""
    assert closet_today_routes.OVERRIDE_DAYS_AHEAD == 14
    ids, tops = await follow_setup(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        profile = await session.get(ClosetProfile, 1)
        if profile is None:
            profile = ClosetProfile(id=1)
            session.add(profile)
        profile.plan_day = (DAY.weekday() + 1) % 7  # the week ends today
        await session.commit()
    async with edit_client(sessionmaker_for_test) as client:
        out = (
            await client.post(
                "/api/closet/wore",
                json=outfit(ids, tops[4], DAY - timedelta(days=1)),
            )
        ).json()
    assert iso(4) in out["moved"]


# --- auth -----------------------------------------------------------------------


async def test_signed_out_is_401(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        undo = await client.delete(f"/api/closet/wore/{iso(-1)}")
        post = await client.post("/api/closet/wore", json=outfit(ids, "top 0"))
    assert undo.status_code == post.status_code == 401
