"""Today's request and response bodies: day overrides, plan and week bodies, What-if,
swap, pin, feedback and Wore this. Imports nothing from the package.
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field

from closet.today.base import WEEK_DAYS_MAX
from models import GarmentCategory, GarmentFeedbackKind, OutfitSource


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
