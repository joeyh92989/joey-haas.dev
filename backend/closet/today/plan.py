"""The planner: one day's plan (`make_plan`), its single model call (`rank`) and
`store`, which writes the plan row and marks it waiting for the model or not.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import case, func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

import weather
from closet import domain as closet
from closet import rank as closet_rank
from closet import snapshot as closet_snapshot
from closet.looks_routes import liked_looks
from closet.today.base import (
    JOB_SKIP_FAILED,
    JOB_SKIP_TIME,
    MIN_CALL_SECONDS,
    NOTHING_TO_WEAR,
    WEARS_WINDOW_DAYS,
    _unprocessable,
)
from closet.today.deps import TodayDeps
from closet.today.reading import (
    _outfit_out,
    _weather_out,
    declined_today,
    feedback_in_force,
    load_pieces,
    pieces_from,
    recent_not_this,
    shortlist_images,
    worn_outfits,
)
from closet.wardrobe.base import OCCASIONS, RANK_IMAGES_KEY
from closet.wardrobe.profile_rules import load_profile, profile_out, rank_images_enabled
from llm import CallTrace, Image, LLMError, ModelUnavailable
from models import ClosetSetting, OutfitPlan, OutfitPlanQueue, OutfitPlanState
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)


async def rank_images_on(session: AsyncSession) -> bool:
    """`closet_settings["rank.images"]` (`{"enabled": bool}`): off unless
    set. Read by every plan, the nightly job's and the re-plans'."""
    return rank_images_enabled(await session.get(ClosetSetting, RANK_IMAGES_KEY))


async def rank(
    deps: TodayDeps,
    prompt: str,
    budget: dict[str, Any] | None = None,
    with_images: tuple[str, list[Image]] | None = None,
    photos_used: list[bool] | None = None,
    deadline: float | None = None,
    answered: list[str | None] | None = None,
) -> tuple[dict | None, str | None]:
    """One model call, or why there was none. Never raises.

    `with_images` is the same question as `prompt` with the shortlist's
    photos: tried first; when the model refuses the payload (not when it is
    unavailable), the text-only `prompt` is tried once, then it is the
    template as ever.

    `budget` is the nightly job's: once a call has failed (quota,
    overload, timeout) the rest of the run is the template.

    `deadline` is a `time.monotonic()` time (None: none, as for the
    request paths). Before each call, what is left of it is the call's
    `budget_seconds`; with under `MIN_CALL_SECONDS` left the call is
    skipped (`JOB_SKIP_TIME`), so the job ends inside the workflow's
    timeout.

    `photos_used` gets True appended when the answer came from the call
    with photos, so the plan can record whether it was ranked from them.
    `answered` gets the answering model's id appended (None when the
    provider cannot say)."""
    if deps.provider_factory is None:
        return None, "No model is configured"
    if budget is not None and budget.get("failed"):
        return None, JOB_SKIP_FAILED

    def out_of_time() -> bool:
        return deadline is not None and deadline - time.monotonic() < MIN_CALL_SECONDS

    async def call(*args: Any, **kwargs: Any) -> dict:
        """One model call, cut off at the deadline: the providers'
        timeouts are per phase, so only this bounds the whole call."""
        trace = CallTrace(len(kwargs.get("images") or []))
        kwargs["trace"] = trace
        try:
            if deadline is None:
                payload = await provider.complete_json(*args, **kwargs)
            else:
                left = deadline - time.monotonic()
                try:
                    payload = await asyncio.wait_for(
                        provider.complete_json(*args, budget_seconds=left, **kwargs),
                        timeout=left,
                    )
                except TimeoutError as error:
                    raise ModelUnavailable(
                        "The model did not answer in time (run deadline)"
                    ) from error
        except LLMError:
            trace.log_failure()
            raise
        # A trace given to the provider is the caller's to log.
        trace.log_answer(trace.answered_by or "gemini")
        if answered is not None:
            answered.append(trace.answered_by)
        return payload

    if out_of_time():
        return None, JOB_SKIP_TIME
    try:
        provider = deps.provider_factory()
        tried = False
        if with_images is not None:
            try:
                payload = await call(
                    with_images[0], closet_rank.SCHEMA, images=with_images[1]
                )
                tried = True
                if photos_used is not None:
                    photos_used.append(True)
            except ModelUnavailable:
                # Quota, overload, a timeout or a spent chain would fail the
                # text prompt the same way, and a second call could double
                # the wait (#661): the outer handler fails the budget.
                raise
            except LLMError as error:
                logger.warning("closet rank with images failed: %s", error)
        if not tried:
            if out_of_time():
                return None, JOB_SKIP_TIME
            payload = await call(prompt, closet_rank.SCHEMA)
    except LLMError as error:
        logger.warning("closet plan model call failed: %s", error)
        if budget is not None:
            budget["failed"] = True
        return None, _failure_note(str(error))
    except Exception as error:  # a malformed answer must not stop Today
        logger.exception("closet plan model call failed unexpectedly")
        return None, f"The model’s answer couldn’t be read ({type(error).__name__})"
    return payload, None


def _occasion(value: str | None, fallback: str) -> str:
    if value is None:
        return fallback
    if value not in OCCASIONS:
        raise _unprocessable(f"{value} is not an occasion")
    return value


async def make_plan(
    deps: TodayDeps,
    session: AsyncSession,
    day: date,
    occasion: str,
    bike: bool,
    *,
    lock_id: str | None = None,
    extra: closet.Piece | None = None,  # pyright: ignore[reportRedeclaration]
    not_this: list[str] | None = None,
    declined: frozenset[str] | None = None,
    budget: dict[str, Any] | None = None,
    deadline: float | None = None,
    projected: closet.Projection | None = None,
    reserved: frozenset[str] = frozenset(),
    use_model: bool = True,
    read: closet.WeatherRead | None = None,
    chosen: list[closet_rank.Outfit] | None = None,
    answered_by: str | None = None,
    collect: dict[str, Any] | None = None,
    snapshot: closet_snapshot.ClosetSnapshot | None = None,
) -> dict[str, Any]:
    """The plan's body for one day, occasion and bike; stores nothing.

    `chosen` is the week call's validated outfits for this day (#560): no
    model is called, the outfits are filled to three from the template
    and the body says `picked_by: "full"` with `answered_by`. Every body
    says how it was picked: `rules`, `quick` (the single-day call) or
    `full` (the week call). `collect`, when given, is filled with what the
    week call needs to ask about the day: `found`, `read`, `sentence`,
    `turned_down`.

    `read` is a given weather read (What-if's, #564), used in place of the
    day's cached hours; every other caller leaves it None.

    `projected` is the week engine's days already planned in this run:
    those before `day` count as wears for the repeat rules and are never
    stored as wears. `use_model=False` is the rule picks only: no model
    call and no provider built, `ranked_by` "template", no model note.
    `reserved` is the tops of later pinned days, excluded here; the week
    engine plans again without it when that leaves no lead or a short pool.

    `snapshot` (#982) answers every read from the week's snapshot: no
    query and no commit. It is rules-only (`use_model=True` raises): the
    Not-this reasons and the photo setting, which only the model reads, are
    not in it."""
    if snapshot is not None and use_model:
        raise ValueError("a snapshot plan is rules-only: use_model must be False")
    if snapshot is None:
        profile_row = await load_profile(session)
        profile = profile_out(profile_row)
        pieces, rows, photos = await load_pieces(session, day)
    else:
        profile = snapshot.profile
        pieces, rows, photos = pieces_from(snapshot, day)
    if projected:
        pieces = closet.with_projection(pieces, projected, day, WEARS_WINDOW_DAYS)
    if lock_id is not None and lock_id not in rows:
        raise _unprocessable("Only an active garment can be built around")
    if snapshot is None:
        turned = await feedback_in_force(session, day, occasion)
    else:
        turned = snapshot.feedback_for(day, occasion)
    request = closet.Request(
        day=day,
        occasion=occasion,
        bike=bike,
        repeat_top_days=profile["repeat_top_days"],
        repeat_outfit_weeks=profile["repeat_outfit_weeks"],
        lock=lock_id,
        extra=extra,
        excluded=frozenset(str(row.garment_id) for row, _ in turned) | reserved,
    )
    # A lock wins over feedback (the owner's newer choice): the prompt does
    # not call the locked piece turned down.
    turned_down = [
        (row.kind.value, label, row.occasion)
        for row, label in turned
        if str(row.garment_id) != lock_id
    ]
    if read is None:
        hours = (
            await weather.hours_for_day(session, day)
            if snapshot is None
            else snapshot.hours_for(day)
        )
        read = closet.read_weather(hours, day)
    since = day - timedelta(weeks=request.repeat_outfit_weeks)
    worn = (
        await worn_outfits(session, since, day - timedelta(days=1))
        if snapshot is None
        else snapshot.worn_outfits(since, day - timedelta(days=1))
    )
    recent = closet.recent_keys(worn, request, projected or ())
    recent |= (
        await declined_today(session, day, occasion, bike)
        if snapshot is None
        else snapshot.declined(day, occasion, bike)
    )
    if declined:
        recent = recent | {declined}
    if snapshot is None:
        reasons = (not_this or []) + await recent_not_this(session)
        # The photo setting is read here, with the rest, so the transaction it
        # opens ends at this commit: with it off (the default) nothing would
        # end it before the model call.
        images_on = use_model and await rank_images_on(session)
        liked = (
            await liked_looks(session, occasion, request.excluded - {lock_id})
            if use_model
            else []
        )
        # Done reading: no connection is held through the model call.
        await session.commit()
    else:
        # Only the model reads these, and a snapshot plan never calls it.
        reasons, images_on, liked = not_this or [], False, []

    found = closet.candidates(pieces, request, read)
    funnel = closet.funnel_out(closet.funnel(pieces, request, read, held=reserved))
    photos_used: list[bool] = []
    answered: list[str | None] = []
    sent = window = 0
    sentence = closet.read_sentence(read, bike, f"{day:%B}")
    if collect is not None:
        collect.update(
            found=found, read=read, sentence=sentence, turned_down=turned_down
        )
    if not closet.template(found, recent):
        outfits, note = [], NOTHING_TO_WEAR
    elif chosen is not None:
        outfits = closet_rank.top_up(chosen, found, recent)
        note = (
            f"it chose {len(chosen)}; the template filled the rest"
            if len(outfits) > len(chosen)
            else None
        )
    elif not use_model:
        outfits, note = closet.template(found, recent), None
    else:
        args = (found, request, read, sentence, profile, reasons)
        with_images = None
        if images_on:
            picks, images = await shortlist_images(session, found)
            await session.commit()
            if images:
                sent, window = len(images), len(closet_rank.image_window(found))
                with_images = (
                    closet_rank.build_prompt(
                        *args, images=picks, turned_down=turned_down, looks=liked
                    ),
                    images,
                )
        payload, note = await rank(
            deps,
            closet_rank.build_prompt(*args, turned_down=turned_down, looks=liked),
            budget,
            with_images,
            photos_used,
            deadline,
            answered,
        )
        outfits, note = closet_rank.outcome(payload, note, found, recent)
    # Null when ranked from text (setting off, the template, the text-only
    # retry, or an answer that fell to the template); else the photos sent
    # and the pieces in the photo window (top four a slot) without one.
    by_model = bool(outfits) and outfits[0].ranked_by == "model"
    if by_model and chosen is not None:
        picked_by, model_id = "full", answered_by
    elif by_model:
        picked_by, model_id = "quick", (answered[0] if answered else None)
    else:
        picked_by, model_id = "rules", None
    photo_note = (
        {"sent": sent, "without": window - sent}
        if photos_used and by_model and chosen is None
        else None
    )
    shaped = [_outfit_out(o, day, bike, photos, rows) for o in outfits]
    # Optional keys, absent when nothing is short and on plans stored
    # before they existed. `short` is the one source for how many fit.
    extra: dict[str, Any] = {}
    if found.short:
        extra["short"] = dict(found.short)
    # Only when a top really repeats across the lead and alternatives
    # (a short pool, or recent-outfit skips that forced it).
    tops = [g["id"] for o in shaped for g in o["garments"] if g["slot"] == "top"]
    locked_top = found.fixed is not None and found.fixed.category == "top"
    if not locked_top and len(tops) != len(set(tops)):
        extra["shared_top"] = True
    return {
        "day": day.isoformat(),
        "occasion": occasion,
        "bike": bike,
        "planned_at": datetime.now(UTC).isoformat(),
        "ranked_by": outfits[0].ranked_by if outfits else "template",
        "picked_by": picked_by,
        **({"answered_by": model_id} if by_model else {}),
        "model_note": note,
        "weather": _weather_out(read, bike, day),
        "lead": shaped[0] if shaped else None,
        "alternatives": shaped[1:],
        "footnote": {
            "active": found.active,
            "fit": found.fit,
            "skipped_recent": found.skipped_recent,
        },
        "lock": lock_id,
        "photos": photo_note,
        "relaxed": {slot: list(steps) for slot, steps in found.relaxed.items()},
        "funnel": funnel,
        **extra,
    }


def _upsert_guard(auto: bool, skip_worn: bool) -> ColumnElement[bool] | None:
    """The upsert's conflict `WHERE`. `auto` writes only a projected row.
    `skip_worn` never overwrites a worn one: the locked read found no row,
    so a row a wore marked worn since was inserted by someone else and its
    `worn_garments` was not carried over (#1123)."""
    if auto:
        return OutfitPlan.state == OutfitPlanState.PROJECTED
    if skip_worn:
        return OutfitPlan.state != OutfitPlanState.WORN
    return None


async def store(
    deps: TodayDeps,
    session: AsyncSession,
    body: dict[str, Any],
    *,
    auto: bool = False,
    skip_worn: bool = False,
) -> OutfitPlan | None:
    """Write the day's plan row; the stored row when written, else None.
    The row comes from the upsert's `RETURNING`, refreshed in the
    session's identity map, so a caller holds what the database now says
    (#982).

    None means nothing was written: `auto` skipped a pinned or worn row,
    `skip_worn` found the row worn, or (a narrow `auto` race, which
    returned True before #982) a pinned row inserted concurrently made the
    upsert's `WHERE` match nothing. `skip_worn` is for the callers
    that can plan over a day a Wore this reaches meanwhile (#1123): the
    week planner (a wore after its snapshot), `follow_on` (with or
    without a snapshot) and `get_today`'s unpin path (a wore during the
    plan). A worn row is the day's record, so
    nothing is written and the lock is released, and the upsert's
    conflict branch also leaves a row worn since the locked read. The
    caller reads the worn row from the session. Every other caller leaves
    it off and a worn row is kept worn, as below.

    `auto` (the nightly step) never overwrites a pinned or worn row. An
    explicit write resets a pinned row to projected, and keeps a worn row
    worn (with its `worn_garments`): the wear record is the truth.

    The plan queue (#558): a plan without a model answer, for today or
    later and not worn, waits for the drain; a model answer clears the
    queue. Storing again keeps a waiting row's strikes, and a failed row
    stays failed: only a model answer clears it."""
    values = {
        "day": date.fromisoformat(body["day"]),
        "occasion": body["occasion"],
        "bike": body["bike"],
        "body": body,
    }
    # Locked and populate_existing: the row may be in the session from before the
    # model call, whose wait held no transaction, so a pin, a wear or a
    # queue change made meanwhile must be read again, not taken from the
    # identity map.
    existing = await session.get(
        OutfitPlan,
        (values["day"], values["occasion"], values["bike"]),
        with_for_update=True,
        populate_existing=True,
    )
    if existing is not None:
        if auto and existing.state != OutfitPlanState.PROJECTED:
            # Ends the transaction, so the row lock is not held until the
            # caller's next commit (#1330). Not a rollback, which would
            # expire what the caller has loaded.
            await session.commit()
            return None
        if skip_worn and existing.state == OutfitPlanState.WORN:
            await session.commit()
            return None
        if existing.state == OutfitPlanState.WORN and existing.body.get(
            "worn_garments"
        ):
            body = {**body, "worn_garments": existing.body["worn_garments"]}
            values["body"] = body
    queue: dict[str, Any] = {
        "queue_state": OutfitPlanQueue.NONE,
        "queue_attempts": 0,
        "queue_note": None,
    }
    worn = existing is not None and existing.state == OutfitPlanState.WORN
    if body.get("ranked_by") != "model" and values["day"] >= deps.today() and not worn:
        queue["queue_state"] = OutfitPlanQueue.WAITING
        if existing is not None and existing.state == OutfitPlanState.PROJECTED:
            queue["queue_attempts"] = existing.queue_attempts
            queue["queue_note"] = existing.queue_note
            if existing.queue_state == OutfitPlanQueue.FAILED:
                queue["queue_state"] = OutfitPlanQueue.FAILED
    elif worn and body.get("ranked_by") != "model":
        queue = {}  # a worn row is the record: its queue is left alone
    stored_row = await session.scalar(
        insert(OutfitPlan)
        .values(**values, **queue)
        .on_conflict_do_update(
            index_elements=[OutfitPlan.day, OutfitPlan.occasion, OutfitPlan.bike],
            set_={
                **queue,
                "body": body,
                "planned_at": func.now(),
                "state": case(
                    (
                        OutfitPlan.state == OutfitPlanState.PINNED,
                        OutfitPlanState.PROJECTED,
                    ),
                    else_=OutfitPlan.state,
                ),
            },
            where=_upsert_guard(auto, skip_worn),
        )
        .returning(OutfitPlan)
        .execution_options(populate_existing=True)
    )
    await session.commit()
    return stored_row
