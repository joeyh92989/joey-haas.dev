"""Saved trips (#846, closet/trips_routes.py): CRUD, validation, list order and
the row lock. Plan, swap and check routes have their own tests."""

from __future__ import annotations

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event, select
from starlette.middleware.sessions import SessionMiddleware

from closet.trips_routes import is_stale, router
from models import ClosetTrip

pytestmark = pytest.mark.asyncio

URL = "/api/closet/trips"


@asynccontextmanager
async def client_for(factory, *, signed_in=True, email="admin@example.com"):
    app = FastAPI()
    app.state.session_factory = factory
    app.include_router(router)
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": email}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def days_for(start: str, count: int, **over) -> list[dict]:
    first = date.fromisoformat(start)
    return [
        {
            "day": (first + timedelta(days=n)).isoformat(),
            "occasion": "weekend",
            "low": 50,
            "high": 70,
            **over,
        }
        for n in range(count)
    ]


def body(start="2027-03-01", count=3, **fields) -> dict:
    last = (date.fromisoformat(start) + timedelta(days=count - 1)).isoformat()
    return {
        "name": "Test trip",
        "starts_on": start,
        "ends_on": last,
        "days": days_for(start, count),
        "laundry_every": None,
        **fields,
    }


async def make(client, **kwargs) -> dict:
    response = await client.post(URL, json=body(**kwargs))
    assert response.status_code == 201, response.text
    return response.json()


def record(factory):
    seen: list[str] = []
    engine = factory.kw["bind"].sync_engine

    def listen(conn, cursor, statement, *_):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", listen)
    return seen, lambda: event.remove(engine, "before_cursor_execute", listen)


# --- auth ----------------------------------------------------------------------


async def test_every_route_is_401_signed_out(sessionmaker_for_test):
    some = "00000000-0000-0000-0000-000000000001"
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        answers = [
            await client.get(URL),
            await client.get(f"{URL}/{some}"),
            await client.post(URL, json={}),
            await client.patch(f"{URL}/{some}", json={}),
            await client.delete(f"{URL}/{some}"),
            await client.get(f"{URL}/1"),
            await client.get(f"{URL}/{some}/pool?day=2027-03-01&slot=top"),
        ]
    assert [a.status_code for a in answers] == [401] * len(answers)


# --- create, read, list ----------------------------------------------------------


async def test_create_returns_an_unplanned_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, name="  Test trip  ", laundry_every=4)
        got = (await client.get(f"{URL}/{made['id']}")).json()
    assert got == made
    assert made["name"] == "Test trip"
    assert made["starts_on"] == "2027-03-01" and made["ends_on"] == "2027-03-03"
    assert made["laundry_every"] == 4
    assert made["day_count"] == 3
    assert made["planned"] is False and made["stale"] is False
    assert (made["packed_count"], made["checked_count"], made["gap_count"]) == (0, 0, 0)
    assert made["packing"] == [] and made["day_plans"] == []
    assert made["days"][0] == {
        "day": "2027-03-01",
        "occasion": "weekend",
        "low": 50,
        "high": 70,
        "wet": False,
        "snow": False,
    }
    async with sessionmaker_for_test() as session:
        row = await session.get(ClosetTrip, uuid.UUID(made["id"]))
        assert row is not None
        assert row.plan is None and row.swaps == {} and row.checked == []
        assert row.days[0]["day"] == "2027-03-01"


async def test_list_orders_by_start_desc_then_created_desc(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        old = await make(client, start="2027-01-01", name="Test old")
        first = await make(client, start="2027-05-01", name="Test same a")
        second = await make(client, start="2027-05-01", name="Test same b")
        listed = (await client.get(URL)).json()
    assert [t["id"] for t in listed] == [second["id"], first["id"], old["id"]]
    assert set(listed[0]) == {
        "id", "name", "starts_on", "ends_on", "laundry_every", "created_at",
        "day_count", "planned", "stale", "packed_count", "checked_count",
        "gap_count", "pack_light",
    }  # fmt: skip


async def test_a_single_day_trip_and_the_31_day_limit(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await make(client, count=1)
        await make(client, count=31)
        too_long = await client.post(URL, json=body(count=32))
    assert too_long.status_code == 422
    assert too_long.json()["detail"] == "A trip is at most 31 days"


# --- validation ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"name": None}, "A trip needs a name"),
        ({"name": 5}, "A trip needs a name"),
        ({"name": "   "}, "A trip's name is 1 to 80 characters"),
        ({"name": "x" * 81}, "A trip's name is 1 to 80 characters"),
        ({"starts_on": None}, "A trip needs start date"),
        ({"ends_on": None}, "A trip needs end date"),
        ({"starts_on": "soon"}, "The start date is a date like 2026-01-31"),
        ({"starts_on": "2027-W01-1"}, "The start date is a date like 2026-01-31"),
        ({"starts_on": "20270301"}, "The start date is a date like 2026-01-31"),
        ({"ends_on": 20270303}, "The end date is a date like 2026-01-31"),
        ({"ends_on": "2027-02-28"}, "A trip cannot end before it starts"),
        ({"days": None}, "A trip needs its days"),
        ({"laundry_every": 0}, "Laundry every is empty or 1 to 31 days"),
        ({"laundry_every": 32}, "Laundry every is empty or 1 to 31 days"),
        ({"laundry_every": True}, "Laundry every is empty or 1 to 31 days"),
        ({"laundry_every": 2.5}, "Laundry every is empty or 1 to 31 days"),
    ],
)
async def test_create_refuses_with_a_plain_message(
    sessionmaker_for_test, change, message
):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json={**body(), **change})
    assert response.status_code == 422
    assert response.json()["detail"] == message


