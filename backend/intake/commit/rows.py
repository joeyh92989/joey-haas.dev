from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, TypeGuard

from fastapi import HTTPException
from pydantic import ValidationError

from closet.wardrobe.garment_fields import apply_garment_fields
from closet.wardrobe.schemas import GarmentFields
from comics.domain import (
    RangeError,
)
from core.item_helpers import _write_fields
from formats import CopyFieldError
from intake.commit.types import Refusal
from intake.kinds import Kind
from intake.volume_plan import (
    is_book,
    unshared_series,
)
from models import (
    Garment,
    GarmentColorSource,
    GarmentImage,
    GarmentProduct,
    GarmentProductSource,
    GarmentStatus,
    GarmentTagSource,
    IntakeEntry,
    ItemStatus,
    ItemType,
)
from shelf.schemas import ItemIn


def shelf_row(kind: Kind, entry: IntakeEntry) -> dict[str, Any]:
    """The item an entry writes: the kind's row, with the defaults the
    photo importer sent (backlog; the detected title and year when no match
    gave one) and never public. Linking can still make the disc public to
    match a public watch title (#1236)."""
    payload = entry.payload or {}
    row = kind.to_row({"chosen": entry.chosen, "payload": payload})
    if not row.get("title"):
        row["title"] = payload.get("detected_title")
    if row.get("year") is None and payload.get("detected_year") is not None:
        row["year"] = payload["detected_year"]
    row.setdefault("status", ItemStatus.BACKLOG.value)
    row["is_public"] = False
    return row


def _key(row: dict[str, Any]) -> tuple[str, str] | None:
    source, external_id = row.get("external_source"), row.get("external_id")
    return (source, str(external_id)) if source and external_id else None


def _placed(kind: Kind | None, entry: IntakeEntry) -> IntakeEntry:
    """The entry as it is placed (#330). A collected book that matched a
    series but does not share its title (`volume_plan.unshared_series`) is
    placed as though it had no match: a transient copy (same id, so its
    volume is still once per entry) whose `chosen` carries only the series'
    name, so its row has the book's own title and no external id and it goes
    to its own manual title. Every other entry is returned as it is. The one
    place the commit, the add bar and Check's preview decide this, so they
    cannot disagree."""
    if not (_is_comic(kind) and is_book(entry.payload) and entry.chosen):
        return entry
    payload = entry.payload or {}
    series = unshared_series(payload, shelf_row(kind, entry), entry.chosen)
    if series is None:
        return entry
    return IntakeEntry(
        id=entry.id,
        kind=entry.kind,
        state=entry.state,
        payload=payload,
        chosen={"series_title": series},
    )


def _validation_refusal(entry: IntakeEntry, error: ValidationError) -> Refusal:
    first = error.errors()[0]
    loc = first.get("loc") or ()
    return Refusal(entry.id, str(loc[0]) if loc else None, first["msg"])


def _faulty_field(item: ItemIn) -> str | None:
    """The one field the write rules refuse on its own, if there is one; a
    contradiction between two fields (a cart ID and a format) names none."""
    changes = item.model_dump(exclude_unset=True)
    for key, value in changes.items():
        if key in ("type", "title"):
            continue
        try:
            _write_fields({"type": item.type, "title": item.title, key: value}, None)
        except (CopyFieldError, RangeError):
            return key
    return None


def _shelf_item(kind: Kind, entry: IntakeEntry) -> ItemIn | Refusal:
    try:
        item = ItemIn.model_validate(shelf_row(kind, entry))
    except ValidationError as error:
        return _validation_refusal(entry, error)
    try:
        _write_fields(item.model_dump(exclude_unset=True), None)
    except (CopyFieldError, RangeError) as error:
        return Refusal(entry.id, _faulty_field(item), str(error))
    return item


def _typed_garment(kind: Kind, entry: IntakeEntry) -> Garment | Refusal:
    """A garment typed in by hand, as `POST /api/closet/garments` makes one."""
    try:
        fields = GarmentFields.model_validate(kind.to_row({"payload": entry.payload}))
    except ValidationError as error:
        return _validation_refusal(entry, error)
    row = Garment(
        status=GarmentStatus.UNTAGGED,
        seasons=[],
        tag_attempts=0,
        tag_source=GarmentTagSource.MANUAL,
    )
    try:
        apply_garment_fields(row, fields)
    except HTTPException as error:
        return Refusal(entry.id, None, str(error.detail))
    return row


def is_seed(entry: IntakeEntry) -> bool:
    """A draft made from a seed file row: the server's `seed` record."""
    return bool((entry.payload or {}).get("seed"))


