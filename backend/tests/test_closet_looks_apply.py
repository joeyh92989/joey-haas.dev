"""Applying a saved look to a planned day (#835): `POST /plans/{day}/look`, in
closet_today_routes.py beside `swap_plan`. The look CRUD has its own tests in
test_closet_looks.py."""

from __future__ import annotations

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet import today_routes as closet_today_routes
from closet.today_routes import create_closet_today_router
from models import (
    Garment,
    GarmentCategory,
    GarmentStatus,
    Look,
    LookGarment,
    OutfitPlan,
    OutfitPlanState,
)
from tests.test_closet_backend_sweep import (
    _plan_reads,
    _record_statements,
    _until_blocked_or_done,
    _wore_body,
)
from tests.test_closet_today import DAY, client_for
from tests.test_closet_week import boom, iso, plan_week, seed_week
from tests.test_closet_week_edit import (
    edit_client,
    edit_row,
    lead_top,
    packed_piece,
    planned_week,
    row_on,
    swap,
)

pytestmark = pytest.mark.asyncio

WEATHER_NOTE = "32 degrees colder than when you pinned this"


@asynccontextmanager
async def apply_client(factory, lock=None, signed_in=True):
    app = FastAPI()
    app.include_router(
        create_closet_today_router(
            factory, provider_factory=boom, today=lambda: DAY, lock=lock
        )
    )
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def make_look(factory, top, bottom, shoes, name="Test look", **fields) -> str:
    async with factory() as session:
        look = Look(name=name, **fields)
        session.add(look)
        await session.flush()
        for slot, gid in (("top", top), ("bottom", bottom), ("shoes", shoes)):
            session.add(
                LookGarment(
                    look_id=look.id,
                    slot=GarmentCategory(slot),
                    garment_id=uuid.UUID(gid),
                )
            )
        await session.commit()
        return str(look.id)


async def load_look(factory, look_id: str) -> Look:
    async with factory() as session:
        return await session.get(Look, uuid.UUID(look_id))


async def apply(client, offset, look_id):
    return await client.post(
        f"/api/closet/plans/{iso(offset)}/look", json={"look_id": look_id}
    )


async def ready(factory, days=5):
    """A planned week and a look of pieces no early day uses: top 7, chinos,
    sneakers. Returns (ids, look id)."""
    ids = await planned_week(factory, days)
    look = await make_look(factory, ids["top 7"], ids["chinos"], ids["sneakers"])
    return ids, look


# --- the happy path -------------------------------------------------------------


async def test_apply_pins_the_day_with_the_looks_tiles(sessionmaker_for_test):
    ids, look_id = await ready(sessionmaker_for_test)
    before = await row_on(sessionmaker_for_test, 1)
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 1, look_id)
    body = response.json()
    assert response.status_code == 200, response.text
    assert set(body) == {"day", "occasion", "bike", "state", "plan", "moved"}
    assert (body["day"], body["occasion"], body["bike"]) == (iso(1), "office", False)
    assert body["state"] == "pinned"
    lead = body["plan"]["lead"]
    assert [(g["slot"], g["id"]) for g in lead["garments"]] == [
        ("top", ids["top 7"]),
        ("bottom", ids["chinos"]),
        ("shoes", ids["sneakers"]),
    ]
    assert lead["reason"] == 'Your saved look "Test look"'
    assert lead["look_id"] == look_id
    assert lead["ranked_by"] == before.body["lead"]["ranked_by"]
    assert "swaps" not in lead and "swapped" not in lead
    assert body["plan"]["alternatives"] == []
    row = await row_on(sessionmaker_for_test, 1)
    assert row.state == OutfitPlanState.PINNED and row.body == body["plan"]
    assert (await load_look(sessionmaker_for_test, look_id)).last_applied_on == DAY


async def test_a_later_day_that_now_repeats_the_top_moves(sessionmaker_for_test):
    ids = await planned_week(sessionmaker_for_test)
    friday = await row_on(sessionmaker_for_test, 3)
    friday_top = lead_top(friday.body)["id"]
    look_id = await make_look(
        sessionmaker_for_test, friday_top, ids["chinos"], ids["sneakers"]
    )
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 1, look_id)
    assert response.status_code == 200
    assert response.json()["moved"][0] == iso(3)
    moved = await row_on(sessionmaker_for_test, 3)
    assert lead_top(moved.body)["id"] != friday_top


