"""The garment as the API answers it: `garment_out`, the image URL and ETag, and the
session helpers that find a garment or build its full answer. No route.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, timedelta
from decimal import Decimal
from typing import cast

from fastapi import (
    HTTPException,
)
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import (
    CutoutState,
    GarmentOut,
)
from closet.wardrobe.wash import dirty_from, product_prices, wash_state
from core.clocks import owner_today
from db import scalar_count
from models import (
    Garment,
    GarmentImage,
    Wear,
)


class PhotoState(str):
    """A garment's cutout state that also carries its stored `cutout_luma`
    (#1253). It is a `str`, so every `photos.get(id, "none")` lookup and
    `== "ready"` test keeps working; `cutout_luma_of` reads the luma off it."""

    luma: float | None = None


def photo_state(state: str | None, luma: float | None) -> PhotoState:
    out = PhotoState(state or "none")
    out.luma = luma
    return out


def cutout_luma_of(state: str | None) -> float | None:
    """The stored luma, only while the cutout is `ready` (the one rendition
    the payloads point at); None when unknown, not ready, unmeasurable (stored
    negative, #1286), or a bare string."""
    if state != "ready":
        return None
    luma = getattr(state, "luma", None)
    return None if luma is None or luma < 0 else luma


def _image_url(row: Garment, has_image: bool, cutout_state: str = "none") -> str | None:
    """The photo's URL; `variant=cutout` (before `v=`) once the cutout is
    `ready`, so every payload points a garment at the rendition it shows (#852)."""
    if not has_image:
        return None
    variant = "variant=cutout&" if cutout_state == "ready" else ""
    return f"/api/closet/garments/{row.id}/image?{variant}v={_version(row)}"


def _version(row: Garment) -> int:
    """updated_at in microseconds: the image URL's version and its ETag."""
    return int(row.updated_at.timestamp() * 1_000_000)


def _etag(row: Garment) -> str:
    return f'"{row.id.hex}-{_version(row)}"'


def garment_out(
    row: Garment,
    *,
    has_image: bool,
    cutout_state: CutoutState = "none",
    wears_12mo: int = 0,
    last_worn: date | None = None,
    dirty: bool = False,
    wears_since_wash: int | None = None,
    product_price: Decimal | None = None,
) -> GarmentOut:
    return GarmentOut(
        id=row.id,
        name=row.name,
        category=row.category,
        subtype=row.subtype,
        brand=row.brand,
        primary_color=row.primary_color,
        primary_hex=row.primary_hex,
        secondary_color=row.secondary_color,
        secondary_hex=row.secondary_hex,
        color_name=row.color_name,
        color_source=row.color_source,
        size=row.size,
        pattern=row.pattern,
        material=row.material,
        warmth=row.warmth,
        formality=row.formality,
        graphic=row.graphic,
        seasons=list(row.seasons or []),
        notes=row.notes,
        acquired_on=row.acquired_on,
        status=row.status,
        back_on=row.back_on,
        tag_source=row.tag_source,
        tag_attempts=row.tag_attempts,
        created_at=row.created_at,
        updated_at=row.updated_at,
        image=_image_url(row, has_image, cutout_state),
        cutout_state=cutout_state if has_image else "none",
        cutout_luma=cutout_luma_of(cutout_state) if has_image else None,
        wears_12mo=wears_12mo,
        last_worn=last_worn,
        in_hamper_since=row.in_hamper_since,
        last_washed_on=row.last_washed_on,
        in_hamper=row.in_hamper_since is not None or dirty,
        wears_since_wash=wears_since_wash,
        paid=row.paid,
        product_price=product_price,
    )


async def found_garment(session: AsyncSession, garment_id: uuid.UUID) -> Garment:
    row = await session.get(Garment, garment_id)
    if row is None:
        raise HTTPException(status_code=404, detail="No such garment")
    return row


async def write_conflict(session: AsyncSession, garment_id: uuid.UUID) -> HTTPException:
    """What a failed write means: the garment is gone (404) or another
    write got there first (409)."""
    if await session.get(Garment, garment_id) is None:
        return HTTPException(status_code=404, detail="No such garment")
    return HTTPException(
        status_code=409, detail="That garment changed meanwhile; try again"
    )


async def garment_has_image(session: AsyncSession, garment_id: uuid.UUID) -> bool:
    found = await session.scalar(
        select(GarmentImage.garment_id).where(GarmentImage.garment_id == garment_id)
    )
    return found is not None


async def image_states(
    session: AsyncSession, ids: Sequence[uuid.UUID] | None = None
) -> dict[uuid.UUID, CutoutState]:
    """`cutout_state` of every garment that has a photo (of `ids` if given), in
    one statement that never loads the photo or cutout bytes. Each value is a
    `PhotoState`: the state string, with the stored luma riding on it."""
    query = select(
        GarmentImage.garment_id, GarmentImage.cutout_state, GarmentImage.cutout_luma
    )
    if ids is not None:
        query = query.where(GarmentImage.garment_id.in_(ids))
    return cast(
        dict[uuid.UUID, CutoutState],
        {
            gid: photo_state(state, luma)
            for gid, state, luma in (await session.execute(query)).all()
        },
    )


async def one_out(session: AsyncSession, row: Garment) -> GarmentOut:
    since = owner_today() - timedelta(days=365)
    count = await session.scalar(
        select(func.count(Wear.id)).where(
            Wear.garment_id == row.id, Wear.worn_on > since
        )
    )
    last = await session.scalar(
        select(func.max(Wear.worn_on)).where(Wear.garment_id == row.id)
    )
    state = await wash_state(session, [row])
    images = await image_states(session, [row.id])
    return garment_out(
        row,
        product_price=(await product_prices(session, [row.id])).get(row.id),
        has_image=row.id in images,
        cutout_state=images.get(row.id, "none"),
        wears_12mo=scalar_count(count),
        last_worn=last,
        dirty=row.id in dirty_from(state),
        wears_since_wash=state[row.id][0] if row.id in state else None,
    )
