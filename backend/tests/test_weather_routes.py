"""The forecast job (weather_routes.py): `POST /api/weather/refresh`.

The recorded NWS answers are in fixtures/nws_points.json and nws_hourly.json
(9 to 15 November 2026).
"""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import func, select, text
from starlette.middleware.sessions import SessionMiddleware

import weather
import weather_routes
from models import ClosetSetting, WeatherHour, WeatherSnapshot
from weather_routes import STATUS_KEY, WeatherDeps, install

pytestmark = pytest.mark.asyncio

FIXTURES = Path(__file__).parent / "fixtures"
POINTS = json.loads((FIXTURES / "nws_points.json").read_text())
HOURLY = json.loads((FIXTURES / "nws_hourly.json").read_text())
# An instant inside the recorded forecast (9 to 15 November 2026), so the job's
# two-day drop keeps every recorded hour.
RECORDED_WEEK = datetime(2026, 11, 11, 12, 0, tzinfo=UTC)


def nws(status=200, calls=None):
    """A client factory answering /points, then the hourly forecast."""

    def handler(request):
        if calls is not None:
            calls.append(request)
        if status != 200:
            return httpx2.Response(status, text="no")
        if "/points/" in str(request.url):
            return httpx2.Response(200, json=POINTS)
        return httpx2.Response(200, json=HOURLY)

    return lambda: httpx2.AsyncClient(transport=httpx2.MockTransport(handler))


