"""Today's reads and re-plan: `GET /today`, `GET /week`, `GET /whatif` and `POST
/plan`.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any, cast

from fastapi import Depends, Query
from sqlalchemy import delete, select
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

import weather
from closet import domain as closet
from closet import rank as closet_rank
from closet.schemas import TodayOut
from closet.today.base import (
    LAUNDRY_UNPINNED_NOTE,
    OVERRIDE_DAYS_AHEAD,
    QUEUE_STRIKES,
    UNPINNED_NOTE,
    WEEK_READ_AHEAD,
    WEEK_READ_BACK,
    WHATIF_AHEAD,
    WHATIF_TEMP_MAX,
    WHATIF_TEMP_MIN,
    _unprocessable,
    week_span,
)
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.facts import (
    active_ids,
    answer,
    kept_lock,
    names_in_hamper,
    names_inactive,
    names_turned_down,
    read_row,
    restamp_images,
    week_facts,
    worn_tiles_for,
)
from closet.today.plan import _occasion, make_plan, store
from closet.today.reading import (
    _day_out,
    _weather_out,
    defaults_for,
    effective,
    load_override,
    require_active,
    stored,
)
from closet.today.schemas import PlanIn, WeekReadOut, WhatIfOut
from closet.wardrobe.profile_rules import load_profile, profile_out
from models import (
    ClosetDayOverride,
    GarmentCategory,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanState,
    OutfitSource,
)

router = new_router()


@router.get("/today", response_model=TodayOut)
async def get_today(
    occasion: str | None = None,
    bike: bool | None = None,
    stored_only: bool = False,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Today's stored plan for the occasion and bike (the day's defaults
    when not given), or a plan made now and stored."""
    day = deps.today()
    default_occasion, default_bike = effective(
        profile_out(await load_profile(session)),
        await load_override(session, day),
        day,
    )
    occasion = _occasion(occasion, default_occasion)
    bike = default_bike if bike is None else bike
    row = await session.get(OutfitPlan, (day, occasion, bike))
    plan = dict(row.body) if row is not None else None
    kept = row is not None and row.state != OutfitPlanState.PROJECTED
    # A worn row is the day's record and a pinned one is the owner's
    # choice: both are served as they are, never re-planned or deleted
    # here. The exception is a pinned plan naming a garment since deleted
    # or no longer active, which is unpinned and planned again (#557).
    pinned = row is not None and row.state == OutfitPlanState.PINNED
    unpinned = pinned and plan is not None and await names_inactive(session, plan)
    # A pinned plan naming a piece now in the wash is unpinned the same
    # way, with its own note (#829).
    washing = (
        pinned
        and plan is not None
        and not unpinned
        and await names_in_hamper(session, plan, lead_only=True)
    )
    unpinned = unpinned or washing
    if kept and not unpinned:
        return await answer(session, day, plan, False)
    # A plan naming a garment since deleted, packed, listed or gone, or
    # turned down for today (#551), is stale: plan again for the same
    # occasion and bike it was stored under.
    lock_id = None
    stale = plan is not None and (
        unpinned
        or await names_inactive(session, plan)
        or (not pinned and await names_in_hamper(session, plan))
        or await names_turned_down(session, plan, day, occasion)
    )
    if stale:
        lock_id = None if plan is None else await kept_lock(session, plan)
        plan = None
        if stored_only:  # never shown stale, never planned here
            return await answer(session, day, None, False)
    elif plan is not None or stored_only:
        return await answer(session, day, plan, False)
    plan = await make_plan(deps, session, day, occasion, bike, lock_id=lock_id)
    if plan["lead"] is not None:
        if unpinned:
            plan["notes"] = [LAUNDRY_UNPINNED_NOTE if washing else UNPINNED_NOTE]
        # This read plans a projected row. `auto` leaves a pinned or worn
        # row made during the model call as it is. An unpin cannot use
        # `auto` (it replaces its own pin), so `skip_worn` spares a row
        # that went worn meanwhile (#1123). Either way the surviving row
        # is read again and served.
        if not await store(deps, session, plan, auto=not unpinned, skip_worn=unpinned):
            current = await session.get(
                OutfitPlan, (day, occasion, bike), populate_existing=True
            )
            if current is not None:
                return await answer(session, day, dict(current.body), False)
    elif stale:
        # No new lead: drop the stale row so later reads (and stored_only)
        # don't recheck it and agree there is no plan. One guarded DELETE:
        # a projected row, plus a pinned one when this read unpinned it
        # (a pinned row with a dead piece is unpinned first). A row worn
        # during the plan is never deleted (#1123): if nothing was
        # deleted, a row that is still there (worn, or pinned meanwhile)
        # is served as the `kept` branch would.
        states = [OutfitPlanState.PROJECTED]
        if unpinned:
            states.append(OutfitPlanState.PINNED)
        gone = await session.execute(
            delete(OutfitPlan).where(
                OutfitPlan.day == day,
                OutfitPlan.occasion == occasion,
                OutfitPlan.bike == bike,
                OutfitPlan.state.in_(states),
            )
        )
        await session.commit()
        if cast(CursorResult[Any], gone).rowcount == 0:
            current = await session.get(
                OutfitPlan, (day, occasion, bike), populate_existing=True
            )
            if current is not None:
                return await answer(session, day, dict(current.body), False)
    return await answer(session, day, plan, True)


