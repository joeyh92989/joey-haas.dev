"""Insights: which pieces earn their keep and where the closet is thin (#839).

`GET /api/closet/insights?window=30|90` answers every block in one body; the
design is docs/planning/2026-12-10-closet-insights-design.md (D1-D3).

- **Active** means `status = active`, as the `counts` of `GET /garments` keep
  `packed` apart from `active`: a packed piece is out of rotation, so it is out
  of every block about the closet. `recovered` is the exception: it counts
  `gone` pieces that have a current sale (`closet/sales.py`).
- **Price** is `coalesce(garments.paid, garment_products.price)`; a piece with
  neither is unpriced and counted so.
- Cost per wear counts all-time wears; most/least worn and unworn value use the
  365 days `GET /garments` calls `wears_12mo`; rotation alone reads `window`.
- **The gap finder** reads the stored plans of the last 90 days in one select
  and walks the JSONB bodies in Python. It is the same read the fit check (#812)
  wants, so `read_gaps` stands alone.

Read-only, admin only, no model call. `owner_today` is a module global read at
call time so a test can freeze it.
"""

from __future__ import annotations

import itertools
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from enum import IntEnum
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import String, exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import domain as closet
from closet import sales
from closet.insights_schemas import InsightsOut
from closet.today.reading import effective
from closet.wardrobe.profile_rules import load_profile, profile_out
from core.auth import require_admin
from core.clocks import owner_today
from core.deps import get_session
from models import (
    ClosetDayOverride,
    Garment,
    GarmentOutcome,
    GarmentProduct,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanState,
    Wear,
)

TOP_N = 5
GAP_ROWS = 10
GAP_DAYS = 90
YEAR_DAYS = 365
CENT = Decimal("0.01")
UNKNOWN = "unknown"

ACTIVE = Garment.status == GarmentStatus.ACTIVE
# D1: the one price expression every block shares (needs the product outer join).
PRICE = func.coalesce(Garment.paid, GarmentProduct.price)


class Window(IntEnum):
    """Days the rotation block reads. An enum, not a `Literal`: a query string
    "90" does not coerce to a literal int."""

    MONTH = 30
    QUARTER = 90


def band_for(low: float) -> str:
    """The morning band of a forecast low, from `closet.domain.LAYER_RULES`' edges:
    "under 35", "35-49", "50-61", "62+" while those are the thresholds."""
    edges = [below for below, _ in closet.LAYER_RULES]
    if low < edges[0]:
        return f"under {edges[0]}"
    for lo, hi in itertools.pairwise(edges):
        if low < hi:
            return f"{lo}-{hi - 1}"
    return f"{edges[-1]}+"


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


# --- blocks --------------------------------------------------------------------


async def cost_per_wear(session: AsyncSession) -> dict[str, Any]:
    """Price over all-time wears, active pieces with at least one wear. The
    grouped rows are one subquery; the lists, and the priced and unpriced
    counts, read it."""
    per = (
        select(
            Garment.id.label("id"),
            Garment.name.label("name"),
            Garment.category.label("category"),
            Garment.primary_color.label("primary_color"),
            PRICE.label("price"),
            func.count(Wear.id).label("wears"),
        )
        .select_from(Garment)
        .outerjoin(GarmentProduct, GarmentProduct.garment_id == Garment.id)
        .join(Wear, Wear.garment_id == Garment.id)
        .where(ACTIVE)
        .group_by(Garment.id, Garment.paid, GarmentProduct.price)
        .subquery()
    )
    per_wear = per.c.price / per.c.wears

    async def top(*order) -> list[dict[str, Any]]:
        rows = await session.execute(
            select(per)
            .where(per.c.price.is_not(None))
            .order_by(*order, per.c.wears.desc(), per.c.name, per.c.id)
            .limit(TOP_N)
        )
        return [
            {**row._asdict(), "per_wear": _cents(row.price / row.wears)} for row in rows
        ]

    best = await top(per_wear.asc())
    worst = await top(per_wear.desc())
    priced, unpriced = (
        await session.execute(
            select(
                func.count().filter(per.c.price.is_not(None)),
                func.count().filter(per.c.price.is_(None)),
            ).select_from(per)
        )
    ).one()
    return {"best": best, "worst": worst, "priced": priced, "unpriced": unpriced}


