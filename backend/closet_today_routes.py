"""Today: the day's outfit plan, its re-plans, Wore this and the nightly plan.

- **A plan is one row per day x occasion x bike** (`outfit_plans`), its
  `body` the whole answer the page renders: the weather read, the lead and
  two alternatives, `ranked_by`, `model_note` and the footnote. GET
  `/today` answers the stored plan, or plans on open and stores it; POST
  `/plan` re-plans (an occasion chip, Build around, Not this) and
  overwrites it. GET re-plans a stored plan that names an inactive garment
  (keeping a still-active Build-around lock); `stored_only` lets the Home
  card read without planning and answers no plan when the stored one is stale.
- **One model call per plan**, Discover's contract (`rank`, never raises):
  `closet.py` filters and ranks, `closet_rank.py` asks the model to choose
  by indices, and any failure is the template plan with the reason in
  `model_note`. Nothing is read from the database during the call.
- **Not this** stores the turned-down lead as an `outfits` row with
  `not_this` set and no `wears`, so the reason is kept as feedback (the
  prompt reads the five most recent) without counting as worn. Every
  history read below takes `not_this IS NULL` only.
- **Match this** (`POST /match`) tags one photo in one call and plans
  around it as a transient garment: nothing is written. `POST
  /garments/from-match` (Save as owned) is the only way it persists.
- **Wore this** (`POST /wore`) writes one `outfits` row and a `wears` row
  per garment for today in Denver. A second Wore this the same day (the
  "Change" path) replaces the first, wears and all. A `day` within the last 14
  days backfills a missed day (under `job_lock`, then `follow_on`; answers
  `{worn, moved}`) and `DELETE /wore/{day}` undoes one (#833).
- **The nightly step** (`POST /jobs/plan`, a job route) plans tomorrow once
  per occasion chip in the profile's default week, with tomorrow's default
  bike, so Today paints from a stored row whichever chip is pressed; it
  then drains the plan queue (#558) on the same 270 s deadline, unless the
  night's model already failed (`queue.skipped`), and writes `plan.last_run`.
- **The weekly baseline** (#560): `POST /jobs/week` (a job route, under
  `job_lock`) acts only on the night before the profile's `plan_day`: the rule
  week (`make_week`, `fill`), then one call on the judgement order
  (`judgement_factory`, `closet_week.py`) for the days neither pinned nor worn,
  each valid day stored as a model plan (`picked_by: "full"`), the others left
  as their rule pick, `waiting`, no strike. It writes `week.last_run`.
  On every other night (#561) it follows the weather over the rest of the
  planned week: a projected day whose stored read moved past
  `closet.weather_moved` is re-planned with all the others in one call (a
  failed call keeps each day's plan), and a pinned day gets a weather note
  ("12 degrees colder than when you pinned this"), never a change. The run
  counts them as `replanned` and `pinned_notes`.
  Every plan body says how it was picked: `picked_by` `rules` | `quick` |
  `full`, and model plans `answered_by`.

- **The plan queue** (#558): a plan stored without a model answer is
  `waiting`; `POST /plans/queue/run` ("Try now" on Today, not a job route)
  gives the next waiting plan one model call under `job_lock`, 409 when busy.

- **Week plans** (#557): `POST /week/plan` plans 1-7 days with the rule picks
  only (no model call), each day seeing the earlier ones as projected wears;
  pinned and worn rows are kept. It runs under `job_lock` (409 when busy) and is
  not a job route. `POST /plans/{day}/pin` pins or unpins a day (404 without a
  plan, 409 when worn). `GET /days`, `PUT` and `DELETE /days/{day}` read and
  set the per-day occasion and bike override (today..+14, NULL falls back to
  the weekly pattern; PUT replaces the whole override); `effective()` picks
  the day's row. A change of override unpins a pinned row under the old key
  (`unpinned`) and is 409 on a worn one. Wore this marks the day's plan `worn`
  and records `worn_garments`. The nightly step and GET /today never
  overwrite a pinned or worn row; an explicit re-plan unpins. `make_week`
  plans over one `ClosetSnapshot` (#982, `closet_snapshot.py`) instead of
  reading the closet per day, and commits per day: a failed run leaves earlier
  days stored, a re-run converges.
  `POST /week/plan` takes a `mode` (#563): `replace` (default), `fill` (keep
  every valid plan, model-ranked ones too) or `redo` (keep the stored plan and
  queue it again: `waiting`, strikes reset, a `failed` day included), and
  answers `moved` (later days the follow-on check planned again because they
  now repeat a changed day; `follow_on` never moves a pinned or stale day) and
  `queued` (days now waiting for the model).
  `POST /plans/{day}/swap` (#563) puts a server-built tile in the stored lead,
  records the original in `lead.swaps`, pins the day and runs `follow_on`;
  it takes `job_lock` (409 when busy), reads the row `FOR UPDATE` and is not
  a job route. `POST /plans/{day}/look` (#835) applies a saved look the same
  way (the plan row, then the look, then its garments, all locked; the lead
  becomes the look's pieces and the day is pinned). `PUT` / `DELETE /days/{day}`
  take `wore_lock(day)`, then
  `job_lock` (409 when busy), and read the old row `FOR UPDATE` (#1027).
  `GET /candidates?day=` reads that day's forecast, feedback and projection.
  `GET /week?day=` (#562) is the read: the seven stored rows of the week holding
  `day` (Sunday first), each with its queue fields, notes and a `stale` label
  (`inactive`, `laundry` or `turned_down`), plus the cached weather. It plans,
  stores and deletes nothing, takes no `job_lock` and is not a job route.
  `GET /whatif` (#564) is What-if: `make_plan(use_model=False)` for a day, an
  occasion, a bike and optionally typed `low` and `high`, answered and stored
  nowhere. No model, no `store`, no `job_lock`, not a job route.

- **The plan queue** (#558): `store()` marks a plan stored without a model
  answer (the week engine's rows, a day-plan whose model call failed or was
  skipped, `use_model=False`) `waiting` when it is for today or later and not
  worn; a model answer sets `none`. `_drain(session, budget, deadline)` gives
  each waiting row (attempts < 3, by day) one model call, once per run; an
  unusable answer or another non-transient error is a strike with a note, the
  third makes the row `failed` (the note then the cause alone). An outage
  (quota, rate limit, overload, 5xx, timeout, unreachable), no time and no
  model stop the run with no strike, the row left waiting. The nightly step
  drains from tomorrow after its plans with `plan_budget` and the same
  deadline (`plan.last_run.queue`); `POST /plans/queue/run` ("Try now" on
  Today) drains one call from today under `job_lock` (409 when busy; not a
  job route). The nightly step plans no chip over a model-ranked plan that is
  waiting again (a redo, #563): the drain asks the model for it, and a failed
  call leaves the plan on screen.

Admin only, at the router. A separate module from `closet_routes.py`, which
owns garments, the profile and tagging; this one reads those and writes
only plans, outfits, wears and day overrides (and a garment on Save as owned).
Spec and plan: docs/planning/2026-11-09-outfit-design.md (PR C, task 14).
"""

from __future__ import annotations

import asyncio
import contextlib
import copy
import json
import logging
import time
import uuid
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal, cast

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
)
from pydantic import BaseModel, Field
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

import closet
import closet_rank
import closet_snapshot
import closet_tag
import closet_week
import weather
from closet_images import (
    LONG_EDGE,
    ClosetImageError,
    make_thumbnail,
    read_capped,
    resize_webp,
)
from closet_looks_routes import liked_looks
from closet_routes import (
    DEFAULT_WEEK,
    OCCASIONS,
    RANK_IMAGES_KEY,
    _image_url,
    derived_dirty,
    garment_out,
    load_profile,
    owner_today,
    profile_out,
    rank_images_enabled,
)
from closet_schemas import (
    CandidatesOut,
    FeedbackListOut,
    FeedbackOut,
    GarmentOut,
    HistoryOut,
    PlanJobOut,
    QueueRunTargetOut,
    TodayOut,
    WeekJobOut,
    WoreOut,
)
from core.auth import require_admin
from db import release_transaction, rowcount, scalar_count
from importer import ACCEPTED_MEDIA_TYPES
from llm import (
    CallTrace,
    Image,
    LLMError,
    LLMProvider,
    ModelUnavailable,
)
from models import (
    ClosetDayOverride,
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentStatus,
    GarmentTagSource,
    Look,
    LookGarment,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
    OutfitSource,
    Wear,
)
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

