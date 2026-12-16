"""The plan queue's drain: which waiting plans are due and `_drain`, which gives each
one model call under a deadline. Owns no route.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from closet.today.base import NO_CALL_NOTES, QUEUE_STRIKES, is_outage
from closet.today.deps import TodayDeps
from closet.today.facts import kept_lock
from closet.today.plan import make_plan, store
from closet.today.reading import effective
from closet.today.week import _later_pinned_tops, _projection_before, plan_reserved
from closet.wardrobe.profile_rules import load_profile, profile_out
from models import ClosetDayOverride, OutfitPlan, OutfitPlanQueue, OutfitPlanState


async def _current(
    deps: TodayDeps,
    session: AsyncSession,
    profile: dict[str, Any],
    keys: list[tuple[date, str, bool]],
) -> list[tuple[date, str, bool]]:
    """The (day, occasion, bike) keys somebody can still see: any plan of
    today or tomorrow (Today serves every occasion and a free bike toggle,
    and the nightly step plans the weekly chips), and past that only the
    day's `effective()` row. An override leaves the plan under its old key
    behind (#680); the queue neither asks the model for it nor counts it.
    Its state is left as it is, so lifting the override puts it back in
    the queue."""
    last_chip_day = deps.today() + timedelta(days=1)
    far = [key for key in keys if key[0] > last_chip_day]
    overrides = {
        o.day: o
        for o in await session.scalars(
            select(ClosetDayOverride).where(
                ClosetDayOverride.day.in_({key[0] for key in far})
            )
        )
    }
    return [
        key
        for key in keys
        if key[0] <= last_chip_day
        or effective(profile, overrides.get(key[0]), key[0]) == (key[1], key[2])
    ]


async def _waiting_keys(
    deps: TodayDeps,
    session: AsyncSession,
    first_day: date | None = None,
    keep: tuple[date, str, bool] | None = None,
) -> list[tuple[date, str, bool]]:
    """Waiting plans the drain would take from `first_day` (default today),
    in drain order: day by day, the day's effective row only."""
    found = (
        await session.execute(
            select(OutfitPlan.day, OutfitPlan.occasion, OutfitPlan.bike)
            .where(
                OutfitPlan.queue_state == OutfitPlanQueue.WAITING,
                OutfitPlan.queue_attempts < QUEUE_STRIKES,
                OutfitPlan.day >= (first_day or deps.today()),
                OutfitPlan.state == OutfitPlanState.PROJECTED,
            )
            .order_by(OutfitPlan.day, OutfitPlan.occasion, OutfitPlan.bike)
        )
    ).all()
    profile = profile_out(await load_profile(session))
    keys = [(day, occasion, bike) for day, occasion, bike in found]
    # An explicit target (Try now's plan on screen) is always honoured.
    current = set(await _current(deps, session, profile, keys))
    return [key for key in keys if key in current or key == keep]


async def _waiting_count(
    deps: TodayDeps, session: AsyncSession, first_day: date | None = None
) -> int:
    """Waiting plans the drain would take from `first_day` (default today)."""
    return len(await _waiting_keys(deps, session, first_day))


async def _drain(
    deps: TodayDeps,
    session: AsyncSession,
    budget: int,
    deadline: float | None,
    sent: set[tuple[date, str, bool]] | None = None,
    first_day: date | None = None,
    target: tuple[date, str, bool] | None = None,
) -> dict[str, int]:
    """The plan queue (#558), after the tag queue's `_run`: up to `budget`
    model calls, one per waiting row, day by day. `sent` is the rows
    already asked this run (the nightly step passes its own). Rows are
    taken from `first_day` (default today): the nightly run starts at
    tomorrow, since it runs in the evening and today's rows are spent;
    `waiting` counts from there too. `target` (Try now's plan on screen)
    is drained first when it is waiting.

    An unusable answer (or another non-transient error) is a strike with
    the model's note (the third makes the row `failed`, the note then being
    the cause alone) and the row keeps its picks. An outage (`is_outage`),
    a spent deadline and no model stop the run with no strike, the row
    left waiting. A waiting row an override left behind (neither the day's
    `effective()` row nor a chip of today or tomorrow, #680) is skipped
    and not counted, with no strike; its state stays, so lifting the
    override queues it again.
    Returns `{ranked, struck, failed, waiting}`."""
    sent = set() if sent is None else sent
    result = {"ranked": 0, "struck": 0, "failed": 0}
    await session.execute(
        update(OutfitPlan)
        .where(OutfitPlan.queue_state == OutfitPlanQueue.RUNNING)
        .values(queue_state=OutfitPlanQueue.WAITING)
    )
    await session.commit()
    profile = profile_out(await load_profile(session))
    calls = 0
    stop = False
    rows = await _waiting_keys(deps, session, first_day, target)
    if target is not None and target in rows:
        rows = [target, *(r for r in rows if r != target)]
    for day, occasion, bike in rows:
        if calls >= budget or stop:
            break
        if (day, occasion, bike) in sent:
            continue
        # Locked, as `wore` locks it: a wore committing between this read
        # and the RUNNING write must not get the row a model call (#1123).
        # Every `continue` below ends the transaction, releasing the lock.
        row = await session.get(
            OutfitPlan,
            (day, occasion, bike),
            with_for_update=True,
            populate_existing=True,
        )
        if row is None:
            await session.rollback()
            continue  # deleted since the list was read
        if (
            row.queue_state != OutfitPlanQueue.WAITING
            or row.state != OutfitPlanState.PROJECTED
        ):
            await session.rollback()
            continue  # pinned, worn or changed since the list was read
        if (day, occasion, bike) != target and not await _current(
            deps, session, profile, [(day, occasion, bike)]
        ):
            await session.rollback()
            continue  # an override made it nobody's day meanwhile
        sent.add((day, occasion, bike))
        row.queue_state = OutfitPlanQueue.RUNNING
        await session.commit()
        # The Build-around lock and the look-ahead, as GET /today and the
        # week engine have them. The reserve is settled by the rule picks
        # (no call); the one model call then runs with the result.
        lock_id = await kept_lock(session, row.body)
        projected = await _projection_before(deps, session, profile, day)
        _, held = await plan_reserved(
            deps,
            session,
            day,
            occasion,
            bike,
            projected=projected,
            reserved=await _later_pinned_tops(session, profile, day),
            lock_id=lock_id,
            use_model=False,
        )
        # A fresh budget per row: one failure must not skip the rest.
        plan = await make_plan(
            deps,
            session,
            day,
            occasion,
            bike,
            lock_id=lock_id,
            budget={"failed": False},
            deadline=deadline,
            projected=projected,
            reserved=held,
        )
        # Locked, as `wore` locks it: read plainly, a wore committing
        # between this read and the queue write below left a worn row
        # waiting or struck (#1123).
        row = await session.get(
            OutfitPlan,
            (day, occasion, bike),
            with_for_update=True,
            populate_existing=True,
        )
        if row is None:
            continue  # deleted while the call ran
        note = plan["model_note"]
        no_call = note in NO_CALL_NOTES
        outage = is_outage(note)
        if no_call or outage:
            stop = True
        if row.state != OutfitPlanState.PROJECTED:
            # Pinned or worn while the call ran: the owner's row stays as
            # it is, and the call earns it no strike.
            if not no_call:
                calls += 1
            row.queue_state = OutfitPlanQueue.NONE
            row.queue_note = None
        elif plan["lead"] is None:
            # Nothing fits any more: there is nothing to rank.
            row.queue_state = OutfitPlanQueue.NONE
            row.queue_note = None
        elif plan["ranked_by"] == "model":
            calls += 1
            if await store(deps, session, plan, auto=True):
                result["ranked"] += 1
            else:  # defensive: the row is locked, so it cannot have changed
                await session.refresh(row)
                if row.queue_state == OutfitPlanQueue.RUNNING:
                    row.queue_state = OutfitPlanQueue.NONE
                await session.commit()
            continue
        elif no_call or outage:
            # No call was made, or the model is down: not this row's
            # fault, so no strike. It waits, with the reason.
            if not no_call:
                calls += 1
            row.queue_state = OutfitPlanQueue.WAITING
            row.queue_note = note
        else:
            calls += 1
            row.queue_attempts += 1
            row.queue_note = note
            result["struck"] += 1
            if row.queue_attempts >= QUEUE_STRIKES:
                # `queue_state` already says failed: the note is the cause.
                row.queue_state = OutfitPlanQueue.FAILED
                row.queue_note = note or "The model could not rank this"
                result["failed"] += 1
            else:
                row.queue_state = OutfitPlanQueue.WAITING
        await session.commit()
    return {**result, "waiting": await _waiting_count(deps, session, first_day)}
