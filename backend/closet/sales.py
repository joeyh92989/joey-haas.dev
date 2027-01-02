"""Which decision still stands for a `gone` garment (#1344, #1345).

A garment's decisions pile up: sold, brought back, sold again. Only the latest
one (`decided_on`, `created_at`, `id`, all descending) speaks for it, and only
while it is `gone`. Its **current sale** is that decision when it is `sold`.
Insights, the sale routes and Review's tile all read the rule from here.
"""

from __future__ import annotations

from sqlalchemy import Subquery, select
from sqlalchemy.dialects.postgresql import distinct_on

from models import Garment, GarmentDecision, GarmentOutcome, GarmentStatus


def standing(*outcomes: GarmentOutcome) -> Subquery:
    """One row per `gone` garment whose latest decision is one of `outcomes`:
    that decision's `id`, `garment_id`, `outcome`, `decided_on`, `sold_price`."""
    latest = (
        select(
            GarmentDecision.id,
            GarmentDecision.garment_id,
            GarmentDecision.outcome,
            GarmentDecision.decided_on,
            GarmentDecision.sold_price,
        )
        .ext(distinct_on(GarmentDecision.garment_id))
        .order_by(
            GarmentDecision.garment_id,
            GarmentDecision.decided_on.desc(),
            GarmentDecision.created_at.desc(),
            GarmentDecision.id.desc(),
        )
        .subquery()
    )
    # The outcome is filtered outside, after the latest row is picked.
    return (
        select(latest)
        .join(Garment, Garment.id == latest.c.garment_id)
        .where(Garment.status == GarmentStatus.GONE, latest.c.outcome.in_(outcomes))
        .subquery()
    )
