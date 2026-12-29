"""The nightly job routes: `POST /jobs/plan` and `POST /jobs/week`, with the steps each
runs.
"""

from __future__ import annotations

import logging
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

import weather
from closet import domain as closet
from closet import rank as closet_rank
from closet import week as closet_week
from closet.schemas import PlanJobOut, WeekJobOut
from closet.today.base import (
    JOB_DEADLINE_S,
    PLAN_STATUS_KEY,
    WEEK_STATUS_KEY,
    _without_weather_notes,
    is_weather_note,
    weather_note,
    week_span,
)
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.facts import kept_lock
from closet.today.plan import make_plan, store
from closet.today.queue import _current, _drain, _waiting_count
from closet.today.reading import effective, load_override, shortlist_images, stored_read
from closet.today.week import (
    _body_day,
    _later_pinned_tops,
    _projection_before,
    follow_on,
    make_week,
    plan_reserved,
)
from closet.wardrobe.base import OCCASIONS
from closet.wardrobe.profile_rules import load_profile, profile_out
from core.deps import put_setting, require_lock
from llm import CallTrace, LLMError
from models import ClosetSetting, OutfitPlan, OutfitPlanQueue, OutfitPlanState
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

router = new_router()


async def _write_status(session: AsyncSession, summary: dict[str, Any]) -> None:
    await put_setting(session, ClosetSetting, PLAN_STATUS_KEY, summary)
    await session.commit()


@router.post("/jobs/plan", response_model=PlanJobOut)
async def plan_job(
    session: AsyncSession = Depends(get_session), deps: TodayDeps = Depends(get_deps)
) -> dict[str, Any]:
    """The nightly step: tomorrow's plans, one per occasion chip in the
    profile's default week (tomorrow's default first), each with
    tomorrow's default bike and one model call. Writes `plan.last_run`."""
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        at = datetime.now(UTC).isoformat()
        try:
            return await _plan_tomorrow(deps, session, at)
        except Exception as error:
            logger.exception("closet plan job failed")
            await session.rollback()
            await _write_status(
                session,
                {
                    "at": at,
                    "state": "failed",
                    "ok": False,
                    "note": f"{type(error).__name__}: {error}"[:300],
                },
            )
            raise


async def _plan_tomorrow(
    deps: TodayDeps, session: AsyncSession, at: str
) -> dict[str, Any]:
    day = deps.today() + timedelta(days=1)
    profile = profile_out(await load_profile(session))
    occasion, bike = effective(profile, await load_override(session, day), day)
    week = [o for o in profile.get("weekly_occasions") or [] if o in OCCASIONS]
    budget: dict[str, Any] = {"failed": False}
    deadline = time.monotonic() + JOB_DEADLINE_S
    plans = []
    tried: set[tuple[date, str, bool]] = set()
    for chip in dict.fromkeys([occasion, *week]):
        kept = await session.get(OutfitPlan, (day, chip, bike))
        redo = (
            kept is not None
            and kept.state == OutfitPlanState.PROJECTED
            and kept.body.get("ranked_by") == "model"
            and kept.queue_state == OutfitPlanQueue.WAITING
        )
        full = (
            kept is not None
            and kept.state == OutfitPlanState.PROJECTED
            and kept.body.get("picked_by") == "full"
        )
        if kept is not None and (
            redo or full or kept.state != OutfitPlanState.PROJECTED
        ):
            # The week job's full pick (#560) is kept as a pinned row is:
            # re-planning it with the quick model would overwrite it, and a
            # failed call would turn it into a rule pick. (Weather-driven
            # re-plans happen in the week job, `_plan_week`, #561.) A pinned
            # or worn row is the owner's or the record: the nightly step
            # plans around it, never over it (#557). A model
            # plan waiting again is a redo (#563): the drain below asks the
            # model for it, and a failed call must leave the plan on screen,
            # which a chip plan stored over it would not.
            plans.append(
                {
                    "occasion": chip,
                    "ranked_by": kept.body.get("ranked_by"),
                    "note": None,
                }
            )
            continue
        plan = await make_plan(
            deps, session, day, chip, bike, budget=budget, deadline=deadline
        )
        tried.add((day, chip, bike))  # the drain below does not ask it again
        if plan["lead"] is not None:
            await store(deps, session, plan, auto=True)
        plans.append(
            {
                "occasion": chip,
                "ranked_by": plan["ranked_by"] if plan["lead"] else None,
                "note": plan["model_note"],
            }
        )
    # The queue shares the nightly deadline; rows asked above wait for
    # tomorrow night (or the button).
    if budget["failed"]:
        # The model just failed (quota, overload, timeout): another call
        # would only strike an unrelated row for the same outage.
        queue = {
            "ranked": 0,
            "struck": 0,
            "failed": 0,
            "waiting": await _waiting_count(deps, session, day),
            "skipped": "The model failed earlier in this run",
        }
    else:
        queue = {
            **await _drain(
                deps,
                session,
                profile["plan_budget"],
                deadline,
                sent=tried,
                first_day=day,
            ),
            "skipped": None,
        }
    if all(p["ranked_by"] is None for p in plans):
        state = "empty"
    elif all(p["ranked_by"] in ("model", None) for p in plans):
        state = "ok"
    else:
        state = "template"
    summary = {
        "at": at,
        "state": state,
        # The run did its job even on the template: every chip has a
        # plan. `ok` is false only when it raised; the reason a plan is
        # the template's is in `note`.
        "ok": True,
        "day": day.isoformat(),
        "occasion": occasion,
        "bike": bike,
        "ranked_by": plans[0]["ranked_by"],
        "note": next((p["note"] for p in plans if p["note"]), None),
        "plans": plans,
        "queue": queue,
    }
    await _write_status(session, summary)
    logger.info("closet plan: %s", summary)
    return summary


