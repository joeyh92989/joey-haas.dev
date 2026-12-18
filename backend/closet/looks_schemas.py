"""Bodies of the saved-looks routes (`closet/looks_routes.py`, #835).

The write bodies take loose types and the router checks them, so every refusal
is a 422 with a plain message rather than a pydantic location list. `LookPatch`
tells an absent field from an explicit null with `model_fields_set`."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel

from models import GarmentCategory, GarmentStatus


class LookGarmentIn(BaseModel):
    """Loose: the router parses the slot and the id, so a bad one is a plain
    message."""

    slot: str | None = None
    id: str | None = None


class LookIn(BaseModel):
    name: str | None = None
    occasion: str | None = None
    bike: bool | None = None
    note: str | None = None
    garments: list[LookGarmentIn] | None = None


class LookPatch(BaseModel):
    """Any of the fields. An explicit null clears `occasion` and `note`; for
    `name`, `bike` and `garments` it is a 422."""

    name: str | None = None
    occasion: str | None = None
    bike: bool | None = None
    note: str | None = None
    garments: list[LookGarmentIn] | None = None


class LookGarmentOut(BaseModel):
    slot: GarmentCategory
    id: uuid.UUID
    name: str | None
    status: GarmentStatus
    image: str | None
    cutout_luma: float | None = None
    primary_hex: str | None
    # Active, and still in the category of the slot it fills.
    available: bool
    # In the hamper by hand or derived from its wears (shown, never blocking).
    in_wash: bool


class LookOut(BaseModel):
    id: uuid.UUID
    name: str
    occasion: str | None
    bike: bool
    note: str | None
    created_at: datetime
    last_applied_on: date | None
    # In slot order: outer, mid, top, bottom, shoes, accessory.
    garments: list[LookGarmentOut]
    # Every piece available and top, bottom and shoes all present.
    available: bool
