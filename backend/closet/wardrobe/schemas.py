"""Request bodies: `GarmentFields`, `ProductLink`, `ProductChoice`, `CutoutSwitch`,
`ProfileFields`. Imports `base` only.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field

from closet import resolver as closet_resolver
from closet.wardrobe.base import MAX_BUILD_FIT, MAX_NOTES
from models import (
    GarmentCategory,
    GarmentStatus,
)


class GarmentFields(BaseModel):
    """Every attribute a garment can carry; on PATCH an omitted field is
    left alone and a null clears it."""

    name: str | None = Field(default=None, max_length=120)
    category: GarmentCategory | None = None
    subtype: str | None = Field(default=None, max_length=60)
    brand: str | None = Field(default=None, max_length=80)
    primary_color: str | None = Field(default=None, max_length=40)
    primary_hex: str | None = Field(default=None, max_length=7)
    secondary_color: str | None = Field(default=None, max_length=40)
    secondary_hex: str | None = Field(default=None, max_length=7)
    pattern: str | None = Field(default=None, max_length=40)
    material: str | None = Field(default=None, max_length=60)
    warmth: int | None = Field(default=None, ge=1, le=5)
    formality: int | None = Field(default=None, ge=1, le=5)
    # True or false is the owner's word and stays; null is "not known".
    graphic: bool | None = None
    seasons: list[int] | None = Field(default=None, max_length=12)
    notes: str | None = Field(default=None, max_length=MAX_NOTES)
    acquired_on: date | None = None
    # The purchase date: another name for acquired_on, the column it writes.
    purchased_on: date | None = None
    # The store's colour wording, verbatim; set by hand it is `manual`.
    color_name: str | None = Field(default=None, max_length=80)
    size: str | None = Field(default=None, max_length=40)
    status: GarmentStatus | None = None
    back_on: date | None = None
    # What was paid, USD: 0 to 999999.99, two decimals at most; null clears it.
    paid: Decimal | None = Field(
        default=None, ge=0, lt=1_000_000, max_digits=8, decimal_places=2
    )


class ProductLink(BaseModel):
    """The pasted product link (`POST /garments/{id}/product`)."""

    url: str = Field(min_length=1, max_length=closet_resolver.MAX_URL_CHARS)


class CutoutSwitch(BaseModel):
    """The owner's on/off for a garment's cutout."""

    enabled: bool


class CutoutStateOut(BaseModel):
    """Where the garment's cutout stands after the switch."""

    cutout_state: Literal["none", "ready", "rejected", "off"]


class ProductChoice(ProductLink):
    """The owner's pick from what the link offered. Only ids: the colour,
    its price and its photo are read again from the store, never taken from
    here."""

    external_id: str = Field(min_length=1, max_length=200)
    size: str | None = Field(default=None, max_length=40)
    replace_brand: bool = False
    replace_color: bool = False
    replace_size: bool = False
    replace_product: bool = False


class ProfileFields(BaseModel):
    """The profile's fields; on PATCH an omitted field is left alone."""

    sizes: dict[str, str] | None = None
    coloring: dict[str, str] | None = None
    build_fit: str | None = Field(default=None, max_length=MAX_BUILD_FIT)
    style_words: list[str] | None = None
    dislikes: list[str] | None = None
    weekly_occasions: list[str] | None = None
    weekly_bike: list[bool] | None = None
    spring_turn: str | None = None
    autumn_turn: str | None = None
    repeat_top_days: int | None = None
    repeat_outfit_weeks: int | None = None
    tag_budget: int | None = None
    plan_budget: int | None = None
    plan_day: int | None = None
    # Whole numbers by category, checked by hand (`_thresholds`); null drops one.
    wears_before_wash: dict[str, Any] | None = None
    rank_images: Any = None
