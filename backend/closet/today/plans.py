"""Stored plans: the queue's Try now, week planning, pin, candidates, swap and apply a
saved look.
"""

from __future__ import annotations

import copy
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import weather
from closet import domain as closet
from closet.schemas import CandidatesOut, QueueRunTargetOut
from closet.today.base import (
    WEARS_WINDOW_DAYS,
    _unprocessable,
    _window,
    _without_weather_notes,
    is_weather_note,
    week_span,
    with_weather_note,
)
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.facts import restamp_images
from closet.today.plan import _occasion
from closet.today.queue import _drain
from closet.today.reading import (
    _check_override_day,
    _tile,
    effective,
    feedback_in_force,
    load_override,
    load_pieces,
    worn_history,
)
from closet.today.schemas import (
    LookApplyIn,
    PinIn,
    PinOut,
    QueueRunIn,
    SwapIn,
    SwapOut,
    WeekIn,
    WeekOut,
)
from closet.today.week import (
    _body_day,
    _projection_before,
    _repeat_notes,
    follow_on,
    make_week,
)
from closet.wardrobe.profile_rules import load_profile, profile_out
from closet.wardrobe.wash import derived_dirty
from core.deps import require_lock
from models import (
    Garment,
    GarmentCategory,
    GarmentStatus,
    Look,
    LookGarment,
    OutfitPlan,
    OutfitPlanState,
)

router = new_router()