async def test_the_days_must_match_the_dates(sessionmaker_for_test):
    plain = "Give one entry per date, from the start to the end, in order"
    good = days_for("2027-03-01", 3)
    async with client_for(sessionmaker_for_test) as client:
        cases = [
            good[:2],
            [*good, *days_for("2027-03-04", 1)],
            [good[1], good[0], good[2]],
            [good[0], good[0], good[2]],
            [*good[:2], {**good[2], "day": "soon"}],
            [],
        ]
        for days in cases:
            response = await client.post(URL, json=body(days=days))
            assert response.status_code == 422, days
            assert response.json()["detail"] == plain


@pytest.mark.parametrize("days", ["2027-03-01", {"day": "2027-03-01"}, 7, [1, 2, 3]])
async def test_days_that_are_not_a_list_of_objects_are_a_plain_422(
    sessionmaker_for_test, days
):
    plain = "The days are a list of objects, one per date"
    async with client_for(sessionmaker_for_test) as client:
        created = await client.post(URL, json=body(days=days))
        trip = await make(client)
        patched = await client.patch(f"{URL}/{trip['id']}", json={"days": days})
    for response in (created, patched):
        assert response.status_code == 422, days
        assert response.json()["detail"] == plain


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"occasion": "gala"}, "The occasion for 2027-03-02 is one of "),
        ({"occasion": None}, "The occasion for 2027-03-02 is one of "),
        ({"low": 20, "high": 10}, "The low for 2027-03-02 is above the high"),
        ({"low": -61}, "The temperatures for 2027-03-02 are whole degrees F"),
        ({"high": 131}, "The temperatures for 2027-03-02 are whole degrees F"),
        ({"low": True}, "The temperatures for 2027-03-02 are whole degrees F"),
        ({"high": 70.5}, "The temperatures for 2027-03-02 are whole degrees F"),
        ({"low": "50"}, "The temperatures for 2027-03-02 are whole degrees F"),
        ({"high": None}, "The temperatures for 2027-03-02 are whole degrees F"),
    ],
)
async def test_a_bad_day_is_refused_by_date(sessionmaker_for_test, change, message):
    days = days_for("2027-03-01", 3)
    days[1] = {**days[1], **change}
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(days=days))
    assert response.status_code == 422
    assert response.json()["detail"].startswith(message)


async def test_the_temperature_bounds_are_inclusive(sessionmaker_for_test):
    days = days_for("2027-03-01", 2)
    days[0].update(low=-60, high=-60)
    days[1].update(low=130, high=130)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(count=2, days=days))
    assert response.status_code == 201


# --- patch -----------------------------------------------------------------------


async def test_patch_changes_fields_and_keeps_the_rest(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, laundry_every=3)
        renamed = (
            await client.patch(f"{URL}/{made['id']}", json={"name": "Test renamed"})
        ).json()
        cleared = (
            await client.patch(f"{URL}/{made['id']}", json={"laundry_every": None})
        ).json()
        set_again = (
            await client.patch(f"{URL}/{made['id']}", json={"laundry_every": 5})
        ).json()
    assert renamed["name"] == "Test renamed" and renamed["laundry_every"] == 3
    assert renamed["days"] == made["days"]
    assert cleared["laundry_every"] is None and cleared["name"] == "Test renamed"
    assert set_again["laundry_every"] == 5


