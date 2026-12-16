"""Per-day override routes: `GET /days`, `PUT /days/{day}` and `DELETE /days/{day}`."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from fastapi import Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.today.base import DAYS_RANGE_MAX, _unprocessable
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.reading import _check_override_day, _day_out, effective, load_override
from closet.today.schemas import DayIn, DayOut, DayPutOut
from closet.wardrobe.base import OCCASIONS
from closet.wardrobe.profile_rules import load_profile, profile_out
from core.deps import require_lock
from models import ClosetDayOverride, OutfitPlan, OutfitPlanState

router = new_router()


@router.get("/days", response_model=list[DayOut])
async def list_days(
    from_: date = Query(alias="from"),
    to: date = Query(),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    """Each date from `from` to `to` (at most 31) with its effective
    occasion and bike, and the override behind them, if any."""
    if to < from_:
        raise _unprocessable("to is before from")
    if (to - from_).days + 1 > DAYS_RANGE_MAX:
        raise _unprocessable(f"ask for at most {DAYS_RANGE_MAX} days")
    profile = profile_out(await load_profile(session))
    rows = {
        r.day: r
        for r in await session.scalars(
            select(ClosetDayOverride).where(ClosetDayOverride.day.between(from_, to))
        )
    }
    return [
        _day_out(profile, d, rows.get(d))
        for d in (from_ + timedelta(days=i) for i in range((to - from_).days + 1))
    ]


async def _set_override(
    deps: TodayDeps,
    session: AsyncSession,
    day: date,
    occasion: str | None,
    bike: bool | None,
) -> tuple[ClosetDayOverride | None, bool]:
    """Replace the day's whole override (both None clears it). When that
    moves the day's effective row, a pinned row under the old key is
    unpinned (True) and a worn one refuses the change (409).

    409 while the planner holds `job_lock` (#1027). Both locks come before
    any database work (#965): `wore_lock(day)` first, so Wore this cannot
    pick the day's row by the override this replaces, then `job_lock`, so
    no plan reads the override mid-change. `job_lock` is never held while
    waiting for a wore, so a waiting override does not 409 the planner."""
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.wore_lock(day):
        require_lock(deps.lock, detail="Planning is already running")
        async with deps.lock:
            return await _replace_override(session, day, occasion, bike)


async def _replace_override(
    session: AsyncSession, day: date, occasion: str | None, bike: bool | None
) -> tuple[ClosetDayOverride | None, bool]:
    """`_set_override`'s body, under its locks; the old row is read
    `FOR UPDATE`, so a wore that committed first is seen."""
    profile = profile_out(await load_profile(session))
    row = await load_override(session, day)
    old_key = effective(profile, row, day)
    new_row = (
        None
        if occasion is None and bike is None
        else ClosetDayOverride(day=day, occasion=occasion, bike=bike)
    )
    unpinned = False
    if effective(profile, new_row, day) != old_key:
        old = await session.get(
            OutfitPlan,
            (day, *old_key),
            with_for_update=True,
            populate_existing=True,
        )
        if old is not None and old.state == OutfitPlanState.WORN:
            raise HTTPException(status_code=409, detail="This day is already worn")
        if old is not None and old.state == OutfitPlanState.PINNED:
            old.state = OutfitPlanState.PROJECTED
            unpinned = True
    if new_row is None:
        if row is not None:
            await session.delete(row)
    elif row is None:
        session.add(new_row)
        row = new_row
    else:
        row.occasion, row.bike = occasion, bike
    await session.commit()
    return (None if new_row is None else row), unpinned


@router.put("/days/{day}", response_model=DayPutOut)
async def put_day(
    day: date,
    body: DayIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Set the day's occasion and/or bike over the weekly pattern,
    replacing the whole override. Both null clears it. Changing the day's
    effective row unpins a pinned plan under the old one (`unpinned`).
    409 while the planner holds `job_lock` or when the old row was worn."""
    _check_override_day(deps, day)
    if body.occasion is not None and body.occasion not in OCCASIONS:
        raise _unprocessable(f"{body.occasion} is not an occasion")
    row, unpinned = await _set_override(deps, session, day, body.occasion, body.bike)
    profile = profile_out(await load_profile(session))
    return {**_day_out(profile, day, row), "unpinned": unpinned}


@router.delete("/days/{day}", status_code=204, response_model=None)
async def delete_day(
    day: date,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> Response:
    """Clear the override; unpins and refuses like PUT (no body to say so),
    and is 409 while the planner holds `job_lock`."""
    _check_override_day(deps, day)
    await _set_override(deps, session, day, None, None)
    return Response(status_code=204)
