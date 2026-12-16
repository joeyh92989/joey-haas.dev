"""Wash state: wears since the last wash per garment, the dirty set and the product
prices the garment out reads. Reads only; no route.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from decimal import Decimal

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.wardrobe.base import LAUNDRY_STATUSES
from models import (
    ClosetProfile,
    Garment,
    GarmentProduct,
    Wear,
)


async def wash_state(
    session: AsyncSession, rows: Iterable[Garment]
) -> dict[uuid.UUID, tuple[int, int]]:
    """`{id: (wears since the last wash, threshold)}` for the `rows` whose
    category has a `wears_before_wash` (#832) and that are in
    `LAUNDRY_STATUSES`; the others are absent. Wears are those dated after the
    piece's `last_washed_on` (all of them while it is NULL). One profile read
    and one grouped wears query for all the rows."""
    profile = await session.get(ClosetProfile, 1)
    thresholds = (profile.wears_before_wash if profile else None) or {}
    if not thresholds:
        return {}
    limits = {
        row.id: thresholds[row.category.value]
        for row in rows
        if row.category is not None
        and row.status in LAUNDRY_STATUSES
        and row.category.value in thresholds
    }
    if not limits:
        return {}
    counts = dict(
        (
            await session.execute(
                select(Wear.garment_id, func.count(Wear.id))
                .join(Garment, Garment.id == Wear.garment_id)
                .where(
                    Wear.garment_id.in_(list(limits)),
                    or_(
                        Garment.last_washed_on.is_(None),
                        Wear.worn_on > Garment.last_washed_on,
                    ),
                )
                .group_by(Wear.garment_id)
            )
        ).all()
    )
    return {gid: (counts.get(gid, 0), limit) for gid, limit in limits.items()}


def dirty_from(state: dict[uuid.UUID, tuple[int, int]]) -> set[uuid.UUID]:
    return {gid for gid, (wears, limit) in state.items() if wears >= limit}


async def product_prices(
    session: AsyncSession, ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, Decimal | None]:
    """The linked product's price for each garment in `ids` that has a product
    row (the price itself may be NULL), in one query. A garment without a
    product is absent from the answer."""
    wanted = list(ids)
    if not wanted:
        return {}
    rows = await session.execute(
        select(GarmentProduct.garment_id, GarmentProduct.price).where(
            GarmentProduct.garment_id.in_(wanted)
        )
    )
    return dict(rows.all())


async def derived_dirty(
    session: AsyncSession, rows: Iterable[Garment]
) -> set[uuid.UUID]:
    """The ids of `rows` that read as in the hamper without being put there
    (#832): their wears since the last wash have reached the category's
    `wears_before_wash`. Derived at read time and never stored, so a changed
    threshold needs no backfill. A category with no threshold, and a piece
    outside `LAUNDRY_STATUSES`, never derive."""
    return dirty_from(await wash_state(session, rows))
