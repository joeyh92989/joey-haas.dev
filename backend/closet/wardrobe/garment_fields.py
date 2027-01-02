"""The garment fields a hand save may set: `TEXT_FIELDS` and `apply_garment_fields`,
with the small validators it uses. No route.
"""

from __future__ import annotations

from datetime import date

from closet.wardrobe.base import HAND_STATUSES, HEX
from closet.wardrobe.schemas import GarmentFields
from closet.wardrobe.validation import clean, unprocessable
from models import (
    Garment,
    GarmentColorSource,
    GarmentStatus,
)

TEXT_FIELDS = (
    "name",
    "subtype",
    "brand",
    "primary_color",
    "secondary_color",
    "pattern",
    "material",
    "size",
    "notes",
)


def _hex(value: str | None, label: str) -> str | None:
    value = clean(value)
    if value is None:
        return None
    if not HEX.match(value):
        raise unprocessable(f"The {label} colour is a hex like #1f2a44")
    return value.lower()


def _seasons(values: list[int]) -> list[int]:
    if any(month < 1 or month > 12 for month in values):
        raise unprocessable("Seasons are months, 1 to 12")
    return sorted(set(values))


def _month(value: date | None) -> date | None:
    """A bring-back date is a month: kept as its first day."""
    return None if value is None else value.replace(day=1)


def apply_garment_fields(row: Garment, fields: GarmentFields) -> None:
    """Writes the fields a request named onto the row, validated."""
    given = fields.model_fields_set
    for name in TEXT_FIELDS:
        if name in given:
            setattr(row, name, clean(getattr(fields, name)))
    if "primary_hex" in given:
        row.primary_hex = _hex(fields.primary_hex, "primary")
    if "secondary_hex" in given:
        row.secondary_hex = _hex(fields.secondary_hex, "secondary")
    for name in ("category", "warmth", "formality", "graphic", "acquired_on", "paid"):
        if name in given:
            setattr(row, name, getattr(fields, name))
    if "purchased_on" in given:
        row.acquired_on = fields.purchased_on
    if "color_name" in given:
        typed = clean(fields.color_name)
        # The edit form sends the colour back on every save: only a colour
        # that changed is the owner's own wording.
        if typed != clean(row.color_name):
            row.color_name = typed
            row.color_source = GarmentColorSource.MANUAL if typed is not None else None
    if "seasons" in given:
        row.seasons = _seasons(fields.seasons or [])
    if "back_on" in given:
        row.back_on = _month(fields.back_on)
    if "status" in given and fields.status is not None:
        if fields.status not in HAND_STATUSES:
            raise unprocessable("A garment is untagged only until it is saved")
        row.status = fields.status
    elif row.status == GarmentStatus.UNTAGGED:
        row.status = GarmentStatus.ACTIVE
    # Only a packed piece has a month, whatever the request named.
    if row.status != GarmentStatus.PACKED:
        row.back_on = None