@router.post("/plans/queue/run", response_model=QueueRunTargetOut)
async def run_queue(
    body: QueueRunIn | None = None,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The Today page's Try now: one model call for the next waiting
    plan, no deadline. A body names the plan on screen, drained first
    when it is waiting. 409 while the nightly step or a week plan runs.

    `moved` (#563) is the later days of the target's week the follow-on
    check planned again, when the call ranked the target and its lead
    changed; always empty without a body."""
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        target = (body.day, body.occasion, body.bike) if body else None
        before = await _stamp(session, target) if target else None
        result = await _drain(deps, session, 1, None, target=target)
        moved: list[date] = []
        if target is not None and before is not None:
            after = await _stamp(session, target)
            if after is not None and after[0] != before[0] and after[1] == "model":
                mine = (await _body_day(session, target[0], after[2]))[0]
                old = await _body_day(session, target[0], before[2])
                if mine is not None and mine != old[0]:
                    profile = profile_out(await load_profile(session))
                    moved = await follow_on(
                        deps,
                        session,
                        profile,
                        [mine],
                        week_span(target[0], profile["plan_day"]) + timedelta(days=6),
                        after=target[0],
                    )
        return {**result, "moved": moved}


async def _stamp(
    session: AsyncSession, key: tuple[date, str, bool]
) -> tuple[datetime, str | None, dict[str, Any]] | None:
    """A stored row's `planned_at`, `ranked_by` and body, read as columns
    (never through the identity map, which `store()`'s SQL leaves stale)."""
    found = (
        await session.execute(
            select(OutfitPlan.planned_at, OutfitPlan.body).where(
                OutfitPlan.day == key[0],
                OutfitPlan.occasion == key[1],
                OutfitPlan.bike == key[2],
            )
        )
    ).first()
    if found is None:
        return None
    return found[0], found[1].get("ranked_by"), dict(found[1])


@router.post("/week/plan", response_model=WeekOut)
async def plan_week(
    body: WeekIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Plan the week from `start` (rule picks only; the queue ranks them
    later). Pinned and worn days are kept. `mode` (#563) says what happens
    to a valid projected day: `replace` (default) plans it again, `fill`
    keeps it, `redo` keeps it and queues it for the model again. Answers
    `{days, moved, queued}`, see `make_week`."""
    last = body.start + timedelta(days=body.days - 1)
    _check_override_day(deps, body.start)
    _check_override_day(deps, last)
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        return await make_week(
            deps, session, body.start, body.days, body.mode, body.rekeyed
        )


@router.post("/plans/{day}/pin", response_model=PinOut)
async def pin_plan(
    day: date,
    body: PinIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Pin the day's plan so a re-plan keeps it, or unpin it. 422 for a day
    outside today..+14, 409 while the planner holds `job_lock` or when the
    outfit was worn; the row is read `FOR UPDATE` (as in `swap_plan`)."""
    _check_override_day(deps, day)
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        occasion, bike = effective(
            profile_out(await load_profile(session)),
            await load_override(session, day),
            day,
        )
        row = await session.get(
            OutfitPlan,
            (day, occasion, bike),
            with_for_update=True,
            populate_existing=True,
        )
        if row is None:
            raise HTTPException(status_code=404, detail="No plan for that day")
        if row.state == OutfitPlanState.WORN:
            raise HTTPException(status_code=409, detail="That outfit was worn")
        row.state = OutfitPlanState.PINNED if body.pinned else OutfitPlanState.PROJECTED
        if not body.pinned and any(
            is_weather_note(n) for n in row.body.get("notes") or []
        ):
            # "than when you pinned this" is about the pin: it goes with it.
            row.body = _without_weather_notes(row.body)
        await session.commit()
        return {
            "day": day,
            "occasion": occasion,
            "bike": bike,
            "state": row.state.value,
        }


@router.get("/candidates", response_model=CandidatesOut)
async def candidates(
    slot: GarmentCategory,
    occasion: str | None = None,
    bike: bool | None = None,
    day: date | None = None,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Swap a piece: the slot's candidates from the filter, ranked. No
    model; the choice is the owner's. `day` (today to 14 days ahead,
    else 422; default today) reads that day's forecast, feedback and
    override, and counts the plans stored for the days before it as
    worn, as the week engine does (#563)."""
    if day is None:
        day = deps.today()
    else:
        _check_override_day(deps, day)
    profile = profile_out(await load_profile(session))
    default_occasion, default_bike = effective(
        profile, await load_override(session, day), day
    )
    occasion = _occasion(occasion, default_occasion)
    bike = default_bike if bike is None else bike
    pieces, rows, photos = await load_pieces(session, day)
    pieces = closet.with_projection(
        pieces,
        await _projection_before(deps, session, profile, day),
        day,
        WEARS_WINDOW_DAYS,
    )
    read = closet.read_weather(await weather.hours_for_day(session, day), day)
    turned = await feedback_in_force(session, day, occasion)
    request = closet.Request(
        day=day,
        occasion=occasion,
        bike=bike,
        repeat_top_days=profile["repeat_top_days"],
        repeat_outfit_weeks=profile["repeat_outfit_weeks"],
        excluded=frozenset(str(row.garment_id) for row, _ in turned),
    )
    found = closet.candidates(pieces, request, read)
    listed = found.by_slot.get(slot.value)
    if listed is None:
        # A slot the day does not need (a layer on a warm day): the
        # garments that pass the same rules, least worn first.
        listed = closet.slot_fallback(pieces, slot.value, request, read)
    return {
        "slot": slot.value,
        "candidates": [
            _tile(slot.value, s.piece, day, bike, photos, rows) for s in listed
        ],
    }


@router.post("/plans/{day}/swap", response_model=SwapOut)
async def swap_plan(
    day: date,
    body: SwapIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Swap one piece of a future (or today's) stored plan for the owner's
    choice, no model call (#563). The tile is built here from the garment,
    the original is kept in `lead.swaps` so Swapping back clears it, the
    reason says so, and the day is pinned (a hand choice no automatic path
    may replace). The queue fields stay as they were, so unpinning puts
    the row back as it was. 404 with no row, 409 when worn or while the
    planner holds `job_lock`, 422 for a day outside today..+14, a piece
    that is not active, in another category, turned down for that day,
    in the wash (unless it is the plan's lock), or a slot the lead does not
    have. Later days that now repeat the new piece move (`moved`, see
    `follow_on`)."""
    _check_override_day(deps, day)
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        profile = profile_out(await load_profile(session))
        occasion, bike = effective(profile, await load_override(session, day), day)
        # Locked: a Wore this (under `wore_lock`, not `job_lock`) that commits
        # mid-swap is read here or waits for this commit, never overwritten.
        row = await session.get(
            OutfitPlan,
            (day, occasion, bike),
            with_for_update=True,
            populate_existing=True,
        )
        if row is None:
            raise HTTPException(status_code=404, detail="No plan for that day")
        if row.state == OutfitPlanState.WORN:
            raise HTTPException(status_code=409, detail="That outfit was worn")
        plan = copy.deepcopy(row.body)
        lead = plan.get("lead")
        slot = body.slot.value
        at = next(
            (
                i
                for i, g in enumerate((lead or {}).get("garments") or [])
                if g["slot"] == slot
            ),
            None,
        )
        if lead is None or at is None:
            raise _unprocessable(f"The plan has no {slot} to swap")
        garment = await session.get(Garment, body.garment_id)
        if garment is None or garment.status != GarmentStatus.ACTIVE:
            raise _unprocessable("Only an active garment can be swapped in")
        if garment.category != body.slot:
            raise _unprocessable(f"That piece is not a {slot}")
        turned = {
            row_.garment_id
            for row_, _ in await feedback_in_force(session, day, occasion)
        }
        if body.garment_id in turned and str(body.garment_id) != str(plan.get("lock")):
            raise _unprocessable("That piece is turned down for that day")
        if (
            garment.in_hamper_since is not None
            or garment.id in await derived_dirty(session, [garment])
        ) and str(garment.id) != str(plan.get("lock")):
            raise _unprocessable("That piece is in the wash")
        pieces, rows, photos = await load_pieces(session, day)
        pieces = closet.with_projection(
            pieces,
            await _projection_before(deps, session, profile, day),
            day,
            WEARS_WINDOW_DAYS,
        )
        piece = next((p for p in pieces if p.id == str(body.garment_id)), None)
        if piece is None:
            raise _unprocessable("Only an active garment can be swapped in")
        before, _ = await _body_day(session, day, plan)
        current = lead["garments"][at]["id"]
        lead["garments"][at] = _tile(slot, piece, day, bike, photos, rows)
        if str(current) != str(body.garment_id):
            lead.pop("look_id", None)  # no longer exactly the saved look
        if str(plan.get("lock")) == str(current) and str(current) != str(
            body.garment_id
        ):
            plan["lock"] = None  # the Build-around piece is out of the plan
        swaps = dict(lead.get("swaps") or {})
        note = f"(you swapped the {slot})"
        reason = lead.get("reason") or ""
        if str(body.garment_id) == str(swaps.get(slot, current)) and slot in swaps:
            del swaps[slot]  # back to the first pick
            reason = reason.replace(note, "")
        elif str(body.garment_id) != str(current):
            swaps.setdefault(slot, current)
            if note not in reason:
                reason = f"{reason} {note}"
        reason = " ".join(reason.split())
        lead["reason"] = reason or None
        if swaps:
            lead["swaps"] = swaps
            lead["swapped"] = True
        else:  # swapped all the way back: the lead is as it was planned
            lead.pop("swaps", None)
            lead.pop("swapped", None)
        mine, tops = await _body_day(session, day, plan)
        window = _window(profile)
        earlier = [
            *await worn_history(session, day - timedelta(days=window), day),
            *await _projection_before(deps, session, profile, day),
        ]
        notes = (
            _repeat_notes(mine, sorted(earlier, key=lambda p: p.day), profile, tops)
            if mine is not None
            else []
        )
        notes = with_weather_note(notes, plan)
        if notes:
            plan["notes"] = notes
        else:
            plan.pop("notes", None)
        row.body = plan
        row.state = OutfitPlanState.PINNED
        await session.commit()
        moved = (
            await follow_on(
                deps,
                session,
                profile,
                [mine],
                week_span(day, profile["plan_day"]) + timedelta(days=6),
                after=day,
            )
            if mine is not None and mine != before
            else []
        )
        return {
            "day": day,
            "occasion": occasion,
            "bike": bike,
            "state": OutfitPlanState.PINNED.value,
            "plan": (await restamp_images(session, [plan]))[0],
            "moved": moved,
        }


@router.post("/plans/{day}/look", response_model=SwapOut)
async def apply_look(
    day: date,
    body: LookApplyIn,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Apply a saved look to a future (or today's) stored plan, no model
    call (#835). Modelled on `swap_plan`: the same locks and refusals in the
    same order. The plan row is read `FOR UPDATE`, then the look, then its
    garments `FOR SHARE` by id. The lead becomes the look's pieces (the
    reason names it, `look_id` marks it), the alternatives are cleared (a
    stale one would unpin the day), the lock goes when its piece is not in
    the look, and the day is pinned. 404 with no row or no look, 409 when
    worn or while the planner holds `job_lock`, 422 for a day outside
    today..+14, a core slot the look lost, or a piece that is not active,
    changed category, is turned down for that day, or is in the wash (the
    plan's own lock piece is exempt from the last two). The look's own
    occasion and bike are tags: they do not limit where it applies."""
    _check_override_day(deps, day)
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        profile = profile_out(await load_profile(session))
        occasion, bike = effective(profile, await load_override(session, day), day)
        row = await session.get(
            OutfitPlan,
            (day, occasion, bike),
            with_for_update=True,
            populate_existing=True,
        )
        if row is None:
            raise HTTPException(status_code=404, detail="No plan for that day")
        if row.state == OutfitPlanState.WORN:
            raise HTTPException(status_code=409, detail="That outfit was worn")
        look = await session.get(
            Look, body.look_id, with_for_update=True, populate_existing=True
        )
        if look is None:
            raise HTTPException(status_code=404, detail="No such look")
        slots = dict(
            (
                await session.execute(
                    select(LookGarment.slot, LookGarment.garment_id).where(
                        LookGarment.look_id == look.id
                    )
                )
            ).all()
        )
        for core_slot in closet.CORE_SLOTS:
            if GarmentCategory(core_slot) not in slots:
                raise _unprocessable(f"The look has no {core_slot}")
        garments = {
            g.id: g
            for g in await session.scalars(
                select(Garment)
                .where(Garment.id.in_(slots.values()))
                .order_by(Garment.id)
                .with_for_update(read=True)
            )
        }
        plan = copy.deepcopy(row.body)
        lock = str(plan.get("lock"))
        turned = {
            row_.garment_id
            for row_, _ in await feedback_in_force(session, day, occasion)
        }
        dirty = await derived_dirty(session, list(garments.values()))
        order = [s for s in closet.SLOT_ORDER if GarmentCategory(s) in slots]
        for slot in order:
            garment = garments.get(slots[GarmentCategory(slot)])
            if garment is None:
                raise _unprocessable(f"The look has no {slot}")
            if garment.status != GarmentStatus.ACTIVE:
                raise _unprocessable(f"The {slot} is {garment.status.value}")
            if garment.category != GarmentCategory(slot):
                raise _unprocessable(f"The {slot} is no longer a {slot}")
            if str(garment.id) == lock:
                continue  # the owner's own Build-around piece
            if garment.id in turned:
                raise _unprocessable(f"The {slot} is turned down for that day")
            if garment.in_hamper_since is not None or garment.id in dirty:
                raise _unprocessable(f"The {slot} is in the wash")
        pieces, rows, photos = await load_pieces(session, day)
        pieces = closet.with_projection(
            pieces,
            await _projection_before(deps, session, profile, day),
            day,
            WEARS_WINDOW_DAYS,
        )
        by_id = {p.id: p for p in pieces}
        tiles = []
        for slot in order:
            piece = by_id.get(str(slots[GarmentCategory(slot)]))
            if piece is None:
                raise _unprocessable(f"The {slot} is not available")
            tiles.append(_tile(slot, piece, day, bike, photos, rows))
        before, _ = await _body_day(session, day, plan)
        old_lead = plan.get("lead") or {}
        plan["lead"] = {
            "garments": tiles,
            "reason": f'Your saved look "{look.name}"',
            "ranked_by": old_lead.get("ranked_by") or "template",
            "look_id": str(look.id),
        }
        plan["alternatives"] = []
        for stale in ("shared_top", "short", "relaxed", "footnote", "model_note"):
            plan.pop(stale, None)  # they describe the outfit that was replaced
        if lock not in {str(g) for g in slots.values()}:
            plan["lock"] = None
        mine, tops = await _body_day(session, day, plan)
        window = _window(profile)
        earlier = [
            *await worn_history(session, day - timedelta(days=window), day),
            *await _projection_before(deps, session, profile, day),
        ]
        notes = (
            _repeat_notes(mine, sorted(earlier, key=lambda p: p.day), profile, tops)
            if mine is not None
            else []
        )
        notes = with_weather_note(notes, plan)
        if notes:
            plan["notes"] = notes
        else:
            plan.pop("notes", None)
        row.body = plan
        row.state = OutfitPlanState.PINNED
        look.last_applied_on = deps.today()
        await session.commit()
        moved = (
            await follow_on(
                deps,
                session,
                profile,
                [mine],
                week_span(day, profile["plan_day"]) + timedelta(days=6),
                after=day,
            )
            if mine is not None and mine != before
            else []
        )
        return {
            "day": day,
            "occasion": occasion,
            "bike": bike,
            "state": OutfitPlanState.PINNED.value,
            "plan": plan,
            "moved": moved,
        }