async def _write_week_status(session: AsyncSession, summary: dict[str, Any]) -> None:
    await put_setting(session, ClosetSetting, WEEK_STATUS_KEY, summary)
    await session.commit()


@router.post("/jobs/week", response_model=WeekJobOut)
async def week_job(
    session: AsyncSession = Depends(get_session), deps: TodayDeps = Depends(get_deps)
) -> dict[str, Any]:
    """The nightly step that plans the week in one model call (#560).

    It acts only on the night before the profile's `plan_day`: the rule
    week for the seven days from that day (`fill`: pinned, worn and valid
    stored days are kept), then one call on the judgement order for the
    days that are neither pinned nor worn. Each valid answer is stored as
    a `full` model plan; a day that did not hold up, or no answer at all
    (an outage, no model), keeps its rule pick, waiting for the drain, and
    earns no strike. Any other night re-plans the projected days whose
    weather moved and notes the pinned ones (#561). Writes `week.last_run`;
    409 when busy."""
    require_lock(deps.lock, detail="Planning is already running")
    async with deps.lock:
        ran_at = datetime.now(UTC).isoformat()
        try:
            return await _plan_week(deps, session, ran_at)
        except Exception as error:
            logger.exception("closet week job failed")
            await session.rollback()
            await _write_week_status(
                session,
                {
                    "ran_at": ran_at,
                    "acted": True,
                    "ok": False,
                    "days_full": 0,
                    "days_rules": 0,
                    "replanned": 0,
                    "moved": 0,
                    "pinned_notes": 0,
                    "model": None,
                    "note": f"{type(error).__name__}: {error}"[:300],
                },
            )
            raise