@asynccontextmanager
async def client_for(factory, *, http=None, lock=None, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    install(
        app,
        WeatherDeps(http_client=http or nws(), lock=lock or asyncio.Lock()),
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


async def _setting(factory, key):
    async with factory() as session:
        row = await session.get(ClosetSetting, key)
        return None if row is None else row.value


# --- the weather job ----------------------------------------------------------


class _FrozenDatetime(datetime):
    """`datetime` whose `now()` is a fixed instant inside the recording's week."""

    @classmethod
    def now(cls, tz=None):
        return RECORDED_WEEK if tz is None else RECORDED_WEEK.astimezone(tz)


async def test_refresh_upserts_the_hours_and_records_the_run(
    sessionmaker_for_test, monkeypatch
):
    # The job drops hours more than two days before now, and the recording ends
    # on 15 November 2026, so on the real clock this test fails for good two
    # days after that. Freeze the job's clock inside the recorded week.
    monkeypatch.setattr(weather_routes, "datetime", _FrozenDatetime)
    calls = []
    async with client_for(sessionmaker_for_test, http=nws(calls=calls)) as client:
        first = await client.post("/api/weather/refresh")
        second = await client.post("/api/weather/refresh")
    assert first.status_code == 200, first.text
    body = first.json()
    periods = len(HOURLY["properties"]["periods"])
    assert body["state"] == "ok" and body["hours"] == periods
    assert body["gridpoint"].startswith(POINTS["properties"]["gridId"] + "/")
    assert second.status_code == 200
    assert len(calls) == 4  # points + hourly, twice
    async with sessionmaker_for_test() as session:
        count = await session.scalar(select(func.count()).select_from(WeatherHour))
    # The recording is days old, so its earliest hours may already be dropped;
    # the second run upserted rather than duplicating.
    assert 0 < count <= periods
    stored = await _setting(sessionmaker_for_test, STATUS_KEY)
    assert stored is not None
    assert stored["state"] == "ok"


async def test_refresh_drops_hours_more_than_two_days_old(sessionmaker_for_test):
    old = datetime.now(UTC) - timedelta(days=3)
    async with sessionmaker_for_test() as session:
        session.add(
            WeatherHour(
                gridpoint="BOU/1,1",
                starts_at=old,
                temp_f=50,
                precip_pct=0,
                wind_mph=1,
                short="x",
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/weather/refresh")
    async with sessionmaker_for_test() as session:
        left = await session.scalar(
            select(func.count())
            .select_from(WeatherHour)
            .where(WeatherHour.gridpoint == "BOU/1,1")
        )
    assert left == 0


async def test_a_failed_refresh_is_a_502_and_recorded(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, http=nws(status=503)) as client:
        response = await client.post("/api/weather/refresh")
    assert response.status_code == 502
    status = await _setting(sessionmaker_for_test, STATUS_KEY)
    assert status is not None
    assert status["state"] == "failed"
    assert "503" in status["note"]


async def test_a_second_refresh_while_one_runs_is_a_409(sessionmaker_for_test):
    lock = asyncio.Lock()
    await lock.acquire()
    try:
        async with client_for(sessionmaker_for_test, lock=lock) as client:
            response = await client.post("/api/weather/refresh")
    finally:
        lock.release()
    assert response.status_code == 409


async def test_the_route_needs_the_admin(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        response = await client.post("/api/weather/refresh")
    assert response.status_code == 401


# --- the forecast history (#826) ----------------------------------------------


async def _snapshots(factory):
    async with factory() as session:
        return list(
            (
                await session.scalars(
                    select(WeatherSnapshot).order_by(WeatherSnapshot.fetched_at)
                )
            ).all()
        )


async def test_a_run_records_one_snapshot_with_every_hour(
    sessionmaker_for_test, monkeypatch
):
    monkeypatch.setattr(weather_routes, "datetime", _FrozenDatetime)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/weather/refresh")
    body = response.json()
    snapshots = await _snapshots(sessionmaker_for_test)
    assert len(snapshots) == 1
    snapshot = snapshots[0]
    assert snapshot.gridpoint == body["gridpoint"]
    assert len(snapshot.hours) == body["hours"]
    assert set(snapshot.hours[0]) == {
        "starts_at",
        "temp_f",
        "precip_pct",
        "wind_mph",
        "short",
    }
    assert datetime.fromisoformat(snapshot.hours[0]["starts_at"]).tzinfo is not None
    assert snapshot.fetched_at is not None


async def test_old_snapshots_are_pruned_at_21_days(sessionmaker_for_test):
    now = datetime.now(UTC)
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                WeatherSnapshot(
                    gridpoint="BOU/1,1", fetched_at=now - timedelta(days=22), hours=[]
                ),
                WeatherSnapshot(
                    gridpoint="BOU/1,2", fetched_at=now - timedelta(days=20), hours=[]
                ),
            ]
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/weather/refresh")
    kept = {s.gridpoint for s in await _snapshots(sessionmaker_for_test)}
    assert "BOU/1,1" not in kept
    assert "BOU/1,2" in kept
    assert len(kept) == 2  # the 20-day-old row and this run's


async def test_a_failing_snapshot_keeps_the_upsert_and_the_summary(
    sessionmaker_for_test, monkeypatch
):
    monkeypatch.setattr(weather_routes, "datetime", _FrozenDatetime)

    def boom(*args, **kwargs):
        raise RuntimeError("snapshot broke")

    monkeypatch.setattr(weather_routes, "WeatherSnapshot", boom)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/weather/refresh")
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "ok"
    async with sessionmaker_for_test() as session:
        hours = await session.scalar(select(func.count()).select_from(WeatherHour))
    assert hours and hours > 0
    assert await _snapshots(sessionmaker_for_test) == []
    stored = await _setting(sessionmaker_for_test, STATUS_KEY)
    assert stored is not None and stored["state"] == "ok"


async def test_a_database_error_in_the_savepoint_keeps_the_fetch(
    sessionmaker_for_test, monkeypatch
):
    """A real server-side error (division by zero) after the snapshot insert
    flushes: the savepoint rolls the snapshot back, nothing else."""
    monkeypatch.setattr(weather_routes, "datetime", _FrozenDatetime)
    real_delete = weather_routes.delete

    class _Boom:
        def where(self, *args):
            return text("SELECT 1/0")

    def delete(table):
        return _Boom() if table is WeatherSnapshot else real_delete(table)

    monkeypatch.setattr(weather_routes, "delete", delete)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/weather/refresh")
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "ok"
    async with sessionmaker_for_test() as session:
        hours = await session.scalar(select(func.count()).select_from(WeatherHour))
    assert hours and hours > 0
    assert await _snapshots(sessionmaker_for_test) == []
    stored = await _setting(sessionmaker_for_test, STATUS_KEY)
    assert stored is not None and stored["state"] == "ok"


async def test_an_empty_fetch_records_no_snapshot(sessionmaker_for_test, monkeypatch):
    monkeypatch.setattr(weather, "parse_periods", lambda payload: [])
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/weather/refresh")
    assert response.json()["state"] == "empty"
    assert await _snapshots(sessionmaker_for_test) == []


async def test_a_failed_fetch_records_no_snapshot(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, http=nws(status=503)) as client:
        response = await client.post("/api/weather/refresh")
    assert response.status_code == 502
    assert await _snapshots(sessionmaker_for_test) == []