PLAN_STATUS_KEY = "plan.last_run"
WEEK_STATUS_KEY = "week.last_run"
THUMB_EDGE = LONG_EDGE  # the grid rendition
TRANSIENT_ID = "match"
WEARS_WINDOW_DAYS = 30
# PUT/DELETE /days/{day} take today or a day up to this many days ahead.
OVERRIDE_DAYS_AHEAD = 14
# Wore this can fill in, and undo, a day this many days back (#833).
WORE_DAYS_BACK = 14
# POST /feedback takes today or a day up to this many days ahead: every day
# the Week page can edit (#563; it was 7).
FEEDBACK_DAYS_AHEAD = OVERRIDE_DAYS_AHEAD
# GET /week answers a day from this many days back to OVERRIDE_DAYS_AHEAD ahead.
WEEK_READ_BACK = 7
WEEK_READ_AHEAD = OVERRIDE_DAYS_AHEAD
# GET /whatif (#564) answers a day from WEEK_READ_BACK back to this many days ahead.
WHATIF_AHEAD = 365
# The temperatures it accepts, °F.
WHATIF_TEMP_MIN, WHATIF_TEMP_MAX = -20, 110
# GET /days answers at most this many dates.
DAYS_RANGE_MAX = 31
WEEK_DAYS_MAX = 7
# The look-back the week engine seeds its projection from, in days.
WEEK_LOOKBACK_MAX = 28
UNPINNED_NOTE = "Unpinned: a piece is no longer in the closet"
# A pinned plan on Today names a piece now in the wash (#829).
LAUNDRY_UNPINNED_NOTE = "Unpinned: a piece is in the wash"
# A pinned day's weather note (#561) is "12 degrees colder than when you pinned
# this". The ending identifies it: a nightly run replaces it, every other
# writer of a pinned day's notes keeps it.
WEATHER_NOTE_ENDING = " than when you pinned this"
NOTHING_TO_WEAR = "Nothing in the closet fits today yet"
# The nightly job must finish inside nightly.yml's 300 s curl timeout. Its
# model calls share one deadline this many seconds after the job starts: each
# call is given only what is left, and with under MIN_CALL_SECONDS left the
# chip is planned from the template without a call.
JOB_DEADLINE_S = 270
MIN_CALL_SECONDS = 20
# A waiting plan the model fails on this many times is `failed` (#558).
QUEUE_STRIKES = 3
JOB_SKIP_FAILED = "Planned from the template: the model failed earlier in this run"
JOB_SKIP_TIME = "Planned from the template: the run was out of time for the model"
# What `rank` says when no call was made: no strike, and the drain stops.
NO_CALL_NOTES = (
    JOB_SKIP_TIME,
    "No model is configured",
    "No model key is set on the API service",
)
# The wording `recommendations_routes._failure_note` gives an outage.
OUTAGE_MARKERS = (
    "used up",  # Gemini's daily quota
    "quota",
    "rate limit",
    "overloaded",
    "failed with http 5",  # a 5xx
    "did not answer in time",  # a timeout, and the run deadline's cutoff
    "could not be reached",  # the network
)


def is_outage(note: str | None) -> bool:
    """True when a model note names an outage rather than a bad answer.

    An outage (quota, rate limit, overload, a 5xx, a timeout including the
    run deadline's cutoff, an unreachable model) says nothing about the row
    that happened to be asked: the drain stops with no strike and leaves it
    waiting. Anything else -- an unreadable or unusable answer, a refused key,
    a withdrawn model -- is the call's own failure, so a strike. Reads
    `_failure_note`'s wording; keep the two in step.
    """
    lowered = (note or "").lower()
    return any(marker in lowered for marker in OUTAGE_MARKERS)


def _window(profile: dict[str, Any]) -> int:
    """The repeat window in days the week engine looks back and ahead over."""
    return min(
        max(profile["repeat_top_days"], profile["repeat_outfit_weeks"] * 7),
        WEEK_LOOKBACK_MAX,
    )


def is_weather_note(note: str) -> bool:
    return note.endswith(WEATHER_NOTE_ENDING)


def weather_note(change: int) -> str:
    """ "12 degrees colder than when you pinned this"; `change` is signed."""
    unit = "degree" if abs(change) == 1 else "degrees"
    way = "colder" if change < 0 else "warmer"
    return f"{abs(change)} {unit} {way}{WEATHER_NOTE_ENDING}"


def with_weather_note(notes: list[str], body: dict[str, Any]) -> list[str]:
    """`notes` (a pinned day's repeat notes, just recomputed) plus the weather
    note `body` already carries: only the nightly weather check writes it."""
    return [*notes, *(n for n in body.get("notes") or [] if is_weather_note(n))]


def _without_weather_notes(body: dict[str, Any]) -> dict[str, Any]:
    """`body` without its weather notes (and without `notes` when none is
    left)."""
    kept = [n for n in body.get("notes") or [] if not is_weather_note(n)]
    out = dict(body)
    if kept:
        out["notes"] = kept
    else:
        out.pop("notes", None)
    return out


def stored_read(body: dict[str, Any]) -> closet.WeatherRead | None:
    """The weather a stored plan was made on, or None when the body does not
    carry it (a plan from before it did): such a day is not comparable."""
    stored = body.get("weather")
    if not isinstance(stored, dict):
        return None
    low, high = stored.get("low"), stored.get("high")
    if isinstance(low, bool) or not isinstance(low, int):
        return None
    if isinstance(high, bool) or not isinstance(high, int):
        return None
    return closet.WeatherRead(
        low,
        high,
        wet=bool(stored.get("wet")),
        snow=bool(stored.get("snow")),
        forecast=bool(stored.get("forecast")),
    )


def week_span(day: date, plan_day: int) -> date:
    """The `plan_day` weekday (profile; Monday is 0) on or before `day`: the
    first day of its week."""
    return day - timedelta(days=(day.weekday() - plan_day) % 7)


def queue_fields(row: OutfitPlan | None) -> dict[str, str | None]:
    """The plan queue's two fields as a day read shows them. No stored row
    reads null; a pinned or worn row is never drained, so it reads as not
    queued (`none`, no note). Shared by `answer()` and `read_row()`."""
    if row is None:
        return {"queue_state": None, "queue_note": None}
    if row.state != OutfitPlanState.PROJECTED:
        return {"queue_state": "none", "queue_note": None}
    return {"queue_state": row.queue_state.value, "queue_note": row.queue_note}


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


class DayIn(BaseModel):
    occasion: str | None = None
    bike: bool | None = None


class DayOverrideOut(BaseModel):
    occasion: str | None
    bike: bool | None


class DayOut(BaseModel):
    day: date
    occasion: str
    bike: bool
    override: DayOverrideOut | None


class DayPutOut(DayOut):
    unpinned: bool


class WornGarment(BaseModel):
    slot: GarmentCategory
    id: uuid.UUID


class QueueRunIn(BaseModel):
    """Try now's optional target: the plan on screen, drained first."""

    day: date
    occasion: str
    bike: bool


class PlanIn(BaseModel):
    occasion: str | None = None
    bike: bool | None = None
    lock: uuid.UUID | None = None
    not_this: str | None = Field(default=None, max_length=40)
    # Not this: the lead as it was on screen (after any swap), so what is
    # recorded is what was turned down. The stored lead stands in without it.
    declined: list[WornGarment] | None = Field(default=None, min_length=1, max_length=6)


class WeekIn(BaseModel):
    start: date
    days: int = Field(ge=1, le=WEEK_DAYS_MAX)
    # replace: the rule picks again for every unpinned day (the default);
    # fill: keep every valid plan, model-ranked ones too; redo: keep the
    # stored plan and queue it for the model again (#563).
    mode: Literal["replace", "fill", "redo"] = "replace"
    # The days' effective row just changed (an override): a valid plan kept
    # under the new key counts as a changed lead for the follow-on check (#563).
    rekeyed: bool = False


class WeekDayOut(BaseModel):
    day: date
    occasion: str
    bike: bool
    state: str
    plan: dict[str, Any] | None
    notes: list[str]


class WeekOut(BaseModel):
    days: list[WeekDayOut]
    # Later days the follow-on check planned again, and the days now waiting
    # for the model because of this call.
    moved: list[date]
    queued: list[date]


class WeekReadDayOut(BaseModel):
    day: date
    occasion: str
    bike: bool
    override: DayOverrideOut | None
    # The weekly pattern's occasion and bike for the day, under any override.
    usual: DayOverrideOut
    state: str | None
    plan: dict[str, Any] | None
    notes: list[str]
    queue_state: str | None
    queue_note: str | None
    # Strikes so far, of the week's `queue_strikes`.
    queue_attempts: int | None
    stale: str | None
    worn: list[dict[str, Any]] | None
    weather: dict[str, Any]


class WeekReadOut(BaseModel):
    today: date
    start: date
    # The last day an edit is accepted (today + OVERRIDE_DAYS_AHEAD) and the
    # profile's model calls per night, which the page's loop reads.
    edit_until: date
    plan_budget: int
    # The strikes a queued day gets before it is `failed`.
    queue_strikes: int
    days: list[WeekReadDayOut]


class WhatIfDefaultsOut(BaseModel):
    occasion: str
    bike: bool


class WhatIfOut(BaseModel):
    """`GET /whatif` (#564): the rule picks for a day, occasion, bike and
    temperatures, stored nowhere. `temps` says where the temperatures came
    from; `day_weather` is the date's own read (forecast, else normals), for
    "Use the forecast"; `plan` is `make_plan`'s body."""

    today: date
    first: date
    last: date
    day: date
    occasion: str
    bike: bool
    defaults: WhatIfDefaultsOut
    temps: Literal["typed", "forecast", "normals"]
    day_weather: dict[str, Any]
    plan: dict[str, Any]


class SwapIn(BaseModel):
    slot: GarmentCategory
    garment_id: uuid.UUID


class LookApplyIn(BaseModel):
    look_id: uuid.UUID


class SwapOut(BaseModel):
    """`POST /plans/{day}/swap`: the pinned day's row and the later days the
    follow-on check moved."""

    day: date
    occasion: str
    bike: bool
    state: str
    plan: dict[str, Any]
    moved: list[date]


class PinIn(BaseModel):
    pinned: bool


class PinOut(BaseModel):
    day: date
    occasion: str
    bike: bool
    state: str