async def test_patch_validates_the_merged_result(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        url = f"{URL}/{made['id']}"
        # dates alone: the stored days no longer match
        moved = await client.patch(url, json={"ends_on": "2027-03-05"})
        assert moved.status_code == 422
        # dates and days together
        both = await client.patch(
            url,
            json={
                "starts_on": "2027-04-01",
                "ends_on": "2027-04-02",
                "days": days_for("2027-04-01", 2),
            },
        )
        assert both.status_code == 200, both.text
        assert both.json()["day_count"] == 2
        # days alone against the stored dates
        bad = await client.patch(url, json={"days": days_for("2027-04-01", 3)})
        assert bad.status_code == 422
        ends_early = await client.patch(
            url, json={"starts_on": "2027-05-01", "days": days_for("2027-05-01", 1)}
        )
        assert ends_early.status_code == 422
        assert ends_early.json()["detail"] == "A trip cannot end before it starts"
        kept = (await client.get(url)).json()
    assert kept["starts_on"] == "2027-04-01" and kept["day_count"] == 2


@pytest.mark.parametrize("field", ["name", "days", "starts_on", "ends_on"])
async def test_patch_null_is_refused_for_required_fields(sessionmaker_for_test, field):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        response = await client.patch(f"{URL}/{made['id']}", json={field: None})
    assert response.status_code == 422
    assert response.json()["detail"] == f"A trip's {field} cannot be cleared"


async def test_patch_validates_each_field(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        url = f"{URL}/{made['id']}"
        name = await client.patch(url, json={"name": " "})
        laundry = await client.patch(url, json={"laundry_every": 99})
    assert name.json()["detail"] == "A trip's name is 1 to 80 characters"
    assert laundry.json()["detail"] == "Laundry every is empty or 1 to 31 days"


async def test_patch_keeps_the_plan_and_the_read_says_stale(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, laundry_every=3)
        trip_id = uuid.UUID(made["id"])
        stored = {
            "laundry_every": 3,
            "days": days_for("2027-03-01", 3),
            "capsule": [],
        }
        async with sessionmaker_for_test() as session:
            row = await session.get(ClosetTrip, trip_id)
            assert row is not None
            row.plan = stored
            row.swaps = {"2027-03-01": {}}
            row.checked = []
            await session.commit()
        same = (await client.patch(f"{URL}/{trip_id}", json={"name": "Test b"})).json()
        assert same["planned"] is True and same["stale"] is False
        other = (
            await client.patch(f"{URL}/{trip_id}", json={"laundry_every": 4})
        ).json()
        assert other["planned"] is True and other["stale"] is True
        listed = (await client.get(URL)).json()[0]
        assert listed["planned"] is True and listed["stale"] is True
    async with sessionmaker_for_test() as session:
        row = await session.get(ClosetTrip, trip_id)
        assert row is not None
        assert row.plan == stored and row.swaps == {"2027-03-01": {}}


def _trip(days, laundry_every=None, plan=None) -> ClosetTrip:
    return ClosetTrip(days=days, laundry_every=laundry_every, plan=plan)


@pytest.mark.filterwarnings("ignore::pytest.PytestWarning")
def test_is_stale_compares_days_and_laundry_field_by_field():
    days = days_for("2027-03-01", 2)
    assert is_stale(_trip(days)) is False
    plan = {"laundry_every": 2, "days": [{**d, "outfit": {}, "gaps": []} for d in days]}
    assert is_stale(_trip(days, 2, plan)) is False
    assert is_stale(_trip(days, None, plan)) is True
    moved = [{**days[0], "high": 71}, days[1]]
    assert is_stale(_trip(moved, 2, plan)) is True
    assert is_stale(_trip(days[:1], 2, plan)) is True
    other_occasion = [{**days[0], "occasion": "office"}, days[1]]
    assert is_stale(_trip(other_occasion, 2, plan)) is True
    assert is_stale(_trip(days, 2, {**plan, "laundry_every": None})) is True


# --- delete and 404 --------------------------------------------------------------


async def test_delete_removes_the_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        gone = await client.delete(f"{URL}/{made['id']}")
        again = await client.get(f"{URL}/{made['id']}")
    assert gone.status_code == 204 and gone.content == b""
    assert again.status_code == 404
    async with sessionmaker_for_test() as session:
        assert (await session.scalars(select(ClosetTrip))).all() == []


async def test_get_patch_and_delete_404_for_an_unknown_trip(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gone = f"{URL}/{uuid.uuid4()}"
        answers = [
            await client.get(gone),
            await client.patch(gone, json={"name": "x"}),
            await client.delete(gone),
        ]
    assert [a.status_code for a in answers] == [404, 404, 404]
    assert {a.json()["detail"] for a in answers} == {"No such trip"}


async def test_a_malformed_id_is_a_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.get(f"{URL}/1")).status_code == 422


# --- locking ---------------------------------------------------------------------


async def test_patch_and_delete_read_the_trip_for_update(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        seen, stop = record(sessionmaker_for_test)
        try:
            await client.patch(f"{URL}/{made['id']}", json={"name": "Test again"})
            await client.delete(f"{URL}/{made['id']}")
        finally:
            stop()
    reads = [
        s for s in seen if "FROM closet_trips" in s and s.lstrip().startswith("SELECT")
    ]
    assert len([s for s in reads if "FOR UPDATE" in s]) == 2


async def test_two_patches_at_once_both_land(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client)
        url = f"{URL}/{made['id']}"
        first, second = await asyncio.gather(
            client.patch(url, json={"name": "Test one"}),
            client.patch(url, json={"laundry_every": 2}),
        )
        final = (await client.get(url)).json()
    assert first.status_code == 200 and second.status_code == 200
    # The row lock serialises them: neither write is lost.
    assert final["name"] == "Test one" and final["laundry_every"] == 2
