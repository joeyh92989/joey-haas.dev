"""Today's constants and small pure helpers: status keys, windows and limits, the plan
notes, the outage test, the weather-note helpers and `week_span`. Imports nothing
from the package.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from fastapi import HTTPException

from closet.images import LONG_EDGE
from models import OutfitPlan, OutfitPlanState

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