class FeedbackIn(BaseModel):
    garment_id: uuid.UUID
    kind: GarmentFeedbackKind
    occasion: str | None = None
    # The owner's day unless named (the nightly plans tomorrow).
    day: date | None = None


class WoreIn(BaseModel):
    # None is today; a past day within WORE_DAYS_BACK is a backfill (#833).
    day: date | None = None
    occasion: str
    bike: bool = False
    source: OutfitSource = OutfitSource.PLANNED
    garments: list[WornGarment] = Field(min_length=1, max_length=6)


# --- reading the closet ------------------------------------------------------


def _piece(
    row: Garment, last_worn: date | None, wears_30: int, dirty: bool = False
) -> closet.Piece:
    if row.category is None:
        # The closet query reads tagged garments only; a bare read raised here.
        raise ValueError("garment has no category")
    category = row.category.value
    return closet.Piece(
        id=str(row.id),
        name=row.name or f"unnamed {category}",
        category=category,
        subtype=row.subtype,
        primary_color=row.primary_color,
        color_name=row.color_name,
        primary_hex=row.primary_hex,
        secondary_hex=row.secondary_hex,
        pattern=row.pattern,
        material=row.material,
        warmth=row.warmth,
        formality=row.formality,
        graphic=row.graphic,
        seasons=tuple(row.seasons or ()),
        last_worn=last_worn,
        wears_30=wears_30,
        # The one place a piece is judged in the wash: put there by hand or
        # derived from its wears (#832).
        in_hamper=row.in_hamper_since is not None or dirty,
    )


def _transient(attributes: dict[str, Any]) -> closet.Piece:
    return closet.Piece(
        id=TRANSIENT_ID,
        name=attributes.get("name") or f"{attributes['category']} from the photo",
        category=attributes["category"],
        subtype=attributes.get("subtype"),
        primary_color=attributes.get("primary_color"),
        primary_hex=attributes.get("primary_hex"),
        secondary_hex=attributes.get("secondary_hex"),
        pattern=attributes.get("pattern"),
        material=attributes.get("material"),
        warmth=attributes.get("warmth"),
        formality=attributes.get("formality"),
        graphic=attributes.get("graphic"),
        seasons=tuple(attributes.get("seasons") or ()),
        transient=True,
    )


async def load_pieces(
    session: AsyncSession, day: date
) -> tuple[list[closet.Piece], dict[str, Garment], set[str]]:
    """The active garments as pieces, the rows by id, and the ids with a
    photo. Last worn and the month's wears count up to `day`."""
    rows = (
        await session.scalars(
            select(Garment).where(
                Garment.status == GarmentStatus.ACTIVE,
                Garment.category.is_not(None),
            )
        )
    ).all()
    ids = [row.id for row in rows]
    if not ids:
        return [], {}, set()
    since = day - timedelta(days=WEARS_WINDOW_DAYS)
    worn = (
        await session.execute(
            select(
                Wear.garment_id,
                func.max(Wear.worn_on),
                func.count(Wear.id).filter(Wear.worn_on > since),
            )
            .where(Wear.garment_id.in_(ids), Wear.worn_on <= day)
            .group_by(Wear.garment_id)
        )
    ).all()
    by_id = {garment_id: (last, count) for garment_id, last, count in worn}
    photos = set(
        await session.scalars(
            select(GarmentImage.garment_id).where(GarmentImage.garment_id.in_(ids))
        )
    )
    dirty = await derived_dirty(session, rows)
    pieces = [
        _piece(row, *by_id.get(row.id, (None, 0)), dirty=row.id in dirty)
        for row in rows
    ]
    return pieces, {str(row.id): row for row in rows}, {str(i) for i in photos}


def pieces_from(
    snapshot: closet_snapshot.ClosetSnapshot, day: date
) -> tuple[list[closet.Piece], dict[str, Garment], set[str]]:
    """`load_pieces` answered from a snapshot, without a query."""
    rows = snapshot.rows()
    if not rows:
        return [], {}, set()
    stats = snapshot.wear_stats(day)
    dirty = snapshot.dirty_ids()
    pieces = [
        _piece(row, *stats.get(gid, (None, 0)), dirty=gid in dirty)
        for gid, row in rows.items()
    ]
    return (
        pieces,
        {str(gid): row for gid, row in rows.items()},
        {str(i) for i in snapshot.photos & set(rows)},
    )


async def worn_outfits(
    session: AsyncSession, since: date, until: date
) -> list[tuple[date, list[tuple[str, str]]]]:
    """Outfits worn (not turned down) from `since` up to `until`, as
    `(worn_on, [(slot, garment id)])`."""
    rows = (
        await session.execute(
            select(
                Outfit.id, Outfit.worn_on, OutfitGarment.slot, OutfitGarment.garment_id
            )
            .join(OutfitGarment, OutfitGarment.outfit_id == Outfit.id)
            .where(
                Outfit.not_this.is_(None),
                Outfit.worn_on >= since,
                Outfit.worn_on <= until,
            )
        )
    ).all()
    grouped: dict[uuid.UUID, tuple[date, list[tuple[str, str]]]] = {}
    for outfit_id, worn_on, slot, garment_id in rows:
        grouped.setdefault(outfit_id, (worn_on, []))[1].append(
            (slot.value, str(garment_id))
        )
    return list(grouped.values())


async def worn_history(
    session: AsyncSession, since: date, until: date
) -> list[closet.ProjectedDay]:
    """What was actually worn from `since` to `until`, one `ProjectedDay` per
    outfit, plus a day that has wears but no outfit (its garments only)."""
    out = [
        closet.ProjectedDay(
            worn_on,
            frozenset(garment for _, garment in slots),
            closet.outfit_key(slots),
        )
        for worn_on, slots in await worn_outfits(session, since, until)
    ]
    covered = {p.day for p in out}
    rows = (
        await session.execute(
            select(Wear.worn_on, Wear.garment_id, Garment.category)
            .join(Garment, Garment.id == Wear.garment_id)
            .where(Wear.worn_on >= since, Wear.worn_on <= until)
        )
    ).all()
    loose: dict[date, list[tuple[str, str]]] = {}
    for worn_on, garment_id, category in rows:
        if worn_on not in covered and category is not None:
            loose.setdefault(worn_on, []).append((category.value, str(garment_id)))
    for worn_on, slots in loose.items():
        out.append(
            closet.ProjectedDay(
                worn_on,
                frozenset(garment for _, garment in slots),
                closet.outfit_key(slots),
            )
        )
    return out


async def declined_today(
    session: AsyncSession, day: date, occasion: str, bike: bool
) -> set[frozenset[str]]:
    """The keys of the outfits turned down today for this occasion and
    bike, so a second Not this cannot bring the first one back."""
    rows = (
        await session.execute(
            select(Outfit.id, OutfitGarment.slot, OutfitGarment.garment_id)
            .join(OutfitGarment, OutfitGarment.outfit_id == Outfit.id)
            .where(
                Outfit.not_this.is_not(None),
                Outfit.worn_on == day,
                Outfit.occasion == occasion,
                Outfit.bike == bike,
            )
        )
    ).all()
    grouped: dict[uuid.UUID, list[tuple[str, str]]] = {}
    for outfit_id, slot, garment_id in rows:
        grouped.setdefault(outfit_id, []).append((slot.value, str(garment_id)))
    return {closet.outfit_key(slots) for slots in grouped.values()}


async def recent_not_this(session: AsyncSession) -> list[str]:
    """The Not-this reasons, newest first, as many as the prompt reads."""
    reasons = await session.scalars(
        select(Outfit.not_this)
        .where(Outfit.not_this.is_not(None))
        .order_by(Outfit.created_at.desc())
        .limit(closet_rank.NOT_THIS_RECENT)
    )
    return [reason for reason in reasons if reason is not None]


async def feedback_in_force(
    session: AsyncSession, day: date, occasion: str | None = None
) -> list[tuple[GarmentFeedback, str]]:
    """The piece feedback in force on `day`, newest first, each with the
    piece's name: the rows for that day (every occasion) and the
    `never_for_occasion` rows (for `occasion`, or every occasion when None).
    Active garments only: a packed or sold piece is not in the pool anyway."""
    scope = (GarmentFeedback.day == day) | (
        (GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION)
        & (True if occasion is None else GarmentFeedback.occasion == occasion)
    )
    rows = (
        await session.execute(
            select(
                GarmentFeedback,
                Garment.name,
                Garment.subtype,
                Garment.color_name,
                Garment.primary_color,
            )
            .join(Garment, Garment.id == GarmentFeedback.garment_id)
            .where(scope, Garment.status == GarmentStatus.ACTIVE)
            .order_by(GarmentFeedback.created_at.desc(), GarmentFeedback.id)
        )
    ).all()
    found = []
    for row, name, subtype, colour, primary in rows:
        label = name or " ".join(p for p in (colour or primary, subtype) if p)
        found.append((row, label or "unnamed piece"))
    return found


async def worn_today(session: AsyncSession, day: date) -> dict[str, Any] | None:
    row = await session.scalar(
        select(Outfit)
        .where(Outfit.worn_on == day, Outfit.not_this.is_(None))
        .order_by(Outfit.created_at.desc())
        .limit(1)
    )
    if row is None:
        return None
    garments = (
        await session.execute(
            select(OutfitGarment.slot, OutfitGarment.garment_id).where(
                OutfitGarment.outfit_id == row.id
            )
        )
    ).all()
    return {
        "id": str(row.id),
        "occasion": row.occasion,
        "bike": row.bike,
        "source": row.source.value,
        "garments": [{"slot": s.value, "id": str(g)} for s, g in garments],
    }