@router.get("/week", response_model=WeekReadOut)
async def read_week(
    day: date | None = None,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The week holding `day` (default today), stored plans only: it plans,
    stores, deletes and commits nothing and takes no `job_lock`."""
    now = deps.today()
    day = now if day is None else day
    if (
        not now - timedelta(days=WEEK_READ_BACK)
        <= day
        <= now + timedelta(days=WEEK_READ_AHEAD)
    ):
        raise _unprocessable(
            f"day must be from {WEEK_READ_BACK} days back to "
            f"{WEEK_READ_AHEAD} days ahead"
        )
    profile = profile_out(await load_profile(session))
    start = week_span(day, profile["plan_day"])
    last = start + timedelta(days=6)
    overrides = {
        r.day: r
        for r in await session.scalars(
            select(ClosetDayOverride).where(ClosetDayOverride.day.between(start, last))
        )
    }
    hours = await weather.hours_for_day(session, start, last)
    stored_rows = {
        (r.day, r.occasion, r.bike): r
        for r in await session.scalars(
            select(OutfitPlan).where(OutfitPlan.day.between(start, last))
        )
    }
    days = []
    keyed = []
    for d in (start + timedelta(days=i) for i in range(7)):
        override = overrides.get(d)
        occasion, bike = effective(profile, override, d)
        keyed.append(
            (d, override, occasion, bike, stored_rows.get((d, occasion, bike)))
        )
    facts = await week_facts(session, [k[4] for k in keyed], start, last)
    worn = await worn_tiles_for(session, [k[4] for k in keyed])
    plans = await restamp_images(
        session, [None if k[4] is None else dict(k[4].body) for k in keyed]
    )
    for (d, override, occasion, bike, row), tiles, plan in zip(
        keyed, worn, plans, strict=True
    ):
        usual_occasion, usual_bike = defaults_for(profile, d)
        days.append(
            {
                **_day_out(profile, d, override),
                "usual": {"occasion": usual_occasion, "bike": usual_bike},
                **await read_row(session, row, d, occasion, facts),
                "plan": plan,
                "worn": tiles,
                "weather": _weather_out(closet.read_weather(hours, d), bike, d),
            }
        )
    return {
        "today": now,
        "start": start,
        "edit_until": now + timedelta(days=OVERRIDE_DAYS_AHEAD),
        "plan_budget": profile["plan_budget"],
        "queue_strikes": QUEUE_STRIKES,
        "days": days,
    }


@router.get("/whatif", response_model=WhatIfOut)
async def whatif(
    day: date | None = None,
    occasion: str | None = None,
    bike: bool | None = None,
    low: int | None = Query(default=None, ge=WHATIF_TEMP_MIN, le=WHATIF_TEMP_MAX),
    high: int | None = Query(default=None, ge=WHATIF_TEMP_MIN, le=WHATIF_TEMP_MAX),
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """What the rules would pick for `day`, `occasion`, `bike` and, when
    both `low` and `high` are given, those temperatures (a typed day is dry).
    Rule picks only: it builds no provider, stores nothing, takes no
    `job_lock`, and counts real wears only (no projection, no reserve)."""
    now = deps.today()
    first = now - timedelta(days=WEEK_READ_BACK)
    last = now + timedelta(days=WHATIF_AHEAD)
    day = now if day is None else day
    if not first <= day <= last:
        raise _unprocessable(
            f"Pick a day from {WEEK_READ_BACK} days back to {WHATIF_AHEAD} days ahead"
        )
    if (low is None) != (high is None):
        raise _unprocessable("Give both a low and a high, or neither")
    if low is not None and high is not None and low > high:
        raise _unprocessable("The low must not be above the high")
    profile = profile_out(await load_profile(session))
    default_occasion, default_bike = effective(
        profile, await load_override(session, day), day
    )
    occasion = _occasion(occasion, default_occasion)
    bike = default_bike if bike is None else bike
    day_read = closet.read_weather(await weather.hours_for_day(session, day), day)
    typed = None
    if low is not None and high is not None:
        typed = closet.WeatherRead(
            low=low, high=high, wet=False, snow=False, forecast=False, typed=True
        )
    # The day's hours are read once: the same read answers `day_weather`
    # and, untyped, is the picker's own question.
    plan = await make_plan(
        deps,
        session,
        day,
        occasion,
        bike,
        read=typed if typed is not None else day_read,
        use_model=False,
    )
    return {
        "today": now,
        "first": first,
        "last": last,
        "day": day,
        "occasion": occasion,
        "bike": bike,
        "defaults": {"occasion": default_occasion, "bike": default_bike},
        "temps": "typed"
        if typed is not None
        else ("forecast" if day_read.forecast else "normals"),
        "day_weather": _weather_out(day_read, bike, day),
        "plan": plan,
    }


@router.post("/plan", response_model=TodayOut)
async def replan(
    body: PlanIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Re-plan today: another occasion or bike, Build around (`lock`),
    or Not this (`not_this`, which records the turned-down lead first)."""
    day = deps.today()
    default_occasion, default_bike = effective(
        profile_out(await load_profile(session)),
        await load_override(session, day),
        day,
    )
    occasion = _occasion(body.occasion, default_occasion)
    bike = default_bike if body.bike is None else body.bike
    declined = None
    if body.not_this is not None:
        if body.not_this not in closet_rank.NOT_THIS:
            raise _unprocessable(f"{body.not_this} is not a reason")
        if body.declined is not None:
            await require_active(session, [g.id for g in body.declined])
            owned = [{"slot": g.slot.value, "id": str(g.id)} for g in body.declined]
        else:
            previous = await stored(session, day, occasion, bike)
            lead = (previous or {}).get("lead")
            held = [
                {"slot": g["slot"], "id": g["id"]}
                for g in (lead or {}).get("garments", [])
                if not g["transient"]
            ]
            # A stale lead may name a garment since deleted or packed.
            live = await active_ids(session, {uuid.UUID(g["id"]) for g in held})
            owned = [g for g in held if uuid.UUID(g["id"]) in live]
        if owned:
            outfit = Outfit(
                worn_on=day,
                occasion=occasion,
                bike=bike,
                source=OutfitSource.PLANNED,
                not_this=body.not_this,
            )
            session.add(outfit)
            await session.flush()
            for garment in owned:
                session.add(
                    OutfitGarment(
                        outfit_id=outfit.id,
                        garment_id=uuid.UUID(garment["id"]),
                        slot=GarmentCategory(garment["slot"]),
                    )
                )
            await session.commit()
            declined = closet.outfit_key((g["slot"], g["id"]) for g in owned)
    plan = await make_plan(
        deps,
        session,
        day,
        occasion,
        bike,
        lock_id=str(body.lock) if body.lock else None,
        not_this=[body.not_this] if body.not_this and declined is None else None,
        declined=declined,
    )
    # A locked plan is the moment's, not the day's: unlocking reads the
    # stored plan again, so it must not be overwritten.
    if plan["lead"] is not None and plan["lock"] is None:
        await store(deps, session, plan)
    return await answer(session, day, plan, True)