def _text(value: Any, limit: int) -> str | None:
    """A string cut to `limit`, or None; anything else is not text."""
    return value[:limit] if isinstance(value, str) and value else None


def _seed_record(entry: IntakeEntry) -> tuple[dict[str, Any], str] | str:
    """The entry's seed record and its source, or the sentence for why the
    record is unusable (an entry written by something other than the file
    import). Never raises: a damaged record refuses its own entry."""
    seed = (entry.payload or {}).get("seed")
    if not isinstance(seed, dict):
        return "This piece's file record is damaged; remove it and import again"
    valid = {source.value for source in GarmentProductSource}
    source = seed.get("source")
    if source not in valid:
        return "This piece's file record names no known store"
    for key in ("order_id", "store_item_no", "price_usd", "key"):
        if seed.get(key) is not None and not isinstance(seed[key], str):
            return f"This piece's file record has a bad {key}"
    return seed, source


def _unchosen_colour(entry: IntakeEntry) -> Refusal | None:
    """A refusal for a pasted link that offers several colours and has none
    chosen: which colour was bought is not a guess."""
    row = ((entry.payload or {}).get("seed") or {}).get("row") or {}
    if len(entry.candidates or []) > 1 and not row.get("chosen"):
        return Refusal(entry.id, "color_name", "Choose this piece's colour first")
    return None


def _fetched_at(seed: dict[str, Any], now: datetime) -> datetime:
    """When a pasted link's store was read (the seed record says), else now."""
    try:
        read = datetime.fromisoformat(seed["fetched_at"])
    except (KeyError, TypeError, ValueError):
        return now
    return read if read.tzinfo else read.replace(tzinfo=UTC)


@dataclass
class SeedGarment:
    """What a seed entry writes: the garment, its product row and, when the
    entry holds one, its photo."""

    garment: Garment
    product: GarmentProduct
    image: GarmentImage | None
    photo_id: uuid.UUID | None = None


def _seed_garment(
    kind: Kind, entry: IntakeEntry, photo: Any | None, now: datetime
) -> SeedGarment | Refusal:
    """A garment from a seed file row (design D5, D6): written at commit,
    never at upload. It is `untagged` with no tag source, so the tag queue
    takes it for warmth, formality and seasons, while its store colour,
    brand and size are the vendor's (`color_source` vendor)."""
    payload = entry.payload or {}
    record = _seed_record(entry)
    if isinstance(record, str):
        return Refusal(entry.id, None, record)
    seed, source = record
    price = None
    if seed.get("price_usd"):
        try:
            price = Decimal(seed["price_usd"]).quantize(Decimal("0.01"))
        except ArithmeticError:
            price = None
        if price is None or not 0 <= price <= Decimal("999999.99"):
            return Refusal(entry.id, None, "This piece's file record has a bad price")
    try:
        fields = GarmentFields.model_validate(kind.to_row({"payload": payload}))
    except ValidationError as error:
        return _validation_refusal(entry, error)
    row = Garment(
        id=uuid.uuid4(),
        status=GarmentStatus.UNTAGGED,
        seasons=[],
        tag_attempts=0,
    )
    try:
        apply_garment_fields(row, fields)
    except HTTPException as error:
        return Refusal(entry.id, None, str(error.detail))
    # apply_garment_fields saves like a hand edit: an untagged piece goes
    # active and a colour becomes `manual`. A seed piece is neither.
    row.status = GarmentStatus.UNTAGGED
    row.tag_source = None
    row.color_source = GarmentColorSource.VENDOR if row.color_name else None
    seed_row = seed.get("row")
    snapshot = seed_row if isinstance(seed_row, dict) else {}
    if payload.get("link"):
        # The size is the piece's own: the stored row rebuilds the same key.
        snapshot = {**snapshot, "size": payload.get("size")}
    named = snapshot.get("name") or snapshot.get("title")
    product = GarmentProduct(
        garment_id=row.id,
        source=GarmentProductSource(source),
        order_ref=_text(seed.get("order_id"), 80),
        store_item_no=_text(seed.get("store_item_no"), 80),
        url=_text(seed.get("url"), 2000),
        title=named if isinstance(named, str) else row.name,
        price=price,
        snapshot=snapshot,
        fetched_at=_fetched_at(seed, now),
    )
    image = (
        GarmentImage(
            garment_id=row.id,
            webp=photo.thumb_webp,
            width=photo.width,
            height=photo.height,
        )
        if photo is not None
        else None
    )
    return SeedGarment(row, product, image, entry.photo_id)


def _is_comic(kind: Kind | None) -> TypeGuard[Kind]:
    return kind is not None and kind.source is ItemType.COMIC
