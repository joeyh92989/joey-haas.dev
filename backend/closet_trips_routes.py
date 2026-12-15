"""Saved trips: list, read, create, edit and delete (#846, epic #814).

A trip is the dates and per-day inputs the owner types, kept in
`closet_trips` (migration 0046). Design:
docs/planning/2026-12-14-closet-saved-trips-design.md. Admin only, like the
rest of `/api/closet`. Every write reads the trip row `FOR UPDATE`
(`populate_existing`), so two phones editing one trip serialise. Garments are
referenced by id inside JSON, never by foreign key.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from closet import OCCASIONS
from closet_trips_schemas import TripIn, TripOut, TripPatch, TripSummary
from items import require_admin
from models import ClosetTrip

MAX_NAME = 80
MAX_DAYS = 31
MIN_F, MAX_F = -60, 130
NO_SUCH_TRIP = "No such trip"
DAY_KEYS = ("day", "occasion", "low", "high")


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


# --- validation ------------------------------------------------------------------


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def clean_name(value: Any) -> str:
    if not isinstance(value, str):
        raise _unprocessable("A trip needs a name")
    name = value.strip()
    if not name or len(name) > MAX_NAME:
        raise _unprocessable(f"A trip's name is 1 to {MAX_NAME} characters")
    return name


def clean_date(value: Any, label: str) -> date:
    if value is None:
        raise _unprocessable(f"A trip needs {label}")
    if isinstance(value, str) and len(value) == 10:
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    raise _unprocessable(f"The {label} is a date like 2026-01-31")


def clean_laundry(value: Any) -> int | None:
    if value is None:
        return None
    if not _is_int(value) or not 1 <= value <= MAX_DAYS:
        raise _unprocessable(f"Laundry every is empty or 1 to {MAX_DAYS} days")
    return value


def clean_days(
    raw: list[dict[str, Any]] | None, starts_on: date, ends_on: date
) -> list[dict[str, Any]]:
    """The stored `days` (ISO dates): one entry per date from `starts_on` to
    `ends_on`, in order, each with a known occasion and whole-degree F range."""
    if raw is None:
        raise _unprocessable("A trip needs its days")
    span = (ends_on - starts_on).days + 1
    if span > MAX_DAYS:
        raise _unprocessable(f"A trip is at most {MAX_DAYS} days")
    expected = [starts_on + timedelta(days=n) for n in range(span)]
    given = [entry.get("day") for entry in raw]
    if given != [d.isoformat() for d in expected]:
        raise _unprocessable(
            "Give one entry per date, from the start to the end, in order"
        )
    out: list[dict[str, Any]] = []
    for entry in raw:
        iso = entry["day"]
        if entry.get("occasion") not in OCCASIONS:
            raise _unprocessable(
                f"The occasion for {iso} is one of {', '.join(OCCASIONS)}"
            )
        low: Any = entry.get("low")
        high: Any = entry.get("high")
        if not (
            _is_int(low)
            and _is_int(high)
            and MIN_F <= low <= MAX_F
            and MIN_F <= high <= MAX_F
        ):
            raise _unprocessable(
                f"The temperatures for {iso} are whole degrees F, {MIN_F} to {MAX_F}"
            )
        if low > high:
            raise _unprocessable(f"The low for {iso} is above the high")
        out.append(
            {"day": iso, "occasion": entry["occasion"], "low": low, "high": high}
        )
    return out


def validate(
    name: Any, starts_on: Any, ends_on: Any, days: Any, laundry_every: Any
) -> dict[str, Any]:
    """The column values for a whole trip, or a 422. `days` are dicts."""
    clean = clean_name(name)
    start = clean_date(starts_on, "start date")
    end = clean_date(ends_on, "end date")
    if end < start:
        raise _unprocessable("A trip cannot end before it starts")
    return {
        "name": clean,
        "starts_on": start,
        "ends_on": end,
        "days": clean_days(days, start, end),
        "laundry_every": clean_laundry(laundry_every),
    }


# --- read --------------------------------------------------------------------------


def is_stale(trip: ClosetTrip) -> bool:
    """The stored plan was made from other days or laundry interval than the
    trip holds now (compared field by field). No plan is never stale."""
    plan = trip.plan
    if not plan:
        return False
    if plan.get("laundry_every") != trip.laundry_every:
        return True
    made = [
        {key: entry.get(key) for key in DAY_KEYS} for entry in plan.get("days") or []
    ]
    return made != [{key: entry.get(key) for key in DAY_KEYS} for entry in trip.days]


def read_summary(trip: ClosetTrip) -> dict[str, Any]:
    return {
        "id": trip.id,
        "name": trip.name,
        "starts_on": trip.starts_on,
        "ends_on": trip.ends_on,
        "laundry_every": trip.laundry_every,
        "created_at": trip.created_at,
        "day_count": len(trip.days),
        "planned": trip.plan is not None,
        "stale": is_stale(trip),
        # Filled from the plan by the plan route (a later task).
        "packed_count": 0,
        "checked_count": 0,
        "gap_count": 0,
    }


def read_trip(trip: ClosetTrip) -> dict[str, Any]:
    """The `TripOut` body. Packing and day plans stay empty until planned."""
    return {
        **read_summary(trip),
        "days": [{key: entry[key] for key in DAY_KEYS} for entry in trip.days],
        "packing": [],
        "day_plans": [],
    }


# --- router ------------------------------------------------------------------------


def create_closet_trips_router(
    factory: async_sessionmaker[AsyncSession],
) -> APIRouter:
    router = APIRouter(
        prefix="/api/closet",
        tags=["closet"],
        dependencies=[Depends(require_admin)],
    )

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    async def locked(session: AsyncSession, trip_id: uuid.UUID) -> ClosetTrip:
        trip = await session.scalar(
            select(ClosetTrip)
            .where(ClosetTrip.id == trip_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if trip is None:
            raise HTTPException(status_code=404, detail=NO_SUCH_TRIP)
        return trip

    @router.get("/trips", response_model=list[TripSummary])
    async def list_trips(
        session: AsyncSession = Depends(get_session),
    ) -> list[dict[str, Any]]:
        rows = await session.scalars(
            select(ClosetTrip).order_by(
                ClosetTrip.starts_on.desc(), ClosetTrip.created_at.desc(), ClosetTrip.id
            )
        )
        return [read_summary(trip) for trip in rows]

    @router.post("/trips", response_model=TripOut, status_code=201)
    async def create_trip(
        fields: TripIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        values = validate(
            fields.name,
            fields.starts_on,
            fields.ends_on,
            None if fields.days is None else [d.model_dump() for d in fields.days],
            fields.laundry_every,
        )
        trip = ClosetTrip(id=uuid.uuid4(), swaps={}, checked=[], **values)
        session.add(trip)
        await session.commit()
        await session.refresh(trip)
        return read_trip(trip)

    @router.get("/trips/{trip_id}", response_model=TripOut)
    async def get_trip(
        trip_id: uuid.UUID, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        trip = await session.get(ClosetTrip, trip_id)
        if trip is None:
            raise HTTPException(status_code=404, detail=NO_SUCH_TRIP)
        return read_trip(trip)

    @router.patch("/trips/{trip_id}", response_model=TripOut)
    async def patch_trip(
        trip_id: uuid.UUID,
        fields: TripPatch,
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, Any]:
        given = fields.model_fields_set
        for required in ("name", "days", "starts_on", "ends_on"):
            if required in given and getattr(fields, required) is None:
                raise _unprocessable(f"A trip's {required} cannot be cleared")
        trip = await locked(session, trip_id)
        values = validate(
            fields.name if "name" in given else trip.name,
            fields.starts_on if "starts_on" in given else trip.starts_on.isoformat(),
            fields.ends_on if "ends_on" in given else trip.ends_on.isoformat(),
            [d.model_dump() for d in fields.days or []]
            if "days" in given
            else trip.days,
            fields.laundry_every if "laundry_every" in given else trip.laundry_every,
        )
        for column, value in values.items():
            setattr(trip, column, value)
        await session.commit()
        await session.refresh(trip)
        return read_trip(trip)

    @router.delete("/trips/{trip_id}", status_code=204, response_model=None)
    async def delete_trip(
        trip_id: uuid.UUID, session: AsyncSession = Depends(get_session)
    ) -> Response:
        trip = await locked(session, trip_id)
        await session.delete(trip)
        await session.commit()
        return Response(status_code=204)

    return router