async def test_the_look_may_name_another_occasion_and_bike(sessionmaker_for_test):
    ids = await planned_week(sessionmaker_for_test)
    look_id = await make_look(
        sessionmaker_for_test,
        ids["top 7"],
        ids["chinos"],
        ids["sneakers"],
        occasion="weekend",
        bike=True,
    )
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 1, look_id)
    body = response.json()
    assert response.status_code == 200
    assert (body["occasion"], body["bike"]) == ("office", False)  # the day's own


async def test_signed_out_is_401(sessionmaker_for_test):
    async with apply_client(sessionmaker_for_test, signed_in=False) as client:
        response = await apply(client, 1, str(uuid.uuid4()))
    assert response.status_code == 401


# --- refusals -------------------------------------------------------------------


async def test_no_row_is_404(sessionmaker_for_test):
    _ids, look_id = await ready(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 9, look_id)
    assert response.status_code == 404
    assert response.json()["detail"] == "No plan for that day"


async def test_an_unknown_look_is_404(sessionmaker_for_test):
    await planned_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 1, str(uuid.uuid4()))
    assert response.status_code == 404
    assert response.json()["detail"] == "No such look"


async def test_a_worn_day_is_409(sessionmaker_for_test):
    _, look_id = await ready(sessionmaker_for_test)
    await edit_row(sessionmaker_for_test, 1, state=OutfitPlanState.WORN)
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 1, look_id)
    assert response.status_code == 409
    assert response.json()["detail"] == "That outfit was worn"
    assert (await load_look(sessionmaker_for_test, look_id)).last_applied_on is None