async def _rank_days(
    deps: TodayDeps,
    session: AsyncSession,
    profile: dict[str, Any],
    keys: list[tuple[date, str, bool]],
    summary: dict[str, Any],
    stored_days: list[closet.ProjectedDay] | None = None,
) -> dict[str, int]:
    """Build a `closet.week.Day` for each (day, occasion, bike) key, ask
    the judgement model once for all of them, and store each valid answer
    as a `full` plan (#560). The planning night passes every unpinned day
    of the week; the other nights pass only the days whose weather moved
    (#561). One call, none when `keys` is empty.

    Sets `model`, `call_failed` and, when the call did not happen or did
    not answer, `note` on `summary`. Nothing is stored for a day whose
    answer did not hold up, or for any day when the call failed: the plan
    it had stays, and no strike is written. Returns `asked`, `stored`
    (`days_full`), `changed` (pinned, worn or no longer the day's chip
    during the call), `emptied` and `verdicts` counts. `stored_days`, when
    given, collects each stored day's projection, for `follow_on`."""
    asked: list[closet_week.Day] = []
    context: dict[date, dict[str, Any]] = {}
    thumbs: dict[str, bytes | None] = {}  # one resize per piece per run
    for day, occasion, bike in keys:
        row = await session.get(OutfitPlan, (day, occasion, bike))
        lock_id = await kept_lock(session, row.body) if row is not None else None
        projected = await _projection_before(deps, session, profile, day)
        collected: dict[str, Any] = {}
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
            collect=collected,
        )
        found, read = collected["found"], collected["read"]
        picks, images = await shortlist_images(session, found, thumbs)
        listed = closet_rank.numbered(found)
        asked.append(
            closet_week.Day(
                day=day,
                occasion=occasion,
                bike=bike,
                found=found,
                weather=(
                    f"morning low {read.low}°F, afternoon high {read.high}°F. "
                    f"{collected['sentence']}"
                    if read.forecast
                    else f"no forecast; a typical day is {read.low}°F to {read.high}°F."
                ),
                turned_down=collected["turned_down"],
                thumbs={
                    listed[i][1].id: image
                    for i, image in zip(picks, images, strict=True)
                },
                profile=profile,
                forecast_hours=len(read.hours),
                forecast=bool(read.forecast),
            )
        )
        context[day] = {
            "occasion": occasion,
            "bike": bike,
            "lock_id": lock_id,
            "projected": projected,
            "held": held,
        }
    counts = {
        "asked": len(asked),
        "stored": 0,
        "changed": 0,
        "emptied": 0,
        "verdicts": 0,
    }
    # Done reading: no connection is held through the model call.
    await session.commit()
    verdicts: list[dict[str, Any]] = []
    model: str | None = None
    if not asked:
        return counts
    if deps.judgement_factory is None:
        summary["note"] = "No model is configured"
    else:
        text, images, _ = closet_week.week_prompt(asked)
        trace = CallTrace(len(images))
        try:
            provider: Any = deps.judgement_factory()
            payload = await provider.complete_json(
                text,
                closet_week.week_schema(len(asked)),
                images=images or None,
                trace=trace,
            )
            model = trace.answered_by
            trace.log_answer(model or "gemini")
            verdicts = closet_week.validate_week(payload, asked)
        except LLMError as error:
            trace.log_failure()
            logger.warning("closet week model call failed: %s", error)
            summary["note"] = _failure_note(str(error))
            summary["call_failed"] = True
        except Exception as error:  # a malformed answer must not stop the job
            logger.exception("closet week answer unusable")
            summary["note"] = (
                f"The model’s answer couldn’t be read ({type(error).__name__})"
            )
            summary["call_failed"] = True
    counts["verdicts"] = len(verdicts)
    for verdict, day in zip(verdicts, asked, strict=False):
        if not verdict["ok"]:
            continue
        seen = context[day.day]
        body = await make_plan(
            deps,
            session,
            day.day,
            seen["occasion"],
            seen["bike"],
            lock_id=seen["lock_id"],
            projected=seen["projected"],
            reserved=seen["held"],
            use_model=False,
            chosen=verdict["outfits"],
            answered_by=model,
        )
        key = (day.day, seen["occasion"], seen["bike"])
        if key not in await _current(deps, session, profile, [key]):
            counts["changed"] += 1  # an override moved the day's chip
        elif body["lead"] is None:
            counts["emptied"] += 1  # nothing fits the day any more
        # `auto`: a day pinned or worn during the call is the owner's.
        elif await store(deps, session, body, auto=True):
            counts["stored"] += 1
            if stored_days is not None:
                mine, _ = await _body_day(session, day.day, body)
                if mine is not None:
                    stored_days.append(mine)
        else:
            counts["changed"] += 1
    summary["model"] = model
    return counts


def _outcome_notes(counts: dict[str, int]) -> list[str]:
    notes = []
    if counts["changed"]:
        noun = "day was" if counts["changed"] == 1 else "days were"
        notes.append(f"{counts['changed']} {noun} pinned or worn during the call")
    if counts["emptied"]:
        noun = "day has" if counts["emptied"] == 1 else "days have"
        notes.append(f"{counts['emptied']} {noun} nothing that fits any more")
    return notes


async def _weather_check(
    session: AsyncSession, profile: dict[str, Any], first: date, last: date
) -> tuple[list[tuple[date, str, bool]], int]:
    """Against tonight's read, for the days `first`..`last` (#561): the
    keys of the projected days whose weather moved past the threshold
    (`closet.domain.weather_moved`), and the number of pinned days that now carry
    a weather note. A pinned day is never changed but for that note, which
    replaces last night's; a worn day and a day with no stored read are
    left alone."""
    hours = await weather.hours_for_day(session, first, last)
    moved: list[tuple[date, str, bool]] = []
    noted = 0
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        occasion, bike = effective(profile, await load_override(session, day), day)
        key = (day, occasion, bike)
        # `populate_existing`: the run may have loaded the row long ago.
        row = await session.get(OutfitPlan, key, populate_existing=True)
        if row is None or row.state == OutfitPlanState.WORN:
            continue
        if row.state == OutfitPlanState.PROJECTED and any(
            is_weather_note(n) for n in row.body.get("notes") or []
        ):
            # A note left from a pin (or an old night) on a day that is
            # not pinned: it no longer says anything true. Locked and read
            # again first, so a Wore this made since the read above is not
            # written over: it takes only `wore_lock`, so it can land when
            # this run crosses midnight. Pin, swap, apply-a-look and override
            # take `job_lock`, which the job holds; the other states are
            # checked defensively.
            row = await session.get(
                OutfitPlan, key, with_for_update=True, populate_existing=True
            )
            if (
                row is not None
                and row.state == OutfitPlanState.PROJECTED
                and any(is_weather_note(n) for n in row.body.get("notes") or [])
            ):
                row.body = _without_weather_notes(row.body)
            await session.commit()
            if row is None or row.state == OutfitPlanState.WORN:
                continue
        before = stored_read(row.body)
        if before is None:
            continue
        after = closet.read_weather(hours, day)
        shifted, why = closet.weather_moved(before, after, bike)
        if row.state == OutfitPlanState.PINNED:
            note = weather_note(closet.weather_change(before, after))
            # Locked and read again, as `store()` does: a swap or an unpin
            # made since the read above must not be written over.
            fresh = await session.get(
                OutfitPlan,
                key,
                with_for_update=True,
                populate_existing=True,
            )
            if fresh is not None and fresh.state == OutfitPlanState.PINNED:
                body = _without_weather_notes(fresh.body)
                if shifted:
                    body["notes"] = [*body.get("notes", []), note]
                    noted += 1
                if body != fresh.body:
                    fresh.body = body
            await session.commit()
        elif shifted and row.body.get("lead"):
            logger.info("closet week: %s moved (%s)", day, why)
            moved.append(key)
    return moved, noted


