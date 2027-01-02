"""Response bodies of `GET /api/closet/insights` (`closet/insights_routes.py`).

Money is a `Decimal` with two places, which JSON carries as a string ("12.50"),
as `GarmentOut.paid` does."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from models import GarmentCategory


class CostRow(BaseModel):
    id: uuid.UUID
    name: str | None
    category: GarmentCategory | None
    primary_color: str | None
    price: Decimal
    wears: int
    per_wear: Decimal


class CostPerWear(BaseModel):
    best: list[CostRow]
    worst: list[CostRow]
    # Active pieces with at least one wear, split by whether they have a price.
    priced: int
    unpriced: int


class Rotation(BaseModel):
    worn: int
    active: int
    ratio: float


class Count(BaseModel):
    key: str
    count: int


class Distribution(BaseModel):
    by_category: list[Count]
    by_color: list[Count]


class WornRow(BaseModel):
    id: uuid.UUID
    name: str | None
    category: GarmentCategory | None
    wears_365: int


class Worn(BaseModel):
    most: list[WornRow]
    least: list[WornRow]


class Unworn(BaseModel):
    value: Decimal
    priced: int
    unpriced: int


class TopStage(BaseModel):
    rule: str
    # Pieces this rule cut, averaged over the gaps in the group.
    removed: int


class Gap(BaseModel):
    slot: str
    occasion: str
    band: str
    count: int
    top_stage: TopStage | None
    # Gaps in the group where a rule was lifted to fill the slot.
    relaxed: int


class Gaps(BaseModel):
    plans_read: int
    plans_skipped: int
    rows: list[Gap]


class Recovered(BaseModel):
    """What current sales brought back, over all time."""

    sales: int
    unpriced: int
    recovered: Decimal
    # Sales with a sale price and a price paid; the two sums are over these,
    # and null when there are none.
    paired: int
    sold_for: Decimal | None
    paid_for: Decimal | None


class InsightsOut(BaseModel):
    window: Literal[30, 90]
    as_of: date
    cost_per_wear: CostPerWear
    rotation: Rotation
    distribution: Distribution
    worn: Worn
    unworn: Unworn
    gaps: Gaps
    recovered: Recovered
