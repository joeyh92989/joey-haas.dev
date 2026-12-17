"""The forecast job: `POST /api/weather/refresh`.

nightly.yml calls it through `core.auth.JOB_ROUTES`. It reads NWS's hourly
forecast for downtown, upserts it into `weather_hours` by
`(gridpoint, starts_at)`, drops hours more than two days old, and stores a
summary in `closet_settings["weather.last_run"]`, which
`GET /api/closet/status` reads for the Jobs page. It is the only code that
reaches NWS; the Closet's Today reads the table (`weather.hours_for_day`).

Each successful fetch with hours is also recorded whole in
`weather_snapshots` (#826), and snapshots older than `SNAPSHOT_KEEP` are
pruned in the same run. That is best effort, in a savepoint after the upsert:
an error is logged and rolled back to the savepoint, so the upsert, the status
write and the commit are unaffected (a missing night shows as a gap in the
replay).

A failed fetch answers 502 and keeps the last forecast. A second call while
one runs is a 409. Admin only, at the router.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx2
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import delete, func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

import weather
from core.auth import require_admin
from core.deps import get_session, put_setting, require_lock, state_of
from models import ClosetSetting, WeatherHour, WeatherSnapshot

logger = logging.getLogger(__name__)

STATUS_KEY = "weather.last_run"
KEEP_PAST = timedelta(days=2)
SNAPSHOT_KEEP = timedelta(days=21)


class WeatherRunOut(BaseModel):
    """`POST /weather/refresh`: the summary it also stores."""

    at: str
    state: str
    gridpoint: str
    hours: int


@dataclass
class WeatherDeps:
    """What the weather router needs beyond the session factory: the builder
    of the client NWS is read with (main.py passes the catalogue's: NWS asks
    every caller for an identifying User-Agent) and the lock a run holds."""

    http_client: Callable[[], httpx2.AsyncClient] = httpx2.AsyncClient
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


router = APIRouter(
    prefix="/api/weather",
    tags=["weather"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> WeatherDeps:
    return state_of(request, "weather", "weather_routes.install(app, ...)")


def install(app: FastAPI, deps: WeatherDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.weather = deps
    app.include_router(router)


async def _put(session: AsyncSession, value: Any) -> None:
    await put_setting(session, ClosetSetting, STATUS_KEY, value)


async def run(session: AsyncSession, deps: WeatherDeps) -> dict[str, Any]:
    now = datetime.now(UTC)
    try:
        async with deps.http_client() as client:
            gridpoint, payload = await weather.fetch_hourly(client)
    except weather.WeatherError as error:
        logger.warning("weather: %s", error)
        summary = {"at": now.isoformat(), "state": "failed", "note": str(error)}
        await _put(session, summary)
        await session.commit()
        raise HTTPException(status_code=502, detail=str(error)) from error

    hours = weather.parse_periods(payload)
    if hours:
        rows = [
            {
                "gridpoint": gridpoint,
                "starts_at": h.starts_at,
                "temp_f": h.temp_f,
                "precip_pct": h.precip_pct,
                "wind_mph": h.wind_mph,
                "short": h.short,
            }
            for h in hours
        ]
        statement = insert(WeatherHour).values(rows)
        await session.execute(
            statement.on_conflict_do_update(
                index_elements=[WeatherHour.gridpoint, WeatherHour.starts_at],
                set_={
                    "temp_f": statement.excluded.temp_f,
                    "precip_pct": statement.excluded.precip_pct,
                    "wind_mph": statement.excluded.wind_mph,
                    "short": statement.excluded.short,
                    "fetched_at": func.now(),
                },
            )
        )
    await session.execute(
        delete(WeatherHour).where(WeatherHour.starts_at < now - KEEP_PAST)
    )
    if hours:
        try:
            async with session.begin_nested():
                session.add(
                    WeatherSnapshot(
                        gridpoint=gridpoint,
                        hours=[
                            {
                                "starts_at": h.starts_at.isoformat(),
                                "temp_f": h.temp_f,
                                "precip_pct": h.precip_pct,
                                "wind_mph": h.wind_mph,
                                "short": h.short,
                            }
                            for h in hours
                        ],
                    )
                )
                await session.execute(
                    delete(WeatherSnapshot).where(
                        WeatherSnapshot.fetched_at < now - SNAPSHOT_KEEP
                    )
                )
        except Exception:
            logger.warning("weather: could not record the snapshot", exc_info=True)
    summary = {
        "at": now.isoformat(),
        "state": "ok" if hours else "empty",
        "gridpoint": gridpoint,
        "hours": len(hours),
    }
    await _put(session, summary)
    await session.commit()
    logger.info("weather: %s", summary)
    return summary


@router.post("/refresh", response_model=WeatherRunOut)
async def refresh_weather(
    session: AsyncSession = Depends(get_session),
    deps: WeatherDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The nightly job. A second call while one runs is a 409."""
    require_lock(deps.lock, detail="A refresh is already running")
    async with deps.lock:
        return await run(session, deps)
