"""GET /garments: every garment with its wears and the header counts."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import (
    Depends,
)
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import (
    GarmentListOut,
)
from closet.wardrobe.base import LAUNDRY_STATUSES
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_out import garment_out, image_states
from closet.wardrobe.wash import dirty_from, product_prices, wash_state
from core.clocks import owner_today
from models import (
    Garment,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentStatus,
    Wear,
)

router = new_router()


@router.get("/garments", response_model=GarmentListOut)
async def list_garments(
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Every garment, newest first, with its wears over twelve months and
    the counts the header and the area badge read."""
    since = owner_today() - timedelta(days=365)
    rows = (
        await session.scalars(
            select(Garment).order_by(Garment.created_at.desc(), Garment.id)
        )
    ).all()
    images = await image_states(session)
    prices = await product_prices(session, [row.id for row in rows])
    recent = dict(
        (
            await session.execute(
                select(Wear.garment_id, func.count(Wear.id))
                .where(Wear.worn_on > since)
                .group_by(Wear.garment_id)
            )
        ).all()
    )
    last = dict(
        (
            await session.execute(
                select(Wear.garment_id, func.max(Wear.worn_on)).group_by(
                    Wear.garment_id
                )
            )
        ).all()
    )
    counts = {status.value: 0 for status in GarmentStatus}
    for row in rows:
        counts[row.status.value] += 1
    state = await wash_state(session, rows)
    dirty = dirty_from(state)
    in_hamper = sum(
        1
        for row in rows
        if (row.in_hamper_since is not None or row.id in dirty)
        and row.status in LAUNDRY_STATUSES
    )
    owner_day = owner_today()
    flagged = (
        await session.execute(
            select(
                GarmentFeedback.garment_id,
                func.count(GarmentFeedback.id).filter(
                    GarmentFeedback.kind == GarmentFeedbackKind.TOO_COLD
                ),
                func.count(GarmentFeedback.id).filter(
                    GarmentFeedback.kind == GarmentFeedbackKind.TOO_WARM
                ),
                func.max(GarmentFeedback.day),
            )
            .join(Garment, Garment.id == GarmentFeedback.garment_id)
            .where(
                Garment.status == GarmentStatus.ACTIVE,
                GarmentFeedback.kind.in_(
                    [GarmentFeedbackKind.TOO_COLD, GarmentFeedbackKind.TOO_WARM]
                ),
                GarmentFeedback.day > owner_day - timedelta(days=60),
                GarmentFeedback.day <= owner_day,
            )
            .group_by(GarmentFeedback.garment_id)
            .order_by(func.max(GarmentFeedback.day).desc())
        )
    ).all()
    return {
        "garments": [
            garment_out(
                row,
                has_image=row.id in images,
                cutout_state=images.get(row.id, "none"),
                wears_12mo=recent.get(row.id, 0),
                last_worn=last.get(row.id),
                product_price=prices.get(row.id),
                dirty=row.id in dirty,
                wears_since_wash=state[row.id][0] if row.id in state else None,
            )
            for row in rows
        ],
        "counts": {"total": len(rows), **counts, "in_hamper": in_hamper},
        "temperature_flags": [
            {
                "garment_id": garment_id,
                "too_cold": cold,
                "too_warm": warm,
                "last_day": last_day,
            }
            for garment_id, cold, warm, last_day in flagged
        ],
    }