async def require_active(session: AsyncSession, ids: list[uuid.UUID]) -> None:
    """422 unless every id is an active garment in the closet."""
    statuses = dict(
        (
            await session.execute(
                select(Garment.id, Garment.status).where(Garment.id.in_(ids))
            )
        ).all()
    )
    if set(statuses) != set(ids):
        raise _unprocessable("Save the garment from the photo as owned first")
    if any(status != GarmentStatus.ACTIVE for status in statuses.values()):
        raise _unprocessable("Only an active garment can be worn or turned down")


def defaults_for(profile: dict[str, Any], day: date) -> tuple[str, bool]:
    """The profile's default occasion and bike for `day` (Monday first)."""
    week = profile.get("weekly_occasions") or DEFAULT_WEEK
    bikes = profile.get("weekly_bike") or [False] * 7
    occasion = week[day.weekday()] if len(week) == 7 else DEFAULT_WEEK[day.weekday()]
    bike = bool(bikes[day.weekday()]) if len(bikes) == 7 else False
    return (occasion if occasion in OCCASIONS else "weekend"), bike


def effective(
    profile: dict[str, Any], override: ClosetDayOverride | None, day: date
) -> tuple[str, bool]:
    """The occasion and bike for `day`: the override's fields, each falling
    back on its own to the weekly pattern when NULL."""
    occasion, bike = defaults_for(profile, day)
    if override is not None:
        if override.occasion in OCCASIONS:
            occasion = override.occasion
        if override.bike is not None:
            bike = override.bike
    return occasion, bike


async def load_override(session: AsyncSession, day: date) -> ClosetDayOverride | None:
    return await session.get(ClosetDayOverride, day)


# --- the plan's body ---------------------------------------------------------


def _tile(
    slot: str, piece: closet.Piece, day: date, bike: bool, photos: set[str], rows
) -> dict[str, Any]:
    row = rows.get(piece.id)
    image = _image_url(row, piece.id in photos) if row is not None else None
    return {
        "slot": slot,
        "id": piece.id,
        "name": piece.name,
        "primary_color": piece.primary_color,
        "color_name": piece.color_name,
        "primary_hex": piece.primary_hex,
        "secondary_hex": piece.secondary_hex,
        "image": image,
        "qualifier": closet.qualifier(piece, slot, day, bike),
        "transient": piece.transient,
    }


def _outfit_out(outfit, day, bike, photos, rows) -> dict[str, Any]:
    return {
        "garments": [
            _tile(slot, piece, day, bike, photos, rows) for slot, piece in outfit.pieces
        ],
        "reason": outfit.reason,
        "ranked_by": outfit.ranked_by,
    }


def _weather_out(read: closet.WeatherRead, bike: bool, day: date) -> dict[str, Any]:
    return {
        "low": read.low,
        "high": read.high,
        "swing": read.swing,
        "wet": read.wet,
        "snow": read.snow,
        "forecast": read.forecast,
        "sentence": closet.read_sentence(read, bike, f"{day:%B}"),
        "hours": [{"label": label, "temp": temp} for label, temp in read.hours],
    }


async def shortlist_images(
    session: AsyncSession,
    found: closet.Candidates,
    cache: dict[str, bytes | None] | None = None,
) -> tuple[list[int], list[Image]]:
    """The numbers and thumbnails to send with the ranking prompt, in the
    order they are sent. A photo that cannot be shrunk is left out, its
    piece ranked from text; so is anything past the byte budget. `cache`
    (id to its thumbnail, None when it cannot be shrunk) is shared across the
    days of one weekly run, so a piece's photo is read and resized once."""
    cache = {} if cache is None else cache
    listed = closet_rank.numbered(found)
    ids = {piece.id for _, piece in listed if not piece.transient}
    if not ids:
        return [], []
    missing = [uuid.UUID(i) for i in ids if i not in cache]
    stored = (
        dict(
            (
                await session.execute(
                    select(GarmentImage.garment_id, GarmentImage.webp).where(
                        GarmentImage.garment_id.in_(missing)
                    )
                )
            ).all()
        )
        if missing
        else {}
    )
    for gid in missing:
        if gid not in stored:
            cache[str(gid)] = None  # no photo
    have = {str(k) for k in stored} | {i for i in ids if cache.get(i) is not None}
    sized: dict[int, bytes] = {}
    for index in closet_rank.image_picks(found, have):
        piece_id = listed[index][1].id
        if piece_id not in cache:
            try:
                cache[piece_id] = await asyncio.to_thread(
                    resize_webp, stored[uuid.UUID(piece_id)], THUMB_EDGE
                )
            except Exception:  # one bad photo must not cost the rest
                logger.warning("closet rank image %s unreadable", piece_id)
                cache[piece_id] = None
        photo = cache[piece_id]
        if photo is not None:
            sized[index] = photo
    kept = closet_rank.within_budget(
        list(sized), {i: len(data) for i, data in sized.items()}
    )
    return kept, [Image("image/webp", sized[i]) for i in kept]


# --- the router ----------------------------------------------------------------