async def rotation(session: AsyncSession, today: date, window: int) -> dict[str, Any]:
    since = today - timedelta(days=window)
    worn_lately = exists().where(Wear.garment_id == Garment.id, Wear.worn_on > since)
    active, worn = (
        await session.execute(
            select(func.count(Garment.id), func.count(Garment.id).filter(worn_lately))
            .select_from(Garment)
            .where(ACTIVE)
        )
    ).one()
    return {
        "worn": worn,
        "active": active,
        "ratio": round(worn / active, 3) if active else 0.0,
    }


async def distribution(session: AsyncSession) -> dict[str, Any]:
    async def counted(column) -> list[dict[str, Any]]:
        key = func.coalesce(column.cast(String), UNKNOWN).label("key")
        count = func.count(Garment.id).label("count")
        rows = await session.execute(
            select(key, count).where(ACTIVE).group_by(key).order_by(count.desc(), key)
        )
        return [{"key": row.key, "count": row.count} for row in rows]

    return {
        "by_category": await counted(Garment.category),
        "by_color": await counted(Garment.primary_color),
    }


async def worn_lists(session: AsyncSession, today: date) -> dict[str, Any]:
    since = today - timedelta(days=YEAR_DAYS)
    counts = (
        select(
            Garment.id.label("id"),
            Garment.name.label("name"),
            Garment.category.label("category"),
            Garment.created_at.label("created_at"),
            func.count(Wear.id).label("wears_365"),
        )
        .select_from(Garment)
        .outerjoin(Wear, (Wear.garment_id == Garment.id) & (Wear.worn_on > since))
        .where(ACTIVE)
        .group_by(Garment.id)
        .subquery()
    )

    async def top(*order, only_worn: bool) -> list[dict[str, Any]]:
        stmt = select(counts.c.id, counts.c.name, counts.c.category, counts.c.wears_365)
        if only_worn:
            stmt = stmt.where(counts.c.wears_365 > 0)
        rows = await session.execute(stmt.order_by(*order, counts.c.id).limit(TOP_N))
        return [row._asdict() for row in rows]

    return {
        "most": await top(counts.c.wears_365.desc(), counts.c.name, only_worn=True),
        "least": await top(
            counts.c.wears_365.asc(), counts.c.created_at, only_worn=False
        ),
    }


async def unworn_value(session: AsyncSession, today: date) -> dict[str, Any]:
    since = today - timedelta(days=YEAR_DAYS)
    worn = exists().where(Wear.garment_id == Garment.id, Wear.worn_on > since)
    value, priced, unpriced = (
        await session.execute(
            select(
                func.coalesce(func.sum(PRICE), 0),
                func.count(Garment.id).filter(PRICE.is_not(None)),
                func.count(Garment.id).filter(PRICE.is_(None)),
            )
            .select_from(Garment)
            .outerjoin(GarmentProduct, GarmentProduct.garment_id == Garment.id)
            .where(ACTIVE, ~worn)
        )
    ).one()
    return {"value": _cents(Decimal(value)), "priced": priced, "unpriced": unpriced}