async def _plan_week(
    deps: TodayDeps, session: AsyncSession, ran_at: str
) -> dict[str, Any]:
    profile = profile_out(await load_profile(session))
    start = deps.today() + timedelta(days=1)
    summary: dict[str, Any] = {
        "ran_at": ran_at,
        "acted": False,
        "days_full": 0,
        "days_rules": 0,
        "replanned": 0,
        "moved": 0,
        "pinned_notes": 0,
        "model": None,
        "call_failed": False,
        "note": "Not the night before the planning day",
    }
    if start.weekday() != profile["plan_day"]:
        # Not the planning night: follow the weather over the rest of the
        # planned week (#561).
        last = week_span(start, profile["plan_day"]) + timedelta(
            days=closet_week.WEEK_DAYS - 1
        )
        moved, summary["pinned_notes"] = await _weather_check(
            session, profile, start, last
        )
        summary["moved"] = len(moved)
        if moved or summary["pinned_notes"]:
            # Counts speak for the night; a reason follows only when
            # something went wrong.
            summary["note"] = None
        if moved:
            stored_days: list[closet.ProjectedDay] = []
            counts = await _rank_days(
                deps, session, profile, moved, summary, stored_days
            )
            summary["replanned"] = counts["stored"]
            notes = _outcome_notes(counts)
            if notes:
                summary["note"] = "; ".join(notes)
            elif counts["verdicts"] and not counts["stored"]:
                summary["note"] = "No re-planned day held up"
            if stored_days:
                # A re-planned day may now repeat a later day's top (#563):
                # plan those again, leaving the model's picks as stored.
                await follow_on(
                    deps,
                    session,
                    profile,
                    stored_days,
                    last,
                    after=min(p.day for p in stored_days),
                    keep=frozenset(p.day for p in stored_days),
                )
        await _write_week_status(session, summary)
        return summary
    summary["acted"] = True
    summary["note"] = None
    # The rule week is the base: `fill` keeps pinned, worn and valid stored
    # days, so a failed call leaves exactly the week the queue drains.
    used: dict[str, Any] = {}
    week = await make_week(
        deps, session, start, closet_week.WEEK_DAYS, "fill", used=used
    )
    # One profile from end to end (#1123): the week's keys came from the
    # snapshot's profile, so ranking and the weather check use that one,
    # not the read at the top of the job. A weekly-pattern PATCH between
    # the two reads would make `_current` call those days stale.
    profile = used["profile"]
    keys = [
        (entry["day"], entry["occasion"], entry["bike"])
        for entry in week["days"]
        # pinned and worn are the owner's; no lead: no ranking
        if entry["state"] == OutfitPlanState.PROJECTED.value
        and entry["plan"].get("lead")
    ]
    counts = await _rank_days(deps, session, profile, keys, summary)
    if not keys:
        summary["note"] = "Nothing to rank: every day is pinned, worn or empty"
    summary["days_full"] = counts["stored"]
    summary["days_rules"] = counts["asked"] - counts["stored"] - counts["changed"]
    notes = _outcome_notes(counts)
    if notes:
        summary["note"] = "; ".join(notes)
    elif counts["verdicts"] and not counts["stored"]:
        summary["note"] = "No day of the answer held up"
    # Pinned days only get a note, after the week is planned around them.
    _, summary["pinned_notes"] = await _weather_check(
        session, profile, start, start + timedelta(days=closet_week.WEEK_DAYS - 1)
    )
    await _write_week_status(session, summary)
    logger.info("closet week: %s", {**summary, "note": summary["note"]})
    return summary
