"""GET /api/closet/week (#562): the read-only week. It must never write."""

import asyncio
import copy
import json
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from closet_today_routes import create_closet_today_router, week_span
from models import (
    ClosetDayOverride,
    ClosetProfile,
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentStatus,
    Outfit,
    OutfitPlan,
    OutfitPlanState,
)
from tests.test_closet_today import DAY, client_for
from tests.test_closet_week import boom, iso, plan_week, seed_week

pytestmark = pytest.mark.asyncio

FIXTURE = Path(__file__).parent / "fixtures" / "week_read.json"
DAY_KEYS = {
    "day", "occasion", "bike", "override", "state", "plan", "notes",
    "queue_state", "queue_note", "queue_attempts", "stale", "worn", "weather", "usual",
}  # fmt: skip
TABLES = (OutfitPlan, Outfit, GarmentFeedback, ClosetDayOverride)


@asynccontextmanager
async def read_client(factory, lock=None, signed_in=True, day=DAY):
    """A client whose provider factory raises, so a model call fails the test."""
    app = FastAPI()
    app.include_router(
        create_closet_today_router(
            factory, provider_factory=boom, today=lambda: day, lock=lock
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


async def snapshot(factory):
    """Every column of every row the read could touch, per table."""
    async with factory() as session:
        found = {}
        for model in TABLES:
            columns = [c.key for c in model.__mapper__.column_attrs]
            rows = (await session.scalars(select(model))).all()
            dumped = (
                json.dumps(
                    {c: getattr(r, c) for c in columns}, default=str, sort_keys=True
                )
                for r in rows
            )
            found[model.__tablename__] = sorted(dumped)
        return found


def lead_ids(plan):
    return [g["id"] for g in plan["lead"]["garments"]]


async def seed_the_week(factory):
    """Sunday 8th to Saturday 14th (DAY is Tuesday the 10th):
    Sun: no row. Mon: worn. Tue: pinned, names a packed piece. Wed: projected,
    names a packed piece. Thu: projected and waiting. Fri: an override moved the
    key, so the old row is not served. Sat: projected, its top turned down."""
    ids = await seed_week(factory)
    async with factory() as session:
        gone = Garment(
            name="old scarf",
            category=GarmentCategory.TOP,
            warmth=1,
            formality=3,
            seasons=[],
            status=GarmentStatus.PACKED,
            tag_attempts=0,
        )
        session.add(gone)
        await session.commit()
        gone_id = str(gone.id)
    async with client_for(factory, no_model=True) as client:
        assert (await plan_week(client, 0, 5)).status_code == 200  # Tue..Sat
        await client.put(f"/api/closet/days/{iso(3)}", json={"occasion": "weekend"})
        await client.post(f"/api/closet/plans/{iso(0)}/pin", json={"pinned": True})
        monday = (
            await client.get(f"/api/closet/days?from={iso(-1)}&to={iso(-1)}")
        ).json()[0]
    async with factory() as session:
        rows = {r.day: r for r in (await session.scalars(select(OutfitPlan))).all()}
        for offset in (0, 1):  # Tue, Wed: a lead naming the packed piece
            row = rows[DAY + timedelta(days=offset)]
            body = copy.deepcopy(row.body)
            body["lead"]["garments"][0]["id"] = gone_id
            row.body = body
        tue = rows[DAY]
        monday_body = copy.deepcopy(tue.body)
        monday_body["lead"]["garments"][0]["id"] = ids["top 0"]
        # what was worn differs from the plan's lead; one id is a deleted piece
        monday_body["worn_garments"] = [
            ids["top 0"],
            ids["chinos"],
            str(uuid.uuid4()),
        ]
        session.add(
            OutfitPlan(
                day=DAY - timedelta(days=1),
                occasion=monday["occasion"],
                bike=monday["bike"],
                body=monday_body,
                state=OutfitPlanState.WORN,
            )
        )
        rows[DAY + timedelta(days=2)].queue_attempts = 1  # Thu: one strike
        sat = rows[DAY + timedelta(days=4)]
        top = next(g["id"] for g in sat.body["lead"]["garments"] if g["slot"] == "top")
        session.add(
            GarmentFeedback(
                garment_id=uuid.UUID(top),
                kind=GarmentFeedbackKind.NOT_TODAY,
                day=sat.day,
            )
        )
        await session.commit()
    return {"gone": gone_id, "sat_top": top}


UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
STAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})"
)


