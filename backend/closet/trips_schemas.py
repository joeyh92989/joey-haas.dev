"""Bodies of the saved-trips routes (`closet/trips_routes.py`, #846).

The write bodies take loose types and the router checks them, so every refusal
is a 422 with a plain message rather than a pydantic location list (`days` is
loose too, and `clean_days` checks its shape). `TripPatch` tells an absent
field from an explicit null with `model_fields_set`. The response models
cover the packing list and the day plans the plan route fills."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel


class TripIn(BaseModel):
    name: Any = None
    starts_on: Any = None
    ends_on: Any = None
    days: Any = None
    laundry_every: Any = None
    pack_light: Any = False


class TripPatch(BaseModel):
    """Any of the fields. An explicit null clears `laundry_every`; for `name`,
    `days`, `starts_on`, `ends_on` and `pack_light` it is a 422."""

    name: Any = None
    starts_on: Any = None
    ends_on: Any = None
    days: Any = None
    laundry_every: Any = None
    pack_light: Any = None


class SwapIn(BaseModel):
    """Loose, like the other write bodies. `garment_id` null clears the swap."""

    day: Any = None
    slot: Any = None
    garment_id: Any = None


class CheckIn(BaseModel):
    garment_id: Any = None
    checked: Any = None


class TripDayOut(BaseModel):
    day: date
    occasion: str
    low: int
    high: int
    wet: bool
    snow: bool


class PackedPiece(BaseModel):
    id: uuid.UUID
    name: str | None
    image: str | None
    cutout_luma: float | None = None
    primary_hex: str | None
    status: str | None
    # Active in the closet now; a deleted or retired piece is shown by id only.
    available: bool
    days: list[date]
    checked: bool
    # In the hamper now, or worn as often as its category takes (#832).
    needs_washing: bool


class PackingSlot(BaseModel):
    slot: str
    items: list[PackedPiece]


class PlannedPiece(BaseModel):
    slot: str
    id: uuid.UUID
    name: str | None
    image: str | None
    cutout_luma: float | None = None
    primary_hex: str | None
    available: bool
    # The owner swapped this piece in over the solver's choice.
    swapped: bool


class PoolPiece(BaseModel):
    """One piece a swap may choose for a day and slot."""

    id: uuid.UUID
    name: str | None
    image: str | None
    cutout_luma: float | None = None
    primary_hex: str | None
    available: bool


class DayPlanOut(BaseModel):
    day: date
    occasion: str
    low: int
    high: int
    wet: bool
    snow: bool
    # Of shoes and outer, the slots whose piece is too cold for the day.
    cold: list[str]
    outfit: list[PlannedPiece]
    relaxed: dict[str, list[str]]
    gaps: list[str]


class MissedLimit(BaseModel):
    """A wear limit the planned outfits break: not enough pieces fit."""

    slot: str
    limit: int


class TripSummary(BaseModel):
    id: uuid.UUID
    name: str
    starts_on: date
    ends_on: date
    laundry_every: int | None
    pack_light: bool
    created_at: datetime
    day_count: int
    planned: bool
    # The plan was made from other days, laundry interval or Pack light setting
    # than the trip has.
    stale: bool
    packed_count: int
    checked_count: int
    gap_count: int


class TripOut(TripSummary):
    days: list[TripDayOut]
    packing: list[PackingSlot]
    day_plans: list[DayPlanOut]
    # Empty for a Pack light plan and for one made before the limits (#1290).
    missed: list[MissedLimit]