async def recovered(session: AsyncSession) -> dict[str, Any]:
    """Current sales (`closet.sales`), whatever is active now."""
    sale = sales.standing(GarmentOutcome.SOLD)
    price = sale.c.sold_price
    paired = price.is_not(None) & PRICE.is_not(None)
    count, unpriced, total, pairs, sold_for, paid_for = (
        await session.execute(
            select(
                func.count(),
                func.count().filter(price.is_(None)),
                func.coalesce(func.sum(price), 0),
                func.count().filter(paired),
                func.sum(price).filter(paired),
                func.sum(PRICE).filter(paired),
            )
            .select_from(sale)
            .join(Garment, Garment.id == sale.c.garment_id)
            .outerjoin(GarmentProduct, GarmentProduct.garment_id == Garment.id)
        )
    ).one()
    return {
        "sales": count,
        "unpriced": unpriced,
        "recovered": _cents(Decimal(total)),
        "paired": pairs,
        "sold_for": None if sold_for is None else _cents(sold_for),
        "paid_for": None if paid_for is None else _cents(paid_for),
    }


# --- the gap finder ------------------------------------------------------------


def _number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _drops(slot: dict[str, Any]) -> list[tuple[str, int]]:
    """(rule, pieces it cut) in order: each stage's count is what is left after
    it, so the cut is the count before it (the slot's `total` for the first)
    minus its own."""
    before = slot["total"]
    out: list[tuple[str, int]] = []
    for stage in slot["stages"]:
        out.append((stage["rule"], before - stage["count"]))
        before = stage["count"]
    return out


def _slot_gap(found: Any) -> tuple[bool, list[tuple[str, int]], bool] | None:
    """(short and not fixed, cuts, relaxed) for one funnel slot, or None when
    the slot is not shaped as `closet.domain.funnel_out` writes it."""
    if not isinstance(found, dict):
        return None
    fixed, short = found.get("fixed"), found.get("short")
    if fixed or not short:
        return False, [], False
    stages, total = found.get("stages"), found.get("total")
    if (
        not isinstance(stages, list)
        or isinstance(total, bool)
        or not isinstance(total, int)
        or not all(
            isinstance(st, dict)
            and isinstance(st.get("rule"), str)
            and not isinstance(st.get("count"), bool)
            and isinstance(st.get("count"), int)
            for st in stages
        )
    ):
        return None
    return True, _drops(found), bool(found.get("relaxed"))


def parse_plan(
    funnel: Any, low: Any, forecast: Any, bike: bool
) -> list[tuple[str, str, list[tuple[str, int]], bool]] | None:
    """The gaps of one stored plan as (slot, band, cuts, relaxed), or None when
    it cannot be read: no funnel, no real forecast, or a body that is not
    shaped as `make_plan` writes it (as `stored_read` treats a stored body, a
    plan that cannot be read is skipped, never an error). Parsed in full
    before the caller merges anything."""
    if not isinstance(funnel, dict) or forecast is not True or not _number(low):
        return None
    band = band_for(low - closet.BIKE_CHILL if bike else low)
    out = []
    for slot, found in funnel.items():
        parsed = _slot_gap(found)
        if parsed is None:
            return None
        if parsed[0]:
            out.append((slot, band, parsed[1], parsed[2]))
    return out


def _rule_rank(rule: str) -> tuple[int, int, str]:
    order = [name for name, *_ in closet.RULES]
    return (0, order.index(rule), rule) if rule in order else (1, 0, rule)