async def test_a_busy_planner_is_409_and_nothing_is_written(sessionmaker_for_test):
    _, look_id = await ready(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock, apply_client(sessionmaker_for_test, lock=lock) as client:
        response = await apply(client, 1, look_id)
    assert response.status_code == 409
    assert response.json()["detail"] == "Planning is already running"
    assert (await row_on(sessionmaker_for_test, 1)).state != OutfitPlanState.PINNED


@pytest.mark.parametrize("offset", [15, -1])
async def test_a_day_outside_the_window_is_422(sessionmaker_for_test, offset):
    _, look_id = await ready(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, offset, look_id)
    assert response.status_code == 422


async def _set_garment(factory, garment_id, **fields):
    async with factory() as session:
        row = await session.get(Garment, uuid.UUID(garment_id))
        for name, value in fields.items():
            setattr(row, name, value)
        await session.commit()


async def _delete_garment(factory, garment_id):
    async with factory() as session:
        await session.delete(await session.get(Garment, uuid.UUID(garment_id)))
        await session.commit()


@pytest.mark.parametrize(
    "setup, piece, detail",
    [
        ("packed", "top 7", "The top is packed"),
        ("untagged", "sneakers", "The shoes is untagged"),
        ("turned_down", "chinos", "The bottom is turned down for that day"),
        ("hamper", "chinos", "The bottom is in the wash"),
        ("category", "top 7", "The top is no longer a top"),
        ("missing", "chinos", "The look has no bottom"),
    ],
)
async def test_a_piece_that_cannot_be_worn_is_422_naming_the_slot(
    sessionmaker_for_test, setup, piece, detail
):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    before = await row_on(factory, 1)
    target = ids[piece]
    if setup == "packed":
        await _set_garment(factory, target, status=GarmentStatus.PACKED)
    elif setup == "untagged":
        await _set_garment(factory, target, status=GarmentStatus.UNTAGGED)
    elif setup == "hamper":
        await _set_garment(
            factory, target, in_hamper_since=datetime(2026, 11, 9, 20, tzinfo=UTC)
        )
    elif setup == "category":
        await _set_garment(factory, target, category=GarmentCategory.BOTTOM)
    elif setup == "missing":
        await _delete_garment(factory, target)
    async with edit_client(factory) as client:
        if setup == "turned_down":
            await client.post(
                "/api/closet/feedback",
                json={"garment_id": target, "kind": "not_today", "day": iso(1)},
            )
        response = await apply(client, 1, look_id)
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == detail
    row = await row_on(factory, 1)
    assert row.body == before.body and row.state != OutfitPlanState.PINNED
    assert (await load_look(factory, look_id)).last_applied_on is None


async def test_the_first_failing_slot_in_slot_order_is_named(sessionmaker_for_test):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    await _set_garment(factory, ids["sneakers"], status=GarmentStatus.PACKED)
    await _set_garment(factory, ids["top 7"], status=GarmentStatus.PACKED)
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert response.json()["detail"] == "The top is packed"


async def test_a_piece_the_pool_no_longer_has_is_422_naming_the_slot(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    before = await row_on(factory, 1)
    real = closet_today_routes.load_pieces

    async def without_the_shoes(session, day):
        pieces, rows, photos = await real(session, day)
        return [p for p in pieces if p.id != ids["sneakers"]], rows, photos

    monkeypatch.setattr(closet_today_routes, "load_pieces", without_the_shoes)
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert response.status_code == 422
    assert response.json()["detail"] == "The shoes is not available"
    row = await row_on(factory, 1)
    assert row.body == before.body and row.state != OutfitPlanState.PINNED
    assert (await load_look(factory, look_id)).last_applied_on is None


# --- the lock -------------------------------------------------------------------


async def test_the_plans_lock_piece_is_exempt_from_turned_down_and_the_wash(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    row = await row_on(factory, 1)
    await edit_row(factory, 1, body={**row.body, "lock": ids["top 7"]})
    await _set_garment(
        factory, ids["top 7"], in_hamper_since=datetime(2026, 11, 9, 20, tzinfo=UTC)
    )
    async with edit_client(factory) as client:
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": ids["top 7"], "kind": "not_today", "day": iso(1)},
        )
        response = await apply(client, 1, look_id)
    assert response.status_code == 200, response.text
    assert response.json()["plan"]["lock"] == ids["top 7"]  # still in the look


async def test_the_exemption_covers_the_lock_piece_only(sessionmaker_for_test):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    row = await row_on(factory, 1)
    await edit_row(factory, 1, body={**row.body, "lock": ids["top 7"]})
    await _set_garment(
        factory, ids["chinos"], in_hamper_since=datetime(2026, 11, 9, 20, tzinfo=UTC)
    )
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert response.status_code == 422
    assert response.json()["detail"] == "The bottom is in the wash"


async def test_a_lock_outside_the_look_is_cleared(sessionmaker_for_test):
    factory = sessionmaker_for_test
    _ids, look_id = await ready(factory)
    row = await row_on(factory, 1)
    await edit_row(factory, 1, body={**row.body, "lock": lead_top(row.body)["id"]})
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert response.json()["plan"]["lock"] is None
    assert (await row_on(factory, 1)).body["lock"] is None


# --- alternatives ---------------------------------------------------------------


async def test_a_stale_alternative_is_cleared_and_the_day_stays_pinned(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    _ids, look_id = await ready(factory)
    gone = await packed_piece(factory)
    row = await row_on(factory, 0)
    alternative = {
        "garments": [{"slot": "top", "id": gone}],
        "reason": "old",
        "ranked_by": "template",
    }
    await edit_row(factory, 0, body={**row.body, "alternatives": [alternative]})
    async with edit_client(factory) as client:
        applied = await apply(client, 0, look_id)
        today = (await client.get("/api/closet/today")).json()
        week = (await client.get("/api/closet/week")).json()
    assert applied.status_code == 200
    assert today["plan"]["lead"]["look_id"] == look_id
    assert today["plan"]["alternatives"] == []
    assert today["planned_just_now"] is False  # not planned again
    assert (await row_on(factory, 0)).state == OutfitPlanState.PINNED
    entry = next(d for d in week["days"] if d["day"] == iso(0))
    assert entry["state"] == "pinned" and entry["stale"] is None
    assert entry["plan"]["lead"]["look_id"] == look_id


# --- the replaced plan's metadata ----------------------------------------------

POOL_KEYS = ("shared_top", "short", "relaxed", "footnote", "model_note")


async def test_apply_drops_what_describes_the_replaced_outfit(sessionmaker_for_test):
    factory = sessionmaker_for_test
    _, look_id = await ready(factory)
    row = await row_on(factory, 0)
    stale = {
        "shared_top": True,
        "short": {"top": 1},
        "relaxed": {"top": ["formality"]},
        "footnote": {"active": 3, "fit": 1, "skipped_recent": 0},
        "model_note": "Picked for the cold morning",
    }
    await edit_row(factory, 0, body={**row.body, **stale})
    async with edit_client(factory) as client:
        applied = await apply(client, 0, look_id)
        today = (await client.get("/api/closet/today")).json()
    assert applied.status_code == 200
    for key in POOL_KEYS:
        assert key not in applied.json()["plan"]
        assert key not in today["plan"]
        assert key not in (await row_on(factory, 0)).body
    kept = today["plan"]
    assert kept["lead"]["look_id"] == look_id and "weather" in kept


# --- notes ----------------------------------------------------------------------


async def test_a_look_that_repeats_an_earlier_top_says_so(sessionmaker_for_test):
    ids = await planned_week(sessionmaker_for_test)
    early = lead_top((await row_on(sessionmaker_for_test, 0)).body)["id"]
    look_id = await make_look(
        sessionmaker_for_test, early, ids["chinos"], ids["sneakers"]
    )
    async with edit_client(sessionmaker_for_test) as client:
        response = await apply(client, 2, look_id)
    assert response.json()["plan"]["notes"] == [f"Repeats the top from {DAY:%A}"]


async def test_a_stale_repeat_note_goes_and_the_weather_note_stays(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    _, look_id = await ready(factory)
    row = await row_on(factory, 1)
    await edit_row(
        factory,
        1,
        body={**row.body, "notes": [f"Repeats the top from {DAY:%A}", WEATHER_NOTE]},
    )
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert response.json()["plan"]["notes"] == [WEATHER_NOTE]
    assert (await row_on(factory, 1)).body["notes"] == [WEATHER_NOTE]


async def test_no_notes_leaves_no_notes_key(sessionmaker_for_test):
    factory = sessionmaker_for_test
    _, look_id = await ready(factory)
    row = await row_on(factory, 1)
    await edit_row(
        factory, 1, body={**row.body, "notes": [f"Repeats the top from {DAY:%A}"]}
    )
    async with edit_client(factory) as client:
        response = await apply(client, 1, look_id)
    assert "notes" not in response.json()["plan"]


# --- swap afterwards ------------------------------------------------------------


async def test_a_swap_after_an_apply_drops_the_look_id(sessionmaker_for_test):
    factory = sessionmaker_for_test
    ids, look_id = await ready(factory)
    async with edit_client(factory) as client:
        await apply(client, 1, look_id)
        kept = await swap(client, 1, "top", ids["top 7"])  # the same piece
        assert kept.json()["plan"]["lead"]["look_id"] == look_id
        changed = await swap(client, 1, "top", ids["top 6"])
    lead = changed.json()["plan"]["lead"]
    assert changed.status_code == 200
    assert "look_id" not in lead and lead["swapped"] is True
    assert "look_id" not in (await row_on(factory, 1)).body["lead"]


# --- locking --------------------------------------------------------------------


async def test_apply_locks_the_plan_then_the_look_then_its_garments(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    _, look_id = await ready(factory)
    async with edit_client(factory) as client:
        seen, stop = _record_statements(factory)
        try:
            response = await apply(client, 1, look_id)
        finally:
            stop()
    assert response.status_code == 200
    plan = next(i for i, s in enumerate(seen) if s in _plan_reads(seen))
    assert "FOR UPDATE" in seen[plan]
    look = next(
        i for i, s in enumerate(seen) if "FROM looks" in s and "FOR UPDATE" in s
    )
    pieces = next(
        i for i, s in enumerate(seen) if "FROM garments" in s and "FOR SHARE" in s
    )
    assert "ORDER BY garments.id" in seen[pieces]
    assert plan < look < pieces


async def test_a_wore_during_an_apply_is_kept(sessionmaker_for_test, monkeypatch):
    factory = sessionmaker_for_test
    ids = await seed_week(factory)
    release = asyncio.Event()
    entered = asyncio.Event()
    real = closet_today_routes.feedback_in_force

    async def slow(session, day, occasion):
        entered.set()
        await release.wait()
        return await real(session, day, occasion)

    async with client_for(factory, no_model=True) as client:
        await plan_week(client, 0, 1)
        look_id = await make_look(factory, ids["top 7"], ids["chinos"], ids["sneakers"])
        monkeypatch.setattr(closet_today_routes, "feedback_in_force", slow)
        applying = asyncio.create_task(apply(client, 0, look_id))
        await asyncio.wait_for(entered.wait(), 5)
        wore = asyncio.create_task(
            client.post("/api/closet/wore", json=_wore_body(ids))
        )
        await _until_blocked_or_done(factory, wore)
        release.set()
        applied, worn = await asyncio.gather(applying, wore)
    assert worn.status_code == 201
    assert applied.status_code == 200
    async with factory() as session:
        row = (
            await session.scalars(select(OutfitPlan).where(OutfitPlan.day == DAY))
        ).one()
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [g["id"] for g in _wore_body(ids)["garments"]]
