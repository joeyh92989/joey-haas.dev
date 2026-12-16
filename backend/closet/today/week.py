"""The week engine: `make_week`, `follow_on` (planning later days again after a change)
and the projection helpers they share. Owns no route.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import domain as closet
from closet import snapshot as closet_snapshot
from closet.today.base import UNPINNED_NOTE, _window, week_span, with_weather_note
from closet.today.deps import TodayDeps
from closet.today.facts import facts_from, names_inactive, read_row
from closet.today.plan import make_plan, store
from closet.today.reading import effective, load_override, worn_history
from models import (
    ClosetDayOverride,
    Garment,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
)


async def _body_day(
    session: AsyncSession,
    day: date,
    body: dict[str, Any],
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> tuple[closet.ProjectedDay | None, set[str]]:
    """A stored plan as a projected day, with its top ids: what was worn
    (`worn_garments`) when the row is worn, else the lead's garments."""
    worn = body.get("worn_garments")
    if worn:
        ids = [uuid.UUID(g) for g in worn]
        if snapshot is None:
            rows = (
                await session.execute(
                    select(Garment.id, Garment.category).where(Garment.id.in_(ids))
                )
            ).all()
        else:
            rows = snapshot.categories(ids)
        slots = [(c.value, str(i)) for i, c in rows if c is not None]
        return (
            closet.ProjectedDay(
                day,
                frozenset(str(g) for g in worn),
                closet.outfit_key(slots),
            ),
            {i for slot, i in slots if slot == "top"},
        )
    lead = body.get("lead")
    if not lead:
        return None, set()
    garments = [g for g in lead["garments"] if not g.get("transient")]
    return (
        closet.ProjectedDay(
            day,
            frozenset(g["id"] for g in garments),
            closet.outfit_key((g["slot"], g["id"]) for g in garments),
        ),
        {g["id"] for g in garments if g["slot"] == "top"},
    )


def _repeat_notes(
    projected: closet.ProjectedDay,
    earlier: list[closet.ProjectedDay],
    profile: dict[str, Any],
    tops: set[str],
) -> list[str]:
    """Why a kept day now repeats an earlier day of the run (#557)."""
    top_days = profile["repeat_top_days"]
    outfit_days = profile["repeat_outfit_weeks"] * 7
    notes: list[str] = []
    for p in reversed(earlier):
        gap = (projected.day - p.day).days
        if gap <= 0:
            continue
        if gap <= top_days and tops & p.garment_ids:
            notes.append(f"Repeats the top from {p.day:%A}")
            break
    if not notes:
        for p in reversed(earlier):
            gap = (projected.day - p.day).days
            if 0 < gap <= outfit_days and projected.outfit_key == p.outfit_key:
                notes.append(f"Repeats the outfit from {p.day:%A}")
                break
    return notes


async def plan_reserved(
    deps: TodayDeps,
    session: AsyncSession,
    day: date,
    occasion: str,
    bike: bool,
    *,
    reserved: frozenset[str],
    **kwargs: Any,
) -> tuple[dict[str, Any], frozenset[str]]:
    """`make_plan` keeping `reserved` (the tops of later pinned days) out.
    The reserve is a preference: when it leaves no lead or a short or
    relaxed top pool, plan the day again without it. Returns the body and
    the reserve it was planned with."""
    body: dict[str, Any] = {}
    held = reserved
    for held in (reserved, frozenset()) if reserved else (reserved,):
        body = await make_plan(
            deps, session, day, occasion, bike, reserved=held, **kwargs
        )
        # The reserve only touches tops: a short or relaxed top pool.
        if (
            body["lead"] is not None
            and "top" not in body.get("short", {})
            and not body["relaxed"].get("top")
        ):
            break
    return body, held