def _half_up(total: int, count: int) -> int:
    return int((Decimal(total) / count).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _one_per_day(day_rows: list[Any], key: tuple[str, bool]) -> Any:
    """The row a day counts: worn, else at the effective key, else the latest
    `planned_at` (the last also breaks ties among several worn rows)."""
    worn = [r for r in day_rows if r.state == OutfitPlanState.WORN]
    at_key = [r for r in day_rows if (r.occasion, r.bike) == key]
    return max(worn or at_key or day_rows, key=lambda r: r.planned_at)


async def read_gaps(
    session: AsyncSession,
    today: date,
    limit: int | None = GAP_ROWS,
    profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Short slots over the plans of the last 90 days (D3). A plan counts when
    its body has a funnel and a real forecast; the rest are `plans_skipped`
    (planned before #553, on the month's normals, or unreadable). Only the
    funnel, the low, the forecast flag and the occasion are selected. A bike
    plan is banded by the effective morning, `low - BIKE_CHILL`, as the picker
    reads it (`closet.domain.targets`). A day can hold several rows (an override that
    changed the key leaves the old one; every chip stores its own), so each day
    counts once (#901): the worn row, else the one at the day's effective
    (occasion, bike), else the latest `planned_at`. `limit` caps the rows
    (None: every group); `profile` is the caller's already-loaded
    `profile_out`, so no second read is made."""
    weather = OutfitPlan.body["weather"]
    rows = (
        await session.execute(
            select(
                OutfitPlan.day,
                OutfitPlan.state,
                OutfitPlan.planned_at,
                OutfitPlan.occasion,
                OutfitPlan.bike,
                OutfitPlan.body["occasion"].label("body_occasion"),
                OutfitPlan.body["funnel"].label("funnel"),
                weather["low"].label("low"),
                weather["forecast"].label("forecast"),
            ).where(
                OutfitPlan.day > today - timedelta(days=GAP_DAYS),
                OutfitPlan.day <= today,
            )
        )
    ).all()
    if profile is None:
        profile = profile_out(await load_profile(session))
    overrides = {
        o.day: o
        for o in (
            await session.scalars(
                select(ClosetDayOverride).where(
                    ClosetDayOverride.day > today - timedelta(days=GAP_DAYS),
                    ClosetDayOverride.day <= today,
                )
            )
        )
    }
    by_day: dict[date, list[Any]] = {}
    for row in rows:
        by_day.setdefault(row.day, []).append(row)
    rows = [
        _one_per_day(day_rows, effective(profile, overrides.get(day), day))
        for day, day_rows in by_day.items()
    ]
    read = skipped = 0
    groups: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row in rows:
        parsed = parse_plan(row.funnel, row.low, row.forecast, row.bike)
        if parsed is None:
            skipped += 1
            continue
        read += 1
        occasion = (
            row.body_occasion
            if isinstance(row.body_occasion, str) and row.body_occasion
            else row.occasion
        )
        for slot, band, cuts, relaxed in parsed:
            group = groups.setdefault(
                (slot, occasion, band), {"count": 0, "relaxed": 0, "cut": {}}
            )
            group["count"] += 1
            group["relaxed"] += 1 if relaxed else 0
            for rule, removed in cuts:
                group["cut"][rule] = group["cut"].get(rule, 0) + removed
    gaps = []
    for (slot, occasion, band), group in groups.items():
        top = None
        if group["cut"]:
            # Ties go to the rule earlier in `closet.domain.RULES`; unknown rules last.
            best = max(group["cut"].values())
            rule = min(
                (r for r, v in group["cut"].items() if v == best), key=_rule_rank
            )
            if best > 0:
                top = {"rule": rule, "removed": _half_up(best, group["count"])}
        gaps.append(
            {
                "slot": slot,
                "occasion": occasion,
                "band": band,
                "count": group["count"],
                "top_stage": top,
                "relaxed": group["relaxed"],
            }
        )
    gaps.sort(key=lambda g: (-g["count"], g["slot"], g["occasion"], g["band"]))
    return {
        "plans_read": read,
        "plans_skipped": skipped,
        "rows": gaps if limit is None else gaps[:limit],
    }


# --- router --------------------------------------------------------------------


router = APIRouter(
    prefix="/api/closet",
    tags=["closet"],
    dependencies=[Depends(require_admin)],
)


@router.get("/insights", response_model=InsightsOut)
async def insights(
    window: Window = Window.MONTH,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    today = owner_today()
    return {
        "window": int(window),
        "as_of": today,
        "cost_per_wear": await cost_per_wear(session),
        "rotation": await rotation(session, today, int(window)),
        "distribution": await distribution(session),
        "worn": await worn_lists(session, today),
        "unworn": await unworn_value(session, today),
        "gaps": await read_gaps(session, today),
        "recovered": await recovered(session),
    }
