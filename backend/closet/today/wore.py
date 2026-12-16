"""Wore this: `POST /wore`, `DELETE /wore/{day}` and `GET /history`."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

from fastapi import Depends, HTTPException, Query, Response
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from closet import domain as closet
from closet.schemas import HistoryOut, WoreOut
from closet.today.base import OVERRIDE_DAYS_AHEAD, WORE_DAYS_BACK, _unprocessable
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.reading import effective, load_override, require_active, worn_today
from closet.today.schemas import WoreIn
from closet.today.week import follow_on
from closet.wardrobe.base import OCCASIONS
from closet.wardrobe.profile_rules import load_profile, profile_out
from core.deps import require_lock
from db import scalar_count
from models import (
    Garment,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
    Wear,
)

router = new_router()


def _wore_window(day: date, now: date) -> None:
    """422 for a day after `now` or more than WORE_DAYS_BACK before it."""
    if day > now:
        raise _unprocessable("Wore this is for today or a past day")
    if day < now - timedelta(days=WORE_DAYS_BACK):
        raise _unprocessable(f"Only the last {WORE_DAYS_BACK} days can be filled in")


async def require_wearable(session: AsyncSession, ids: list[uuid.UUID]) -> None:
    """A past day's garments: each exists and has a category, any status
    (the owner wore it then)."""
    found = dict(
        (
            await session.execute(
                select(Garment.id, Garment.category).where(Garment.id.in_(ids))
            )
        ).all()
    )
    if set(found) != set(ids) or any(c is None for c in found.values()):
        raise _unprocessable("Save the garment from the photo as owned first")


@router.post("/wore", status_code=201, response_model=WoreOut)
async def wore(
    body: WoreIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict:
    """Wore this: the day's outfit and a wear per garment (today unless
    `day` names one of the last 14). A second call for a day replaces the
    first (Change). A past day also plans again the later days that now
    repeat it (#833)."""
    now = deps.today()
    day = body.day or now
    _wore_window(day, now)
    if body.occasion not in OCCASIONS:
        raise _unprocessable(f"{body.occasion} is not an occasion")
    ids = [g.id for g in body.garments]
    if len(set(ids)) != len(ids):
        raise _unprocessable("A garment can be worn once per outfit")
    # Two Wore this at once would each find no earlier outfit and both
    # write one: the day's replace-the-first is serialised in-process
    # (one web worker), which needs no migration. The lock comes first so
    # a waiting request holds no transaction (#965). The day-override routes
    # take it too (#1027), so the override read below is never mid-change.
    if day == now:
        async with deps.wore_lock(day):
            await require_active(session, ids)
            return {**await _record_wore(session, day, body), "moved": []}
    # A past day: `follow_on` writes later plan rows, so `job_lock` too,
    # after `wore_lock(day)` and without waiting (the #1027 order).
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.wore_lock(day):
        require_lock(deps.lock, detail="Planning is already running")
        async with deps.lock:
            await require_wearable(session, ids)
            out = await _record_wore(session, day, body)
            profile = profile_out(await load_profile(session))
            worn = closet.ProjectedDay(
                day,
                frozenset(str(i) for i in ids),
                closet.outfit_key((g.slot.value, str(g.id)) for g in body.garments),
            )
            # The planning week's last day is always before this.
            through = now + timedelta(days=OVERRIDE_DAYS_AHEAD)
            moved = await follow_on(deps, session, profile, [worn], through, after=day)
            return {**out, "moved": moved}


@router.delete("/wore/{day}", status_code=204, response_model=None)
async def undo_wore(
    day: date,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> Response:
    """Undo a day's Wore this (today or one of the last 14): the outfit
    and its wears go, and the day's worn plan rows go back to projected.
    Takes `wore_lock(day)` only: removing a wear cannot make a later day
    repeat anything, so there is no `follow_on` and no `job_lock`, and an
    undo never 409s (#833)."""
    now = deps.today()
    _wore_window(day, now)
    async with deps.wore_lock(day):
        earlier = list(
            await session.scalars(
                select(Outfit.id)
                .where(Outfit.worn_on == day, Outfit.not_this.is_(None))
                .with_for_update()
            )
        )
        if not earlier:
            raise HTTPException(status_code=404, detail="Nothing was worn that day")
        await session.execute(delete(Wear).where(Wear.outfit_id.in_(earlier)))
        await session.execute(delete(Outfit).where(Outfit.id.in_(earlier)))
        plans = await session.scalars(
            select(OutfitPlan)
            .where(OutfitPlan.day == day, OutfitPlan.state == OutfitPlanState.WORN)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        for row in plans:
            # A new dict without `worn_garments`: the lead it was planned
            # with is what shows again.
            row.body = {k: v for k, v in row.body.items() if k != "worn_garments"}
            row.state = OutfitPlanState.PROJECTED
            if (
                day >= now
                and row.body.get("lead")
                and row.queue_state == OutfitPlanQueue.NONE
                and row.body.get("ranked_by") != "model"
            ):
                row.queue_state = OutfitPlanQueue.WAITING
                row.queue_attempts = 0
                row.queue_note = None
        await session.commit()
    return Response(status_code=204)


@router.get("/history", response_model=HistoryOut)
async def history(
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Worn days, newest first, one per day (the day's latest outfit;
    turned-down plans are not wears). `editable` is the Wore this window
    (#834)."""
    now = deps.today()
    latest = (
        select(
            Outfit.id,
            func.row_number()
            .over(
                partition_by=Outfit.worn_on,
                order_by=(Outfit.created_at.desc(), Outfit.id.desc()),
            )
            .label("n"),
        )
        .where(Outfit.not_this.is_(None))
        .subquery()
    )
    one_per_day = select(latest.c.id).where(latest.c.n == 1)
    total = await session.scalar(
        select(func.count()).select_from(one_per_day.subquery())
    )
    rows = (
        await session.scalars(
            select(Outfit)
            .where(Outfit.id.in_(one_per_day))
            .order_by(Outfit.worn_on.desc())
            .limit(limit)
            .offset(offset)
        )
    ).all()
    by_outfit: dict[uuid.UUID, list[dict[str, str]]] = {r.id: [] for r in rows}
    if rows:
        pairs = await session.execute(
            select(
                OutfitGarment.outfit_id,
                OutfitGarment.slot,
                OutfitGarment.garment_id,
            )
            .where(OutfitGarment.outfit_id.in_(by_outfit))
            .order_by(OutfitGarment.slot, OutfitGarment.garment_id)
        )
        for outfit_id, slot, garment_id in pairs:
            by_outfit[outfit_id].append({"slot": slot.value, "id": str(garment_id)})
    floor = now - timedelta(days=WORE_DAYS_BACK)
    return {
        "days": [
            {
                "day": r.worn_on,
                "occasion": r.occasion,
                "bike": r.bike,
                "source": r.source.value,
                "garments": by_outfit[r.id],
                "editable": floor <= r.worn_on <= now,
            }
            for r in rows
        ],
        "total": scalar_count(total),
        "limit": limit,
        "offset": offset,
    }


async def _record_wore(session: AsyncSession, day: date, body: WoreIn) -> dict:
    earlier = list(
        await session.scalars(
            select(Outfit.id).where(Outfit.worn_on == day, Outfit.not_this.is_(None))
        )
    )
    if earlier:
        await session.execute(delete(Wear).where(Wear.outfit_id.in_(earlier)))
        await session.execute(delete(Outfit).where(Outfit.id.in_(earlier)))
    outfit = Outfit(
        worn_on=day, occasion=body.occasion, bike=body.bike, source=body.source
    )
    session.add(outfit)
    await session.flush()
    for garment in body.garments:
        session.add(
            OutfitGarment(outfit_id=outfit.id, garment_id=garment.id, slot=garment.slot)
        )
    await session.execute(
        insert(Wear)
        .values(
            [
                {
                    "id": uuid.uuid4(),
                    "garment_id": g.id,
                    "worn_on": day,
                    "outfit_id": outfit.id,
                }
                for g in body.garments
            ]
        )
        .on_conflict_do_update(
            constraint="ux_wears_garment_day", set_={"outfit_id": outfit.id}
        )
    )
    # The day's effective plan row (not a chip) becomes worn, in this
    # transaction; no row is created when none is stored.
    profile = profile_out(await load_profile(session))
    occasion, bike = effective(profile, await load_override(session, day), day)
    # Locked: a plan stored since this request began is read as it is, so
    # the body rewritten below is not an older one.
    row = await session.get(
        OutfitPlan,
        (day, occasion, bike),
        with_for_update=True,
        populate_existing=True,
    )
    if row is not None:
        # What was worn, not the lead the row was planned with.
        row.body = {**row.body, "worn_garments": [str(g.id) for g in body.garments]}
        row.state = OutfitPlanState.WORN
    await session.commit()
    return {"worn": await worn_today(session, day)}