def create_closet_today_router(
    factory: async_sessionmaker[AsyncSession],
    provider_factory: Callable[[], LLMProvider] | None = None,
    lock: asyncio.Lock | None = None,
    today: Callable[[], date] = owner_today,
    judgement_factory: Callable[[], LLMProvider] | None = None,
) -> APIRouter:
    """`provider_factory` builds the model per call, so a missing key falls
    back to the template plan, never fails the boot. `judgement_factory` is the
    week call's model (the judgement order, no paid fallback, #559); None: the
    weekly job plans nothing and says so. `today` is the owner's day (Denver);
    tests pass their own."""
    job_lock = lock or asyncio.Lock()
    wore_locks: dict[date, asyncio.Lock] = {}
    wore_users: dict[date, int] = {}

    @contextlib.asynccontextmanager
    async def wore_lock(day: date) -> AsyncIterator[None]:
        """Hold the day's Wore this lock. A day's lock is dropped only when no
        request holds it or waits for it: `Lock.locked()` is already False
        while a released lock's next waiter has yet to run, so evicting on it
        would hand a newcomer a second lock (#1027)."""
        lock = wore_locks.setdefault(day, asyncio.Lock())
        wore_users[day] = wore_users.get(day, 0) + 1
        try:
            async with lock:
                yield
        finally:
            wore_users[day] -= 1
            if not wore_users[day]:
                del wore_users[day]
                del wore_locks[day]

    router = APIRouter(
        prefix="/api/closet",
        tags=["closet"],
        dependencies=[Depends(require_admin)],
    )

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    async def rank_images_on(session: AsyncSession) -> bool:
        """`closet_settings["rank.images"]` (`{"enabled": bool}`): off unless
        set. Read by every plan, the nightly job's and the re-plans'."""
        return rank_images_enabled(await session.get(ClosetSetting, RANK_IMAGES_KEY))

    async def rank(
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
        if provider_factory is None:
            return None, "No model is configured"
        if budget is not None and budget.get("failed"):
            return None, JOB_SKIP_FAILED

        def out_of_time() -> bool:
            return (
                deadline is not None and deadline - time.monotonic() < MIN_CALL_SECONDS
            )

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
                            provider.complete_json(
                                *args, budget_seconds=left, **kwargs
                            ),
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
            provider = provider_factory()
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
        if body.get("ranked_by") != "model" and values["day"] >= today() and not worn:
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

    async def stored(
        session: AsyncSession, day: date, occasion: str, bike: bool
    ) -> dict[str, Any] | None:
        row = await session.get(OutfitPlan, (day, occasion, bike))
        return dict(row.body) if row is not None else None

    async def active_ids(session: AsyncSession, ids: set[uuid.UUID]) -> set[uuid.UUID]:
        """The subset of `ids` that are active garments."""
        if not ids:
            return set()
        return set(
            (
                await session.scalars(
                    select(Garment.id).where(
                        Garment.id.in_(ids), Garment.status == GarmentStatus.ACTIVE
                    )
                )
            ).all()
        )

    async def names_inactive(
        session: AsyncSession,
        plan: dict[str, Any],
        snapshot: closet_snapshot.ClosetSnapshot | None = None,
    ) -> bool:
        """True when the plan names a garment that is deleted or not active.

        A body that cannot be read (null alternatives, a non-UUID id) counts as
        stale, so it is planned again instead of locking Today out."""
        try:
            outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
            named = {
                uuid.UUID(g["id"])
                for outfit in outfits
                if outfit
                for g in outfit["garments"]
                if not g.get("transient")
            }
        except (KeyError, TypeError, ValueError, AttributeError):
            return True
        if not named:
            return False
        active = (
            await active_ids(session, named)
            if snapshot is None
            else snapshot.active_ids(named)
        )
        return active != named

    async def names_in_hamper(
        session: AsyncSession, plan: dict[str, Any], lead_only: bool = False
    ) -> bool:
        """True when the plan names a piece now in the wash, other than its
        own lock (the owner's choice). `lead_only` is for a pinned row, where
        only the outfit the owner chose counts. A body that cannot be read is
        left to `names_inactive`, which calls it stale first."""
        try:
            outfits = [plan.get("lead")]
            if not lead_only:
                outfits += plan.get("alternatives") or []
            named = {
                uuid.UUID(g["id"])
                for outfit in outfits
                if outfit
                for g in outfit["garments"]
                if not g.get("transient")
            }
        except (KeyError, TypeError, ValueError, AttributeError):
            return False
        with contextlib.suppress(ValueError):  # no lock
            named.discard(uuid.UUID(str(plan.get("lock"))))
        if not named:
            return False
        rows = (
            await session.scalars(select(Garment).where(Garment.id.in_(named)))
        ).all()
        if any(row.in_hamper_since is not None for row in rows):
            return True
        return bool(await derived_dirty(session, rows))

    async def names_turned_down(
        session: AsyncSession,
        plan: dict[str, Any],
        day: date,
        occasion: str,
    ) -> bool:
        """True when the stored plan names a piece turned down since (#551)
        for this day and occasion, other than the plan's own lock. Feedback
        rewrites no plan itself: the next read finds it stale here."""
        turned = {
            str(row.garment_id)
            for row, _ in await feedback_in_force(session, day, occasion)
        }
        turned.discard(str(plan.get("lock")))
        if not turned:
            return False
        outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
        return any(
            g["id"] in turned
            for outfit in outfits
            if outfit
            for g in outfit["garments"]
            if not g.get("transient")
        )

    async def kept_lock(session: AsyncSession, plan: dict[str, Any]) -> str | None:
        """The stale plan's Build-around lock, when that garment is still active."""
        try:
            lock = uuid.UUID(str(plan.get("lock")))
        except ValueError:
            return None
        return str(lock) if lock in await active_ids(session, {lock}) else None

    @dataclass
    class WeekFacts:
        """What `read_row` needs from the database for a run of rows, read once
        (#937): the garments the rows name, which of them read as in the
        hamper, and the piece feedback that could apply to the days."""

        garments: dict[uuid.UUID, Garment]
        dirty: set[uuid.UUID]
        feedback: list[GarmentFeedback]

    def _named_ids(
        plan: dict[str, Any], *, lead_only: bool = False
    ) -> set[uuid.UUID] | None:
        """The non-transient garment ids a stored body names (its lead only,
        or with its alternatives); None when the body cannot be read."""
        try:
            outfits = [plan.get("lead")]
            if not lead_only:
                outfits += plan.get("alternatives") or []
            return {
                uuid.UUID(g["id"])
                for outfit in outfits
                if outfit
                for g in outfit["garments"]
                if not g.get("transient")
            }
        except (KeyError, TypeError, ValueError, AttributeError):
            return None

    async def week_facts(
        session: AsyncSession, rows: list[OutfitPlan | None], first: date, last: date
    ) -> WeekFacts:
        """The garments, hamper state and feedback for `rows` in constant
        queries: one garments select, `derived_dirty` once (a profile read and
        one grouped wears query), one feedback select."""
        named: set[uuid.UUID] = set()
        for row in rows:
            if row is not None and row.state != OutfitPlanState.WORN:
                named |= _named_ids(row.body) or set()
        garments = (
            {
                g.id: g
                for g in await session.scalars(
                    select(Garment).where(Garment.id.in_(named))
                )
            }
            if named
            else {}
        )
        feedback = list(
            await session.scalars(
                select(GarmentFeedback).where(
                    GarmentFeedback.day.between(first, last)
                    | (GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION)
                )
            )
        )
        return WeekFacts(
            garments, await derived_dirty(session, garments.values()), feedback
        )

    def facts_from(
        snapshot: closet_snapshot.ClosetSnapshot, rows: list[OutfitPlan | None]
    ) -> WeekFacts:
        """`week_facts` answered from a snapshot, without a query. The
        snapshot's feedback is active garments only; a named garment that is
        not active reads as inactive before feedback is looked at, so
        `read_row` answers the same."""
        named: set[uuid.UUID] = set()
        for row in rows:
            if row is not None and not snapshot.first <= row.day <= snapshot.last:
                raise ValueError(f"no feedback was loaded for {row.day}")
            if row is not None and row.state != OutfitPlanState.WORN:
                named |= _named_ids(row.body) or set()
        garments = {i: snapshot.garments[i] for i in named if i in snapshot.garments}
        return WeekFacts(
            garments,
            snapshot.dirty_ids() & garments.keys(),
            [row for row, _ in snapshot.feedback],
        )

    def _facts_inactive(facts: WeekFacts, plan: dict[str, Any]) -> bool:
        named = _named_ids(plan, lead_only=False)
        if named is None:
            return True
        return any(
            (g := facts.garments.get(i)) is None or g.status != GarmentStatus.ACTIVE
            for i in named
        )

    def _facts_in_hamper(
        facts: WeekFacts, plan: dict[str, Any], lead_only: bool
    ) -> bool:
        named = _named_ids(plan, lead_only=lead_only)
        if not named:
            return False
        with contextlib.suppress(ValueError):  # no lock
            named.discard(uuid.UUID(str(plan.get("lock"))))
        return any(
            i in facts.dirty
            or (
                (g := facts.garments.get(i)) is not None
                and g.in_hamper_since is not None
            )
            for i in named
        )

    def _facts_turned_down(
        facts: WeekFacts, plan: dict[str, Any], day: date, occasion: str
    ) -> bool:
        turned = {
            str(f.garment_id)
            for f in facts.feedback
            if f.day == day
            or (
                f.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION
                and f.occasion == occasion
            )
        }
        turned.discard(str(plan.get("lock")))
        if not turned:
            return False
        outfits = [plan.get("lead"), *(plan.get("alternatives") or [])]
        return any(
            g["id"] in turned
            for outfit in outfits
            if outfit
            for g in outfit["garments"]
            if not g.get("transient")
        )

    async def read_row(
        session: AsyncSession,
        row: OutfitPlan | None,
        day: date,
        occasion: str,
        facts: WeekFacts | None = None,
    ) -> dict[str, Any]:
        """What a stored row says about itself, read and never fixed: its
        state, queue fields (`queue_fields`), notes, and `stale`
        (`inactive`, `laundry` or `turned_down`, the tests `GET /today` plans
        again on). A worn row is the day's record, so it is never stale, and a
        pinned one is stale only when it names an inactive piece or its lead
        names one in the wash (`GET /today` unpins it then). Writes nothing.
        `facts` (`week_facts`) answers the three tests from memory instead of
        asking the database per row."""
        body: dict[str, Any] = dict(row.body) if row is not None else {}
        stale = None
        if row is not None and row.state != OutfitPlanState.WORN:
            pinned = row.state == OutfitPlanState.PINNED
            if facts is None:
                inactive = await names_inactive(session, body)
                hamper = not inactive and await names_in_hamper(
                    session, body, lead_only=pinned
                )
                turned = (
                    not inactive
                    and not hamper
                    and not pinned
                    and await names_turned_down(session, body, day, occasion)
                )
            else:
                inactive = _facts_inactive(facts, body)
                hamper = not inactive and _facts_in_hamper(facts, body, pinned)
                turned = (
                    not inactive
                    and not hamper
                    and not pinned
                    and _facts_turned_down(facts, body, day, occasion)
                )
            # pinned: Week keeps it pinned and says so; /today unpins it. A
            # pinned row is the owner's choice, so /today serves it as is.
            if inactive:
                stale = "inactive"
            elif hamper:
                stale = "laundry"
            elif turned:
                stale = "turned_down"
        return {
            "state": row.state.value if row is not None else None,
            **queue_fields(row),
            # Strikes so far, for "(1 of 3 tries)"; only a projected row has any.
            "queue_attempts": (
                row.queue_attempts
                if row is not None and row.state == OutfitPlanState.PROJECTED
                else None
            ),
            "notes": list((body or {}).get("notes") or []),
            "stale": stale,
        }

    async def worn_tiles_for(
        session: AsyncSession, rows: list[OutfitPlan | None]
    ) -> list[list[dict[str, Any]] | None]:
        """Each worn row's `worn_garments` as tiles (the plan's tile shape),
        in order and de-duplicated, every garment and photo resolved in one
        select each across all the rows; an id with no garment (deleted) has no
        tile. None for a row that is not worn."""
        wanted: list[list[uuid.UUID] | None] = []
        for row in rows:
            if row is None or row.state != OutfitPlanState.WORN:
                wanted.append(None)
                continue
            ids: list[uuid.UUID] = []
            for g in (row.body or {}).get("worn_garments") or []:
                try:
                    one = uuid.UUID(str(g))
                except ValueError:
                    continue
                if one not in ids:
                    ids.append(one)
            wanted.append(ids)
        every = {i for ids in wanted if ids for i in ids}
        garments: dict[uuid.UUID, Garment] = {}
        with_photo: set[uuid.UUID] = set()
        if every:
            garments = {
                g.id: g
                for g in await session.scalars(
                    select(Garment).where(Garment.id.in_(every))
                )
            }
            with_photo = set(
                await session.scalars(
                    select(GarmentImage.garment_id).where(
                        GarmentImage.garment_id.in_(every)
                    )
                )
            )

        def tile(g: Garment) -> dict[str, Any]:
            slot = g.category.value if g.category is not None else None
            return {
                "slot": slot,
                "id": str(g.id),
                "name": g.name or (f"unnamed {slot}" if slot else "unnamed piece"),
                "primary_color": g.primary_color,
                "color_name": g.color_name,
                "primary_hex": g.primary_hex,
                "secondary_hex": g.secondary_hex,
                "image": _image_url(g, g.id in with_photo),
                "qualifier": None,
                "transient": False,
            }

        return [
            None if ids is None else [tile(garments[i]) for i in ids if i in garments]
            for ids in wanted
        ]

    async def answer(
        session: AsyncSession,
        day: date,
        plan: dict | None,
        just_now: bool,
        queued: bool = True,
    ) -> dict[str, Any]:
        """`queued` False (Match this: a plan that is stored nowhere) leaves
        the queue fields empty; so does a plan with no stored row."""
        profile = profile_out(await load_profile(session))
        occasion, bike = effective(profile, await load_override(session, day), day)
        row = (
            await session.get(OutfitPlan, (day, plan["occasion"], plan["bike"]))
            if plan is not None and queued
            else None
        )
        return {
            **queue_fields(row),
            "plan": plan,
            "planned_just_now": just_now,
            "worn": await worn_today(session, day),
            "defaults": {"occasion": occasion, "bike": bike},
            "occasions": list(OCCASIONS),
        }

    @router.get("/today", response_model=TodayOut)
    async def get_today(
        occasion: str | None = None,
        bike: bool | None = None,
        stored_only: bool = False,
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, Any]:
        """Today's stored plan for the occasion and bike (the day's defaults
        when not given), or a plan made now and stored."""
        day = today()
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
        plan = await make_plan(session, day, occasion, bike, lock_id=lock_id)
        if plan["lead"] is not None:
            if unpinned:
                plan["notes"] = [LAUNDRY_UNPINNED_NOTE if washing else UNPINNED_NOTE]
            # This read plans a projected row. `auto` leaves a pinned or worn
            # row made during the model call as it is. An unpin cannot use
            # `auto` (it replaces its own pin), so `skip_worn` spares a row
            # that went worn meanwhile (#1123). Either way the surviving row
            # is read again and served.
            if not await store(session, plan, auto=not unpinned, skip_worn=unpinned):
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
        day: date | None = None, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """The week holding `day` (default today), stored plans only: it plans,
        stores, deletes and commits nothing and takes no `job_lock`."""
        now = today()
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
                select(ClosetDayOverride).where(
                    ClosetDayOverride.day.between(start, last)
                )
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
        for (d, override, occasion, bike, row), tiles in zip(keyed, worn, strict=True):
            usual_occasion, usual_bike = defaults_for(profile, d)
            days.append(
                {
                    **_day_out(profile, d, override),
                    "usual": {"occasion": usual_occasion, "bike": usual_bike},
                    **await read_row(session, row, d, occasion, facts),
                    "plan": dict(row.body) if row is not None else None,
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
    ) -> dict[str, Any]:
        """What the rules would pick for `day`, `occasion`, `bike` and, when
        both `low` and `high` are given, those temperatures (a typed day is dry).
        Rule picks only: it builds no provider, stores nothing, takes no
        `job_lock`, and counts real wears only (no projection, no reserve)."""
        now = today()
        first = now - timedelta(days=WEEK_READ_BACK)
        last = now + timedelta(days=WHATIF_AHEAD)
        day = now if day is None else day
        if not first <= day <= last:
            raise _unprocessable(
                f"Pick a day from {WEEK_READ_BACK} days back to "
                f"{WHATIF_AHEAD} days ahead"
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
        body: PlanIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Re-plan today: another occasion or bike, Build around (`lock`),
        or Not this (`not_this`, which records the turned-down lead first)."""
        day = today()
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
            await store(session, plan)
        return await answer(session, day, plan, True)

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
                session, day, occasion, bike, reserved=held, **kwargs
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
            if day < today():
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
                    pinned_tops[day] = (
                        await _body_day(session, day, row.body, snapshot)
                    )[1]
            elif await keeps_valid(row, day, occasion):
                assert row is not None
                pinned_tops[day] = (await _body_day(session, day, row.body, snapshot))[
                    1
                ]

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
                    stored_row = await store(session, body, skip_worn=True)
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
            session,
            profile,
            changed,
            week_span(start, profile["plan_day"]) + timedelta(days=6),
            after=start + timedelta(days=days - 1),
            snapshot=snapshot,
        )
        return {"days": out, "moved": moved, "queued": queued}

    async def follow_on(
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
            if current < today() or current in keep:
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
                    *await _projection_before(session, profile, current, snapshot),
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
                session,
                current,
                occasion,
                bike,
                projected=await _projection_before(session, profile, current, snapshot),
                reserved=await _later_pinned_tops(session, profile, current, snapshot),
                use_model=False,
                snapshot=snapshot,
            )
            replanned, _ = await _body_day(session, current, body, snapshot)
            if replanned is None or replanned == mine:
                # Nothing fits, or the re-plan picks the same outfit: the day
                # keeps the plan it had (not stored, not reported moved).
                continue
            stored_row = await store(session, body, skip_worn=True)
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

    router.make_week = make_week  # type: ignore[attr-defined]
    router.follow_on = follow_on  # type: ignore[attr-defined]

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
            if earlier < today():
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

    async def _current(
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
        last_chip_day = today() + timedelta(days=1)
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
                    OutfitPlan.day >= (first_day or today()),
                    OutfitPlan.state == OutfitPlanState.PROJECTED,
                )
                .order_by(OutfitPlan.day, OutfitPlan.occasion, OutfitPlan.bike)
            )
        ).all()
        profile = profile_out(await load_profile(session))
        keys = [(day, occasion, bike) for day, occasion, bike in found]
        # An explicit target (Try now's plan on screen) is always honoured.
        current = set(await _current(session, profile, keys))
        return [key for key in keys if key in current or key == keep]

    async def _waiting_count(
        session: AsyncSession, first_day: date | None = None
    ) -> int:
        """Waiting plans the drain would take from `first_day` (default today)."""
        return len(await _waiting_keys(session, first_day))

    async def _drain(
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
        rows = await _waiting_keys(session, first_day, target)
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
                session, profile, [(day, occasion, bike)]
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
            projected = await _projection_before(session, profile, day)
            _, held = await plan_reserved(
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
                if await store(session, plan, auto=True):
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
        return {**result, "waiting": await _waiting_count(session, first_day)}

    @router.post("/plans/queue/run", response_model=QueueRunTargetOut)
    async def run_queue(
        body: QueueRunIn | None = None,
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, Any]:
        """The Today page's Try now: one model call for the next waiting
        plan, no deadline. A body names the plan on screen, drained first
        when it is waiting. 409 while the nightly step or a week plan runs.

        `moved` (#563) is the later days of the target's week the follow-on
        check planned again, when the call ranked the target and its lead
        changed; always empty without a body."""
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
            target = (body.day, body.occasion, body.bike) if body else None
            before = await _stamp(session, target) if target else None
            result = await _drain(session, 1, None, target=target)
            moved: list[date] = []
            if target is not None and before is not None:
                after = await _stamp(session, target)
                if after is not None and after[0] != before[0] and after[1] == "model":
                    mine = (await _body_day(session, target[0], after[2]))[0]
                    old = await _body_day(session, target[0], before[2])
                    if mine is not None and mine != old[0]:
                        profile = profile_out(await load_profile(session))
                        moved = await follow_on(
                            session,
                            profile,
                            [mine],
                            week_span(target[0], profile["plan_day"])
                            + timedelta(days=6),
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
        body: WeekIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Plan the week from `start` (rule picks only; the queue ranks them
        later). Pinned and worn days are kept. `mode` (#563) says what happens
        to a valid projected day: `replace` (default) plans it again, `fill`
        keeps it, `redo` keeps it and queues it for the model again. Answers
        `{days, moved, queued}`, see `make_week`."""
        last = body.start + timedelta(days=body.days - 1)
        _check_override_day(body.start)
        _check_override_day(last)
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
            return await make_week(
                session, body.start, body.days, body.mode, body.rekeyed
            )

    @router.post("/plans/{day}/pin", response_model=PinOut)
    async def pin_plan(
        day: date, body: PinIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Pin the day's plan so a re-plan keeps it, or unpin it. 422 for a day
        outside today..+14, 409 while the planner holds `job_lock` or when the
        outfit was worn; the row is read `FOR UPDATE` (as in `swap_plan`)."""
        _check_override_day(day)
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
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
            row.state = (
                OutfitPlanState.PINNED if body.pinned else OutfitPlanState.PROJECTED
            )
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
    ) -> dict[str, Any]:
        """Swap a piece: the slot's candidates from the filter, ranked. No
        model; the choice is the owner's. `day` (today to 14 days ahead,
        else 422; default today) reads that day's forecast, feedback and
        override, and counts the plans stored for the days before it as
        worn, as the week engine does (#563)."""
        if day is None:
            day = today()
        else:
            _check_override_day(day)
        profile = profile_out(await load_profile(session))
        default_occasion, default_bike = effective(
            profile, await load_override(session, day), day
        )
        occasion = _occasion(occasion, default_occasion)
        bike = default_bike if bike is None else bike
        pieces, rows, photos = await load_pieces(session, day)
        pieces = closet.with_projection(
            pieces,
            await _projection_before(session, profile, day),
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
        day: date, body: SwapIn, session: AsyncSession = Depends(get_session)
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
        _check_override_day(day)
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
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
            if body.garment_id in turned and str(body.garment_id) != str(
                plan.get("lock")
            ):
                raise _unprocessable("That piece is turned down for that day")
            if (
                garment.in_hamper_since is not None
                or garment.id in await derived_dirty(session, [garment])
            ) and str(garment.id) != str(plan.get("lock")):
                raise _unprocessable("That piece is in the wash")
            pieces, rows, photos = await load_pieces(session, day)
            pieces = closet.with_projection(
                pieces,
                await _projection_before(session, profile, day),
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
                *await _projection_before(session, profile, day),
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

    @router.post("/plans/{day}/look", response_model=SwapOut)
    async def apply_look(
        day: date, body: LookApplyIn, session: AsyncSession = Depends(get_session)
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
        _check_override_day(day)
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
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
                await _projection_before(session, profile, day),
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
                *await _projection_before(session, profile, day),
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
            look.last_applied_on = today()
            await session.commit()
            moved = (
                await follow_on(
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

    def _feedback_out(row: GarmentFeedback) -> dict[str, Any]:
        return {
            "id": row.id,
            "garment_id": row.garment_id,
            "kind": row.kind,
            "occasion": row.occasion,
            "day": row.day,
            "created_at": row.created_at,
        }

    @router.post("/feedback", response_model=FeedbackOut, status_code=201)
    async def add_feedback(
        body: FeedbackIn,
        response: Response,
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, Any]:
        """Turn a piece down (#551): 201 for a new row, 200 for a repeat.
        `never_for_occasion` needs an occasion and holds until removed; the
        other kinds hold for `day` (today unless named), every occasion."""
        if body.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION:
            if body.occasion is None:
                raise _unprocessable("never_for_occasion needs an occasion")
            if body.occasion not in OCCASIONS:
                raise _unprocessable(f"{body.occasion} is not an occasion")
            if body.day is not None:
                raise _unprocessable("never_for_occasion holds until removed")
            occasion, day = body.occasion, None
        else:
            if body.occasion is not None:
                raise _unprocessable(f"{body.kind.value} holds for the day")
            occasion, day = None, body.day or today()
            if not today() <= day <= today() + timedelta(days=FEEDBACK_DAYS_AHEAD):
                raise _unprocessable(
                    f"day must be today or up to {FEEDBACK_DAYS_AHEAD} days ahead"
                )
        status = await session.scalar(
            select(Garment.status).where(Garment.id == body.garment_id)
        )
        if status != GarmentStatus.ACTIVE:
            raise HTTPException(status_code=404, detail="No such active garment")

        def existing():
            return select(GarmentFeedback).where(
                GarmentFeedback.garment_id == body.garment_id,
                GarmentFeedback.kind == body.kind,
                GarmentFeedback.occasion.is_not_distinct_from(occasion),
                GarmentFeedback.day.is_not_distinct_from(day),
            )

        row = await session.scalar(existing())
        if row is not None:
            response.status_code = 200
            return _feedback_out(row)
        row = GarmentFeedback(
            garment_id=body.garment_id, kind=body.kind, occasion=occasion, day=day
        )
        session.add(row)
        try:
            await session.commit()
        except IntegrityError:  # a concurrent identical add won the race
            await session.rollback()
            row = await session.scalar(existing())
            if row is None:  # the garment went meanwhile
                raise HTTPException(
                    status_code=404, detail="No such active garment"
                ) from None
            response.status_code = 200
        return _feedback_out(row)

    # 204: no body, so no model.
    @router.delete("/feedback/{feedback_id}", status_code=204, response_model=None)
    async def remove_feedback(
        feedback_id: uuid.UUID, session: AsyncSession = Depends(get_session)
    ) -> Response:
        removed = await session.execute(
            delete(GarmentFeedback).where(GarmentFeedback.id == feedback_id)
        )
        await session.commit()
        if rowcount(removed) == 0:
            raise HTTPException(status_code=404, detail="No such feedback")
        return Response(status_code=204)

    @router.get("/feedback", response_model=FeedbackListOut)
    async def list_feedback(
        day: date | None = None, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """The rows in force on `day` (today by default): that day's rows and
        every `never_for_occasion`."""
        when = day or today()
        rows = await feedback_in_force(session, when)
        pieces = {}
        if rows:
            found = await session.execute(
                select(
                    Garment.id,
                    Garment.category,
                    Garment.primary_color,
                    Garment.primary_hex,
                ).where(Garment.id.in_({r.garment_id for r, _ in rows}))
            )
            pieces = {
                gid: (category, colour, hexcode)
                for gid, category, colour, hexcode in found.all()
            }
        out = []
        for row, label in rows:
            category, colour, hexcode = pieces[row.garment_id]
            out.append(
                {
                    **_feedback_out(row),
                    "name": label,
                    "slot": category.value if category else None,
                    "primary_color": colour,
                    "primary_hex": hexcode,
                }
            )
        return {"day": when, "feedback": out}

    def _day_out(profile: dict[str, Any], day: date, row: ClosetDayOverride | None):
        occasion, bike = effective(profile, row, day)
        return {
            "day": day,
            "occasion": occasion,
            "bike": bike,
            "override": (
                None if row is None else {"occasion": row.occasion, "bike": row.bike}
            ),
        }

    def _check_override_day(day: date) -> None:
        if not today() <= day <= today() + timedelta(days=OVERRIDE_DAYS_AHEAD):
            raise _unprocessable(
                f"day must be today or up to {OVERRIDE_DAYS_AHEAD} days ahead"
            )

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
                select(ClosetDayOverride).where(
                    ClosetDayOverride.day.between(from_, to)
                )
            )
        }
        return [
            _day_out(profile, d, rows.get(d))
            for d in (from_ + timedelta(days=i) for i in range((to - from_).days + 1))
        ]

    async def _set_override(
        session: AsyncSession, day: date, occasion: str | None, bike: bool | None
    ) -> tuple[ClosetDayOverride | None, bool]:
        """Replace the day's whole override (both None clears it). When that
        moves the day's effective row, a pinned row under the old key is
        unpinned (True) and a worn one refuses the change (409).

        409 while the planner holds `job_lock` (#1027). Both locks come before
        any database work (#965): `wore_lock(day)` first, so Wore this cannot
        pick the day's row by the override this replaces, then `job_lock`, so
        no plan reads the override mid-change. `job_lock` is never held while
        waiting for a wore, so a waiting override does not 409 the planner."""
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with wore_lock(day):
            if job_lock.locked():
                raise HTTPException(
                    status_code=409, detail="Planning is already running"
                )
            async with job_lock:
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
        day: date, body: DayIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Set the day's occasion and/or bike over the weekly pattern,
        replacing the whole override. Both null clears it. Changing the day's
        effective row unpins a pinned plan under the old one (`unpinned`).
        409 while the planner holds `job_lock` or when the old row was worn."""
        _check_override_day(day)
        if body.occasion is not None and body.occasion not in OCCASIONS:
            raise _unprocessable(f"{body.occasion} is not an occasion")
        row, unpinned = await _set_override(session, day, body.occasion, body.bike)
        profile = profile_out(await load_profile(session))
        return {**_day_out(profile, day, row), "unpinned": unpinned}

    @router.delete("/days/{day}", status_code=204, response_model=None)
    async def delete_day(
        day: date, session: AsyncSession = Depends(get_session)
    ) -> Response:
        """Clear the override; unpins and refuses like PUT (no body to say so),
        and is 409 while the planner holds `job_lock`."""
        _check_override_day(day)
        await _set_override(session, day, None, None)
        return Response(status_code=204)

    async def _thumbnail(photo: UploadFile):
        if photo.content_type not in ACCEPTED_MEDIA_TYPES:
            raise HTTPException(
                status_code=415,
                detail=(
                    f"{photo.filename or 'file'} is {photo.content_type}; "
                    "upload a JPEG, PNG, WebP, or HEIC image"
                ),
            )
        try:
            data = await asyncio.to_thread(read_capped, photo.file, photo.size)
            return await asyncio.to_thread(make_thumbnail, data)
        except ClosetImageError as error:
            too_large = "too large" in str(error)
            raise HTTPException(
                status_code=413 if too_large else 422, detail=str(error)
            ) from error
        finally:
            await photo.close()

    @router.post("/match", response_model=TodayOut)
    async def match(
        photo: UploadFile = File(),
        occasion: str | None = Form(default=None),
        bike: bool | None = Form(default=None),
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, Any]:
        """Match this, from a photo: one call tags it, a second plans
        around it as a garment not owned. Nothing is written."""
        day = today()
        default_occasion, default_bike = effective(
            profile_out(await load_profile(session)),
            await load_override(session, day),
            day,
        )
        occasion = _occasion(occasion, default_occasion)
        bike = default_bike if bike is None else bike
        thumbnail = await _thumbnail(photo)
        if provider_factory is None:
            raise HTTPException(status_code=503, detail="No model is configured")
        # The reads are done; a slow model call holds no transaction (#645).
        # `make_plan` below reads afresh and the answer is not stored here.
        await release_transaction(session)
        try:
            provider = provider_factory()
            payload = await provider.complete_json(
                closet_tag.build_prompt(1),
                closet_tag.TAG_SCHEMA,
                images=[Image("image/webp", thumbnail.webp)],
            )
            attributes = closet_tag.validate(payload, 1)[0].attributes
        except LLMError as error:
            logger.warning("closet match tag failed: %s", error)
            raise HTTPException(
                status_code=502, detail=_failure_note(str(error))
            ) from error
        except closet_tag.TagBatchError as error:
            raise HTTPException(
                status_code=502, detail="The model couldn’t tell what the photo shows"
            ) from error
        plan = await make_plan(
            session, day, occasion, bike, extra=_transient(attributes)
        )
        plan["match"] = attributes
        return await answer(session, day, plan, True, queued=False)

    @router.post("/garments/from-match", status_code=201, response_model=GarmentOut)
    async def save_match(
        photo: UploadFile = File(),
        attributes: str = Form(),
        session: AsyncSession = Depends(get_session),
    ) -> GarmentOut:
        """Save as owned: the matched photo and its tags as an active
        garment, the model's tags kept as they were."""
        try:
            values = closet_tag.clean_attributes(json.loads(attributes))
        except (ValueError, closet_tag.TagBatchError) as error:
            raise _unprocessable(
                f"The garment's details are not usable: {error}"
            ) from error
        thumbnail = await _thumbnail(photo)
        values["category"] = GarmentCategory(values["category"])
        row = Garment(
            **values,
            status=GarmentStatus.ACTIVE,
            tag_source=GarmentTagSource.MODEL,
            tag_scale=closet_tag.SCALE_VERSION,
            tag_attempts=0,
        )
        session.add(row)
        await session.flush()
        session.add(
            GarmentImage(
                garment_id=row.id,
                webp=thumbnail.webp,
                width=thumbnail.width,
                height=thumbnail.height,
            )
        )
        await session.commit()
        await session.refresh(row)
        return garment_out(row, has_image=True)

    def _wore_window(day: date, now: date) -> None:
        """422 for a day after `now` or more than WORE_DAYS_BACK before it."""
        if day > now:
            raise _unprocessable("Wore this is for today or a past day")
        if day < now - timedelta(days=WORE_DAYS_BACK):
            raise _unprocessable(
                f"Only the last {WORE_DAYS_BACK} days can be filled in"
            )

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
    async def wore(body: WoreIn, session: AsyncSession = Depends(get_session)) -> dict:
        """Wore this: the day's outfit and a wear per garment (today unless
        `day` names one of the last 14). A second call for a day replaces the
        first (Change). A past day also plans again the later days that now
        repeat it (#833)."""
        now = today()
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
            async with wore_lock(day):
                await require_active(session, ids)
                return {**await _record_wore(session, day, body), "moved": []}
        # A past day: `follow_on` writes later plan rows, so `job_lock` too,
        # after `wore_lock(day)` and without waiting (the #1027 order).
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with wore_lock(day):
            if job_lock.locked():
                raise HTTPException(
                    status_code=409, detail="Planning is already running"
                )
            async with job_lock:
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
                moved = await follow_on(session, profile, [worn], through, after=day)
                return {**out, "moved": moved}

    @router.delete("/wore/{day}", status_code=204, response_model=None)
    async def undo_wore(
        day: date, session: AsyncSession = Depends(get_session)
    ) -> Response:
        """Undo a day's Wore this (today or one of the last 14): the outfit
        and its wears go, and the day's worn plan rows go back to projected.
        Takes `wore_lock(day)` only: removing a wear cannot make a later day
        repeat anything, so there is no `follow_on` and no `job_lock`, and an
        undo never 409s (#833)."""
        now = today()
        _wore_window(day, now)
        async with wore_lock(day):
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
    ) -> dict[str, Any]:
        """Worn days, newest first, one per day (the day's latest outfit;
        turned-down plans are not wears). `editable` is the Wore this window
        (#834)."""
        now = today()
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
                select(Outfit.id).where(
                    Outfit.worn_on == day, Outfit.not_this.is_(None)
                )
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
                OutfitGarment(
                    outfit_id=outfit.id, garment_id=garment.id, slot=garment.slot
                )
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

    async def _write_status(session: AsyncSession, summary: dict[str, Any]) -> None:
        await session.execute(
            insert(ClosetSetting)
            .values(key=PLAN_STATUS_KEY, value=summary)
            .on_conflict_do_update(
                index_elements=[ClosetSetting.key],
                set_={"value": summary, "updated_at": func.now()},
            )
        )
        await session.commit()

    @router.post("/jobs/plan", response_model=PlanJobOut)
    async def plan_job(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
        """The nightly step: tomorrow's plans, one per occasion chip in the
        profile's default week (tomorrow's default first), each with
        tomorrow's default bike and one model call. Writes `plan.last_run`."""
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
            at = datetime.now(UTC).isoformat()
            try:
                return await _plan_tomorrow(session, at)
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

    async def _plan_tomorrow(session: AsyncSession, at: str) -> dict[str, Any]:
        day = today() + timedelta(days=1)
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
                session, day, chip, bike, budget=budget, deadline=deadline
            )
            tried.add((day, chip, bike))  # the drain below does not ask it again
            if plan["lead"] is not None:
                await store(session, plan, auto=True)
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
                "waiting": await _waiting_count(session, day),
                "skipped": "The model failed earlier in this run",
            }
        else:
            queue = {
                **await _drain(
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

    # --- the weekly baseline (#560) -----------------------------------------

    async def _write_week_status(
        session: AsyncSession, summary: dict[str, Any]
    ) -> None:
        await session.execute(
            insert(ClosetSetting)
            .values(key=WEEK_STATUS_KEY, value=summary)
            .on_conflict_do_update(
                index_elements=[ClosetSetting.key],
                set_={"value": summary, "updated_at": func.now()},
            )
        )
        await session.commit()

    @router.post("/jobs/week", response_model=WeekJobOut)
    async def week_job(session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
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
        if job_lock.locked():
            raise HTTPException(status_code=409, detail="Planning is already running")
        async with job_lock:
            ran_at = datetime.now(UTC).isoformat()
            try:
                return await _plan_week(session, ran_at)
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
        session: AsyncSession,
        profile: dict[str, Any],
        keys: list[tuple[date, str, bool]],
        summary: dict[str, Any],
        stored_days: list[closet.ProjectedDay] | None = None,
    ) -> dict[str, int]:
        """Build a `closet_week.Day` for each (day, occasion, bike) key, ask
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
            projected = await _projection_before(session, profile, day)
            collected: dict[str, Any] = {}
            _, held = await plan_reserved(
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
                        else f"no forecast; a typical day is {read.low}°F to "
                        f"{read.high}°F."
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
        if judgement_factory is None:
            summary["note"] = "No model is configured"
        else:
            text, images, _ = closet_week.week_prompt(asked)
            trace = CallTrace(len(images))
            try:
                provider: Any = judgement_factory()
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
            if key not in await _current(session, profile, [key]):
                counts["changed"] += 1  # an override moved the day's chip
            elif body["lead"] is None:
                counts["emptied"] += 1  # nothing fits the day any more
            # `auto`: a day pinned or worn during the call is the owner's.
            elif await store(session, body, auto=True):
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
        (`closet.weather_moved`), and the number of pinned days that now carry
        a weather note. A pinned day is never changed but for that note, which
        replaces last night's; a worn day and a day with no stored read are
        left alone."""
        hours = await weather.hours_for_day(session, first, last)
        moved: list[tuple[date, str, bool]] = []
        noted = 0
        for offset in range((last - first).days + 1):
            day = first + timedelta(days=offset)
            occasion, bike = effective(profile, await load_override(session, day), day)
            row = await session.get(OutfitPlan, (day, occasion, bike))
            if row is None or row.state == OutfitPlanState.WORN:
                continue
            if row.state == OutfitPlanState.PROJECTED and any(
                is_weather_note(n) for n in row.body.get("notes") or []
            ):
                # A note left from a pin (or an old night) on a day that is
                # not pinned: it no longer says anything true.
                row.body = _without_weather_notes(row.body)
                await session.commit()
            before = stored_read(row.body)
            if before is None:
                continue
            after = closet.read_weather(hours, day)
            shifted, why = closet.weather_moved(before, after, bike)
            if row.state == OutfitPlanState.PINNED:
                note = weather_note(closet.weather_change(before, after))
                if shifted:
                    noted += 1
                # Locked and read again, as `store()` does: a swap or an unpin
                # made since the read above must not be written over.
                fresh = await session.get(
                    OutfitPlan,
                    (day, occasion, bike),
                    with_for_update=True,
                    populate_existing=True,
                )
                if fresh is not None and fresh.state == OutfitPlanState.PINNED:
                    body = _without_weather_notes(fresh.body)
                    if shifted:
                        body["notes"] = [*body.get("notes", []), note]
                    if body != fresh.body:
                        fresh.body = body
                await session.commit()
            elif shifted and row.body.get("lead"):
                logger.info("closet week: %s moved (%s)", day, why)
                moved.append((day, occasion, bike))
        return moved, noted

    async def _plan_week(session: AsyncSession, ran_at: str) -> dict[str, Any]:
        profile = profile_out(await load_profile(session))
        start = today() + timedelta(days=1)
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
                counts = await _rank_days(session, profile, moved, summary, stored_days)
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
        week = await make_week(session, start, closet_week.WEEK_DAYS, "fill", used=used)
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
        counts = await _rank_days(session, profile, keys, summary)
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

    # The week engine (#557) and its tests plan through this.
    router.make_plan = make_plan  # type: ignore[attr-defined]
    router.plan_reserved = plan_reserved  # type: ignore[attr-defined]
    router.body_day = _body_day  # type: ignore[attr-defined]
    router.names_inactive = names_inactive  # type: ignore[attr-defined]
    router.read_row = read_row  # type: ignore[attr-defined]
    router.week_facts = week_facts  # type: ignore[attr-defined]
    router.facts_from = facts_from  # type: ignore[attr-defined]
    return router