async def make_week(
    deps: TodayDeps,
    session: AsyncSession,
    start: date,
    days: int,
    mode: str = "replace",
    rekeyed: bool = False,
    used: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Plan `start .. start + days - 1` with the rule picks only. Days
    from today to before `start` with a stored, unworn plan seed the projection
    (they count as worn); a pinned or worn day is kept, with a note when it now
    repeats; the rest are planned and stored as `projected`.

    `mode` (#563) decides what happens to a projected day whose plan is
    valid (`read_row`'s `stale` is None): `replace` (the default) plans it
    again by rules; `fill` keeps it, model-ranked or not; `redo` keeps
    the plan (only its repeat notes are refreshed) and queues it for the
    model again (`waiting`, no strikes, so a `failed` day gets a fresh
    three). A day
    with no row or a stale one is planned by rules in every mode. In
    `fill` and `redo` a stale `failed` day that is planned again also
    starts over as `waiting` (the owner asked for it, so it must not stay
    failed), which `replace` never did.

    Returns `{days, moved, queued}`: `moved` is the later days of the
    week the follow-on check planned again, `queued` the days now
    waiting for the model because of this call. A `redo` requeue skipped
    because the row was worn mid-run is not listed in `queued`."""
    # One read of everything the run needs (#982). `last` reaches the end
    # of `start`'s week (`follow_on`'s `through`, at most `start + 6`) as
    # well as the run's own last day.
    snapshot = await closet_snapshot.load_snapshot(
        session, start, start + timedelta(days=max(days - 1, 6))
    )
    profile = snapshot.profile
    if used is not None:
        used["profile"] = profile  # the profile this run planned from
    window = _window(profile)

    async def row_for(day: date) -> OutfitPlan | None:
        occasion, bike = effective(
            profile, await _override_at(session, snapshot, day), day
        )
        return await _plan_at(session, snapshot, day, occasion, bike)

    # `projection` is what the planner counts as worn (never what `wears`
    # already holds); `history` adds the worn days, for the repeat notes.
    projection: list[closet.ProjectedDay] = []
    history: list[closet.ProjectedDay] = []
    first = start - timedelta(days=window)
    for entry in snapshot.worn_history(first, start - timedelta(days=1)):
        history.append(entry)
    for back in range(window, 0, -1):
        day = start - timedelta(days=back)
        if day < deps.today():
            continue  # a past day's wears are already in the closet's wears
        row = await row_for(day)
        if row is None:
            continue
        seeded, _ = await _body_day(session, day, row.body, snapshot)
        if seeded is None:
            continue
        history.append(seeded)
        if row.state != OutfitPlanState.WORN:  # worn: in `wears` already
            projection.append(seeded)

    async def adopt(day: date, occasion: str, bike: bool) -> OutfitPlan | None:
        """A row that changed after the snapshot (a wore, a pin) and that
        a write was declined for: read it again, put it in the snapshot,
        and count its day for the days after it, as the snapshot's own
        rows are counted (a row worn since is not in its wears) (#1123).
        None when the row is gone."""
        current = await session.get(
            OutfitPlan, (day, occasion, bike), populate_existing=True
        )
        if current is None:
            snapshot.drop_plan((day, occasion, bike))
            return None
        snapshot.set_plan(current)
        mine, _ = await _body_day(session, day, dict(current.body), snapshot)
        if mine is not None:
            history.append(mine)
            if current.state in (OutfitPlanState.WORN, OutfitPlanState.PINNED):
                projection.append(mine)
            if rekeyed and current.state == OutfitPlanState.PINNED:
                changed.append(mine)
        return current

    async def kept(row: OutfitPlan | None) -> bool:
        """A pinned or worn row the run keeps. A pinned one naming a piece
        no longer in the closet is not kept: it is planned again."""
        if row is None or row.state == OutfitPlanState.PROJECTED:
            return False
        return row.state == OutfitPlanState.WORN or not await names_inactive(
            session, row.body, snapshot
        )

    async def keeps_valid(row: OutfitPlan | None, day: date, occasion: str) -> bool:
        """`fill` and `redo` keep a projected day whose plan is valid."""
        if (
            mode == "replace"
            or row is None
            or row.state != OutfitPlanState.PROJECTED
            or (await _body_day(session, day, row.body, snapshot))[0] is None
        ):
            return False
        facts = facts_from(snapshot, [row])
        return (await read_row(session, row, day, occasion, facts))["stale"] is None

    # Look-ahead: the tops of the run's pinned days, and in `fill` and
    # `redo` of the valid projected days it keeps. An earlier day cannot
    # see a later day in the projection, so it gets these as `reserved`.
    pinned_tops: dict[date, set[str]] = {}
    for offset in range(days):
        day = start + timedelta(days=offset)
        occasion, bike = effective(
            profile, await _override_at(session, snapshot, day), day
        )
        row = await _plan_at(session, snapshot, day, occasion, bike)
        if row is not None and row.state == OutfitPlanState.PINNED:
            if await kept(row):
                pinned_tops[day] = (await _body_day(session, day, row.body, snapshot))[
                    1
                ]
        elif await keeps_valid(row, day, occasion):
            assert row is not None
            pinned_tops[day] = (await _body_day(session, day, row.body, snapshot))[1]

    out: list[dict[str, Any]] = []
    queued: list[date] = []
    changed: list[closet.ProjectedDay] = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        occasion, bike = effective(
            profile, await _override_at(session, snapshot, day), day
        )
        row = await _plan_at(session, snapshot, day, occasion, bike)
        notes: list[str] = []
        old_day = (
            (await _body_day(session, day, row.body, snapshot))[0]
            if row is not None
            else None
        )
        keep_valid = await keeps_valid(row, day, occasion)
        if keep_valid:
            assert row is not None and old_day is not None
            state = row.state
            body = dict(row.body)
            # A kept day can now repeat an earlier day of this very run
            # (the reserve is only a preference): say so, as for a pin.
            tops = (await _body_day(session, day, body, snapshot))[1]
            notes = _repeat_notes(
                old_day, sorted(history, key=lambda p: p.day), profile, tops
            )
            notes_changed = notes != list(body.get("notes") or [])
            if notes_changed:
                if notes:
                    body["notes"] = notes
                else:
                    body.pop("notes", None)
            history.append(old_day)
            projection.append(old_day)
            if rekeyed:
                # The day just moved to this row (an override): its lead
                # is new to the days after it.
                changed.append(old_day)
            if notes_changed or mode == "redo":
                # One locked write for the notes and the requeue: a second
                # call would read the row the first one refreshed.
                wrote = await _rewrite(
                    session,
                    snapshot,
                    row,
                    body=body if notes_changed else None,
                    requeue=mode == "redo",
                )
                if wrote and mode == "redo":
                    queued.append(day)
                elif not wrote:
                    # The row changed since the snapshot: say what it is
                    # now, not what the snapshot made of it.
                    state = row.state
                    body = dict(row.body)
                    notes = list(body.get("notes") or [])
        elif await kept(row):
            assert row is not None
            state = row.state
            body = dict(row.body)
            mine, tops = await _body_day(session, day, body, snapshot)
            if mine is not None:
                notes = _repeat_notes(
                    mine,
                    sorted(history, key=lambda p: p.day),
                    profile,
                    tops,
                )
                history.append(mine)
                if state == OutfitPlanState.PINNED:
                    projection.append(mine)  # a worn day is in `wears`
                if rekeyed and state == OutfitPlanState.PINNED:
                    changed.append(mine)
            notes = with_weather_note(notes, body)
            if notes:
                body["notes"] = notes
            else:
                body.pop("notes", None)
            if body != row.body and not await _rewrite(
                session, snapshot, row, body=body
            ):
                state = row.state
                body = dict(row.body)
                notes = list(body.get("notes") or [])
        else:
            unpinned = row is not None and row.state == OutfitPlanState.PINNED
            state = OutfitPlanState.PROJECTED
            reserved = frozenset().union(
                *(t for d, t in pinned_tops.items() if d > day)
            )
            body, _ = await plan_reserved(
                deps,
                session,
                day,
                occasion,
                bike,
                projected=list(projection),
                reserved=reserved,
                use_model=False,
                snapshot=snapshot,
            )
            if unpinned:
                notes = body["notes"] = [UNPINNED_NOTE]
            mine, _ = await _body_day(session, day, body, snapshot)
            if mine is not None:
                stored_row = await store(deps, session, body, skip_worn=True)
                if stored_row is None:
                    # Worn since the snapshot: the wear record is the day.
                    worn_row = await adopt(day, occasion, bike)
                    if worn_row is None:  # gone since: no plan
                        state = OutfitPlanState.PROJECTED
                        body = {**body, "lead": None}
                    else:
                        state = worn_row.state
                        body = dict(worn_row.body)
                        notes = list(body.get("notes") or [])
                else:
                    snapshot.set_plan(stored_row)
                    if (
                        mode != "replace"
                        and stored_row.state == OutfitPlanState.PROJECTED
                        and stored_row.queue_state == OutfitPlanQueue.FAILED
                    ):
                        # An asked-for plan starts its model tries over: a
                        # failed row is not left failed under a "queued"
                        # day. (`store()` returned the row, so a row that
                        # is not failed has nothing to reset.)
                        await _rewrite(session, snapshot, stored_row, requeue=True)
                    current = snapshot.plan(day, occasion, bike)
                    waiting = current.queue_state if current is not None else None
                    if waiting == OutfitPlanQueue.WAITING:  # not a failed row
                        queued.append(day)
                    projection.append(mine)
                    history.append(mine)
                    if mine != old_day:
                        changed.append(mine)
            elif row is not None:
                spared = await _delete_locked(session, snapshot, row)
                if spared is not None:
                    # Not deleted: the row changed since the snapshot (a
                    # wore, or a pin). Say what the day is now (#1123).
                    state = spared.state
                    body = dict(spared.body)
                    notes = list(body.get("notes") or [])
                    await adopt(day, occasion, bike)
        out.append(
            {
                "day": day,
                "occasion": occasion,
                "bike": bike,
                "state": state.value,
                "plan": body,
                "notes": notes,
            }
        )
    moved = await follow_on(
        deps,
        session,
        profile,
        changed,
        week_span(start, profile["plan_day"]) + timedelta(days=6),
        after=start + timedelta(days=days - 1),
        snapshot=snapshot,
    )
    return {"days": out, "moved": moved, "queued": queued}


async def follow_on(
    deps: TodayDeps,
    session: AsyncSession,
    profile: dict[str, Any],
    changed: list[closet.ProjectedDay],
    through: date,
    after: date | None = None,
    keep: frozenset[date] = frozenset(),
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> list[date]:
    """After a plan change, plan again the later days that now repeat it
    (#563). `changed` is the days whose lead changed; the walk covers the
    days after `after` (default: the last changed day) up to `through`,
    today or later.

    - A projected, valid day that breaks a repeat rule (`_repeat_notes`)
      against a changed day is planned again by rules with the projection
      of the days before it, stored (`store()`, so it waits for the
      model), and joins `changed`, so the change carries forward. A
      failed day keeps its strikes (`store()`'s rule).
    - `keep`: days the walk passes over, such as the model's picks the
      week job has just stored, which the walk must not undo.
    - A pinned day is never moved; its repeat notes are rewritten.
    - A day that conflicts only with an unchanged day, a stale day and a
      worn day are left alone. Stale: a never answer does not cascade, and
      Plan my week (`fill`) fixes it.

    `snapshot` (#982), the one `make_week` loaded, answers every read and
    is kept current by `set_plan` after each write, so the walk runs no
    `expire_all` and no query but its writes. It must reach `through`.

    Returns the moved days."""
    if not changed:
        return []
    changed = sorted(changed, key=lambda p: p.day)
    # `store()` writes by SQL, so a row this session loaded earlier is
    # stale; the projection reads rows through `session.get`. A snapshot
    # is kept current instead (`set_plan` after each write).
    if snapshot is None:
        session.expire_all()
    day = (after or changed[-1].day) + timedelta(days=1)
    moved: list[date] = []
    while day <= through:
        current = day
        day += timedelta(days=1)
        if current < deps.today() or current in keep:
            continue
        occasion, bike = effective(
            profile, await _override_at(session, snapshot, current), current
        )
        row = await _plan_at(session, snapshot, current, occasion, bike)
        if row is None or row.state == OutfitPlanState.WORN:
            continue
        mine, tops = await _body_day(session, current, row.body, snapshot)
        if mine is None:
            continue
        if row.state == OutfitPlanState.PINNED:
            if await names_inactive(session, row.body, snapshot):
                continue  # GET /today unpins it; not this walk's business
            window = _window(profile)
            since = current - timedelta(days=window)
            earlier = [
                *(
                    await worn_history(session, since, current)
                    if snapshot is None
                    else snapshot.worn_history(since, current)
                ),
                *await _projection_before(deps, session, profile, current, snapshot),
            ]
            notes = with_weather_note(
                _repeat_notes(
                    mine, sorted(earlier, key=lambda p: p.day), profile, tops
                ),
                row.body,
            )
            body = dict(row.body)
            if notes:
                body["notes"] = notes
            else:
                body.pop("notes", None)
            if body != row.body:
                await _rewrite(session, snapshot, row, body=body)
            continue
        facts = None if snapshot is None else facts_from(snapshot, [row])
        if (await read_row(session, row, current, occasion, facts))[
            "stale"
        ] is not None:
            continue
        if not _repeat_notes(mine, changed, profile, tops):
            continue
        body, _ = await plan_reserved(
            deps,
            session,
            current,
            occasion,
            bike,
            projected=await _projection_before(
                deps, session, profile, current, snapshot
            ),
            reserved=await _later_pinned_tops(session, profile, current, snapshot),
            use_model=False,
            snapshot=snapshot,
        )
        replanned, _ = await _body_day(session, current, body, snapshot)
        if replanned is None or replanned == mine:
            # Nothing fits, or the re-plan picks the same outfit: the day
            # keeps the plan it had (not stored, not reported moved).
            continue
        stored_row = await store(deps, session, body, skip_worn=True)
        if stored_row is None:
            # Worn since the read: the wear record stays, not moved.
            if snapshot is None:
                session.expire_all()
                continue
            worn_row = await session.get(
                OutfitPlan, (current, occasion, bike), populate_existing=True
            )
            if worn_row is None:
                snapshot.drop_plan((current, occasion, bike))
            else:
                snapshot.set_plan(worn_row)
            continue
        if snapshot is None:
            session.expire_all()
        else:
            snapshot.set_plan(stored_row)
        moved.append(current)
        changed.append(replanned)
    return moved


async def _override_at(
    session: AsyncSession,
    snapshot: closet_snapshot.ClosetSnapshot | None,
    day: date,
) -> ClosetDayOverride | None:
    """`load_override`, or the snapshot's override for `day`."""
    if snapshot is None:
        return await load_override(session, day)
    return snapshot.override(day)


async def _plan_at(
    session: AsyncSession,
    snapshot: closet_snapshot.ClosetSnapshot | None,
    day: date,
    occasion: str,
    bike: bool,
) -> OutfitPlan | None:
    """The stored plan row for a key, or the snapshot's."""
    if snapshot is None:
        return await session.get(OutfitPlan, (day, occasion, bike))
    return snapshot.plan(day, occasion, bike)


async def _rewrite(
    session: AsyncSession,
    snapshot: closet_snapshot.ClosetSnapshot | None,
    row: OutfitPlan,
    *,
    body: dict[str, Any] | None = None,
    requeue: bool = False,
) -> bool:
    """Write a plan row a run decided about (#982, #1123): the
    new `body` and/or the queue back to `waiting` with no strikes. The
    row is read again locked (the snapshot is older than a Wore this may
    have landed since) and written only when it is still in the state,
    body and queue the decision was made on (a worn row decided as worn is
    written, as on main: its repeat notes; one that became worn is not).
    The snapshot, when there is one, takes the fresh row; the identity map
    holds the same object, so the caller's `row` is current too. Commits,
    so no row lock outlives the call. True when written."""
    key = (row.day, row.occasion, row.bike)
    state, before, queue = row.state, row.body, row.queue_state
    fresh = await session.get(
        OutfitPlan, key, with_for_update=True, populate_existing=True
    )
    written = (
        fresh is not None
        and fresh.state == state
        and fresh.body == before
        and fresh.queue_state == queue
    )
    if fresh is not None and written:
        if body is not None:
            fresh.body = body
        if requeue:
            fresh.queue_state = OutfitPlanQueue.WAITING
            fresh.queue_attempts = 0
            fresh.queue_note = None
    await session.commit()
    if snapshot is not None:
        if fresh is None:
            snapshot.drop_plan(key)
        else:
            snapshot.set_plan(fresh)
    return written


async def _delete_locked(
    session: AsyncSession,
    snapshot: closet_snapshot.ClosetSnapshot,
    row: OutfitPlan,
) -> OutfitPlan | None:
    """Delete the row of a day nothing fits any more, unless it was worn
    since the snapshot (the wear record stays) or changed (a pin or a body
    edit landed). Locked and read again. Returns the row it kept (the
    caller reports what it is now), or None when it was deleted or gone."""
    key = (row.day, row.occasion, row.bike)
    state, before = row.state, row.body
    fresh = await session.get(
        OutfitPlan, key, with_for_update=True, populate_existing=True
    )
    if (
        fresh is not None
        and fresh.state == state != OutfitPlanState.WORN
        and fresh.body == before
    ):
        await session.delete(fresh)
        snapshot.drop_plan(key)
        fresh = None
    elif fresh is None:
        snapshot.drop_plan(key)
    else:
        snapshot.set_plan(fresh)
    await session.commit()
    return fresh


async def _projection_before(
    deps: TodayDeps,
    session: AsyncSession,
    profile: dict[str, Any],
    day: date,
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> list[closet.ProjectedDay]:
    """What `make_week` would count as worn when planning `day`: the
    stored, unworn plans from today up to the day before it, inside the
    repeat window (worn days are already in the closet's wears)."""
    window = _window(profile)
    out: list[closet.ProjectedDay] = []
    for back in range(window, 0, -1):
        earlier = day - timedelta(days=back)
        if earlier < deps.today():
            continue
        occasion, bike = effective(
            profile, await _override_at(session, snapshot, earlier), earlier
        )
        row = await _plan_at(session, snapshot, earlier, occasion, bike)
        if row is None or row.state == OutfitPlanState.WORN:
            continue
        seeded, _ = await _body_day(session, earlier, row.body, snapshot)
        if seeded is not None:
            out.append(seeded)
    return out


async def _later_pinned_tops(
    session: AsyncSession,
    profile: dict[str, Any],
    day: date,
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> frozenset[str]:
    """The tops of the pinned plans after `day` inside the repeat window:
    what `make_week` reserves for an earlier day, for the drain."""
    window = _window(profile)
    until = day + timedelta(days=window)
    found = (
        await session.scalars(
            select(OutfitPlan).where(
                OutfitPlan.state == OutfitPlanState.PINNED,
                OutfitPlan.day > day,
                OutfitPlan.day <= until,
            )
        )
        if snapshot is None
        else snapshot.pinned_plans(day, until)
    )
    tops: set[str] = set()
    for later in found:
        if await names_inactive(session, later.body, snapshot):
            continue  # planned again, so it holds nothing
        tops |= (await _body_day(session, later.day, later.body, snapshot))[1]
    return frozenset(tops)