def normalised(body):
    """The body as text with every uuid mapped, in order of first appearance, to
    00000000-0000-4000-8000-0000000000NN, and every timestamp and photo cache
    key set to a constant, so the fixture is stable across runs."""
    text = json.dumps(body, indent=2, sort_keys=True)
    seen = {}

    def swap(match):
        n = seen.setdefault(match.group(0), len(seen) + 1)
        return f"00000000-0000-4000-8000-{n:012d}"

    text = STAMP.sub("2026-11-10T06:00:00+00:00", text)
    text = re.sub(r"v=\d+", "v=1", text)  # a photo URL's cache key is a clock
    return UUID.sub(swap, text) + "\n"


async def seeded_week_text(factory):
    await seed_the_week(factory)
    async with read_client(factory) as client:
        return normalised((await client.get("/api/closet/week")).json())


async def test_the_fixture_matches_the_route(sessionmaker_for_test):
    """Task 2's fixture is this very body: drift fails here. To refresh it, run
    the writer below (WRITE_WEEK_READ_FIXTURE=1)."""
    assert await seeded_week_text(sessionmaker_for_test) == FIXTURE.read_text()


@pytest.mark.skipif(
    not os.environ.get("WRITE_WEEK_READ_FIXTURE"), reason="a writer, not a check"
)
async def test_write_the_fixture(sessionmaker_for_test):
    FIXTURE.write_text(await seeded_week_text(sessionmaker_for_test))


def by_day(body):
    return {d["day"]: d for d in body["days"]}


async def test_week_span_is_the_sunday_on_or_before():
    sunday = DAY - timedelta(days=2)
    assert sunday.weekday() == 6
    week = [week_span(sunday + timedelta(days=n), 6) for n in range(7)]
    assert week == [sunday] * 7
    assert week_span(sunday + timedelta(days=7), 6) == sunday + timedelta(days=7)


async def test_week_span_follows_the_plan_day():
    monday = DAY - timedelta(days=1)
    assert monday.weekday() == 0
    assert [week_span(monday + timedelta(days=n), 0) for n in range(7)] == [monday] * 7
    assert week_span(DAY, 0) == monday
    assert week_span(DAY, 1) == DAY  # Tuesday starts its own week
    assert week_span(monday, 1) == monday - timedelta(days=6)


async def test_the_read_week_starts_on_the_profiles_plan_day(sessionmaker_for_test):
    await seed_the_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(ClosetProfile(id=1, plan_day=0))
        await session.commit()
    async with read_client(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/week")).json()
    assert body["start"] == iso(-1)  # Monday the 9th
    assert [d["day"] for d in body["days"]] == [iso(n) for n in range(-1, 6)]


async def test_the_seeded_week_reads_as_stored(sessionmaker_for_test):
    extra = await seed_the_week(sessionmaker_for_test)
    async with read_client(sessionmaker_for_test) as client:
        response = await client.get("/api/closet/week")
    assert response.status_code == 200
    body = response.json()
    assert body["today"] == iso(0) and body["start"] == iso(-2)
    assert [d["day"] for d in body["days"]] == [iso(n) for n in range(-2, 5)]
    assert all(set(d) == DAY_KEYS for d in body["days"])
    days = by_day(body)
    sun, mon, tue, wed, thu, fri, sat = (days[iso(n)] for n in range(-2, 5))
    # no row: nothing but the weather, which falls back on the normals
    assert (sun["state"], sun["plan"], sun["queue_state"], sun["notes"]) == (
        None, None, None, [],
    )  # fmt: skip
    assert sun["stale"] is None and sun["weather"]["forecast"] is False
    assert sun["weather"]["low"] is not None
    # worn and pinned read as not queued; a worn day is never stale
    assert (mon["state"], mon["queue_state"], mon["queue_note"]) == (
        "worn",
        "none",
        None,
    )
    assert mon["stale"] is None
    # `worn` is what was worn, resolved in one select; a deleted piece has no tile
    assert [(g["slot"], g["name"]) for g in mon["worn"]] == [
        ("top", "top 0"),
        ("bottom", "chinos"),
    ]
    assert set(mon["worn"][0]) == {
        "slot", "id", "name", "primary_color", "color_name", "primary_hex",
        "secondary_hex", "image", "qualifier", "transient",
    }  # fmt: skip
    assert all(d["worn"] is None for d in (sun, tue, wed, thu, fri, sat))
    assert (tue["state"], tue["queue_state"], tue["stale"]) == (
        "pinned",
        "none",
        "inactive",
    )
    assert extra["gone"] in lead_ids(tue["plan"])  # served unchanged
    assert (wed["state"], wed["stale"]) == ("projected", "inactive")
    assert (thu["state"], thu["queue_state"], thu["stale"]) == (
        "projected",
        "waiting",
        None,
    )
    assert thu["plan"]["lead"] is not None and thu["queue_note"] is None
    # strikes so far, for "(1 of 3 tries)": only a projected row has any
    assert body["queue_strikes"] == 3
    assert thu["queue_attempts"] == 1 and wed["queue_attempts"] == 0
    assert all(d["queue_attempts"] is None for d in (sun, mon, tue, fri))
    # the override moved Friday's key; the old row is not served
    assert fri["override"] == {"occasion": "weekend", "bike": None}
    assert fri["occasion"] == "weekend"
    assert (fri["state"], fri["plan"], fri["queue_state"], fri["stale"]) == (
        None, None, None, None,
    )  # fmt: skip
    assert (sat["state"], sat["stale"]) == ("projected", "turned_down")
    assert extra["sat_top"] in lead_ids(sat["plan"])


async def test_a_lock_on_the_turned_down_piece_clears_stale(sessionmaker_for_test):
    extra = await seed_the_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        row = next(
            r
            for r in (await session.scalars(select(OutfitPlan))).all()
            if r.day == DAY + timedelta(days=4)
        )
        row.body = {**row.body, "lock": extra["sat_top"]}
        await session.commit()
    async with read_client(sessionmaker_for_test) as client:
        sat = by_day((await client.get("/api/closet/week")).json())[iso(4)]
    assert sat["stale"] is None and sat["state"] == "projected"


async def test_the_read_writes_nothing_and_builds_no_provider(sessionmaker_for_test):
    await seed_the_week(sessionmaker_for_test)
    before = await snapshot(sessionmaker_for_test)
    assert len(before["outfit_plans"]) == 6
    async with read_client(sessionmaker_for_test) as client:  # provider_factory=boom
        for day in (None, iso(0), iso(7), iso(-7)):
            url = "/api/closet/week" + ("" if day is None else f"?day={day}")
            assert (await client.get(url)).status_code == 200
    assert await snapshot(sessionmaker_for_test) == before


async def test_it_answers_while_the_job_lock_is_held(sessionmaker_for_test):
    await seed_the_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    async with lock:
        async with read_client(sessionmaker_for_test, lock=lock) as client:
            response = await client.get("/api/closet/week")
            busy = await client.post(
                "/api/closet/week/plan", json={"start": iso(0), "days": 1}
            )
    assert response.status_code == 200
    assert busy.status_code == 409  # the lock really was held


async def test_no_day_means_the_week_holding_today(sessionmaker_for_test):
    async with read_client(sessionmaker_for_test, day=DAY + timedelta(days=4)) as c:
        body = (await c.get("/api/closet/week")).json()
        next_week = (await c.get(f"/api/closet/week?day={iso(11)}")).json()
    assert body["start"] == iso(-2) and body["today"] == iso(4)  # Saturday
    assert next_week["start"] == iso(5)  # Sunday the 15th


@pytest.mark.parametrize(
    ("offset", "status"), [(-8, 422), (-7, 200), (14, 200), (15, 422)]
)
async def test_the_window(sessionmaker_for_test, offset, status):
    async with read_client(sessionmaker_for_test) as client:
        response = await client.get(f"/api/closet/week?day={iso(offset)}")
    assert response.status_code == status
    if status == 422:
        assert "7 days back" in response.json()["detail"]
        assert "14 days ahead" in response.json()["detail"]


async def test_signed_out_is_401(sessionmaker_for_test):
    async with read_client(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/closet/week")).status_code == 401


async def test_a_day_with_no_hours_reads_the_normals(sessionmaker_for_test):
    async with read_client(sessionmaker_for_test) as client:
        days = (await client.get("/api/closet/week")).json()["days"]
    assert all(d["weather"]["forecast"] is False for d in days)
    assert all(set(d["weather"]) >= {"low", "high", "sentence", "hours"} for d in days)


async def test_a_pinned_row_with_a_turned_down_piece_is_not_stale(
    sessionmaker_for_test,
):
    """/today serves a pinned plan as is, so the week must not call it stale."""
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        assert (await plan_week(client, 0, 1)).status_code == 200
        await client.post(f"/api/closet/plans/{iso(0)}/pin", json={"pinned": True})
    async with sessionmaker_for_test() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        top = next(g["id"] for g in row.body["lead"]["garments"] if g["slot"] == "top")
        session.add(
            GarmentFeedback(
                garment_id=uuid.UUID(top),
                kind=GarmentFeedbackKind.NOT_TODAY,
                day=row.day,
            )
        )
        await session.commit()
    async with read_client(sessionmaker_for_test) as client:
        tue = by_day((await client.get("/api/closet/week")).json())[iso(0)]
    assert (tue["state"], tue["stale"]) == ("pinned", None)


async def worn_week(factory, worn_garments):
    """Tuesday's row worn, with the given `worn_garments`."""
    await seed_week(factory)
    async with client_for(factory, no_model=True) as client:
        assert (await plan_week(client, 0, 1)).status_code == 200
    async with factory() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        row.body = {**row.body, "worn_garments": worn_garments}
        row.state = OutfitPlanState.WORN
        await session.commit()
    async with read_client(factory) as client:
        return by_day((await client.get("/api/closet/week")).json())[iso(0)]


async def test_a_worn_garment_with_no_category_does_not_fail_the_week(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        loose = Garment(
            name=None,
            category=None,
            warmth=1,
            formality=3,
            seasons=[],
            status=GarmentStatus.ACTIVE,
            tag_attempts=0,
        )
        session.add(loose)
        await session.commit()
        loose_id = str(loose.id)
    tue = await worn_week(sessionmaker_for_test, [loose_id])
    (tile,) = tue["worn"]
    assert (tile["slot"], tile["name"]) == (None, "unnamed piece")


async def test_worn_ids_are_listed_once_in_order(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    tue = await worn_week(
        sessionmaker_for_test,
        [ids["chinos"], ids["top 0"], ids["chinos"], ids["top 0"]],
    )
    assert [g["name"] for g in tue["worn"]] == ["chinos", "top 0"]


async def _name_a_hamper_piece(factory, state):
    """Plan today, set the row's state, and put its top in the hamper."""
    await seed_week(factory)
    async with client_for(factory, no_model=True) as client:
        assert (await plan_week(client, 0, 1)).status_code == 200
        if state == "pinned":
            await client.post(f"/api/closet/plans/{iso(0)}/pin", json={"pinned": True})
    async with factory() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        if state == "worn":
            row.state = OutfitPlanState.WORN
        top = next(g["id"] for g in row.body["lead"]["garments"] if g["slot"] == "top")
        garment = await session.get(Garment, uuid.UUID(top))
        garment.in_hamper_since = datetime(2026, 11, 9, 20, tzinfo=UTC)
        await session.commit()


@pytest.mark.parametrize(
    ("state", "stale"),
    [("projected", "laundry"), ("pinned", "laundry"), ("worn", None)],
)
async def test_a_row_naming_a_hamper_piece_reads_stale_laundry(
    sessionmaker_for_test, state, stale
):
    await _name_a_hamper_piece(sessionmaker_for_test, state)
    async with read_client(sessionmaker_for_test) as client:
        tue = by_day((await client.get("/api/closet/week")).json())[iso(0)]
    assert tue["state"] == state
    assert tue["stale"] == stale


async def test_a_pinned_row_with_a_hamper_alternative_only_is_not_stale(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        assert (await plan_week(client, 0, 1)).status_code == 200
        await client.post(f"/api/closet/plans/{iso(0)}/pin", json={"pinned": True})
    async with sessionmaker_for_test() as session:
        row = (await session.scalars(select(OutfitPlan))).one()
        lead = {g["id"] for g in row.body["lead"]["garments"]}
        alt = next(
            g["id"]
            for a in row.body["alternatives"]
            for g in a["garments"]
            if g["id"] not in lead
        )
        garment = await session.get(Garment, uuid.UUID(alt))
        garment.in_hamper_since = datetime(2026, 11, 9, 20, tzinfo=UTC)
        await session.commit()
    async with read_client(sessionmaker_for_test) as client:
        tue = by_day((await client.get("/api/closet/week")).json())[iso(0)]
    assert (tue["state"], tue["stale"]) == ("pinned", None)
