"""The collection routes: GET /items, /diary and /stats."""

from __future__ import annotations

from datetime import date, datetime

from fastapi import Depends, Query
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.clocks import OWNER_TZ
from formats import KEY_CARD_PLATFORMS
from models import (
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PlaySession,
    Playthrough,
    PlaythroughOutcome,
)
from public.deps import get_session, new_router
from public.schemas import (
    PublicDiaryEntry,
    PublicFormatCounts,
    PublicItemOut,
    PublicStatsOut,
)
from public.shaping import _last_played, _run_dates, _to_public

router = new_router()


@router.get("/items", response_model=list[PublicItemOut])
async def list_public_items(
    session: AsyncSession = Depends(get_session),
) -> list[PublicItemOut]:
    """Every item flagged public, most recently finished first."""
    statement = (
        select(Item)
        .where(Item.is_public.is_(True))
        .order_by(Item.finished_at.desc().nullslast(), Item.created_at.desc())
    )
    result = await session.execute(statement)
    runs = await _run_dates(session, Item.is_public.is_(True))
    played = await _last_played(session, Item.is_public.is_(True))
    return [_to_public(item, runs, played) for item in result.scalars()]


@router.get("/diary", response_model=list[PublicDiaryEntry])
async def public_diary(
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
) -> list[PublicDiaryEntry]:
    """A year of play sessions, public games only, most recent first."""
    statement = (
        select(PlaySession, Item)
        .join(Item, Item.id == PlaySession.item_id)
        .where(
            Item.is_public.is_(True),
            PlaySession.played_on >= date(year, 1, 1),
            PlaySession.played_on <= date(year, 12, 31),
        )
        .order_by(PlaySession.played_on.desc(), PlaySession.created_at.desc())
    )
    return [
        PublicDiaryEntry(
            item_id=item.id,
            item_slug=item.slug,
            title=item.title,
            cover_url=item.cover_url,
            platform=item.platform,
            played_on=row.played_on,
            minutes=row.minutes,
        )
        for row, item in (await session.execute(statement)).all()
    ]


@router.get("/stats", response_model=PublicStatsOut)
async def public_stats(
    type: ItemType | None = Query(None),
    session: AsyncSession = Depends(get_session),
) -> PublicStatsOut:
    """Counts over public rows, computed in SQL.

    Aggregated by the database rather than by loading every row into
    Python: the page renders these next to the grid, and a collection is
    expected to outgrow the point where counting in the application is
    reasonable.

    With ``type`` every figure counts that type only, so the Games page
    is not counting comics. Private rows are out either way.
    """
    public = Item.is_public.is_(True)
    if type is not None:
        public = and_(public, Item.type == type)

    by_type = await session.execute(
        select(Item.type, func.count()).where(public).group_by(Item.type)
    )
    by_status = await session.execute(
        select(Item.status, func.count()).where(public).group_by(Item.status)
    )
    ratings = await session.execute(
        select(Item.rating, func.count())
        .where(public, Item.rating.is_not(None))
        .group_by(Item.rating)
    )
    # Finishes are counted per playthrough, so a replay counts in the
    # month it was finished again; a dateless finish is in no month.
    finished_run = (
        Playthrough.outcome == PlaythroughOutcome.FINISHED,
        Playthrough.finished_on.is_not(None),
    )
    month = func.to_char(Playthrough.finished_on, "YYYY-MM")
    finishes = await session.execute(
        select(month, func.count())
        .join(Item, Item.id == Playthrough.item_id)
        .where(public, *finished_run)
        .group_by(month)
        .order_by(month)
    )

    # The owner's current calendar year, bounded as a date range so the
    # index on finished_on can serve it.
    year = datetime.now(OWNER_TZ).year
    finished_this_year = await session.scalar(
        select(func.count())
        .select_from(Playthrough)
        .join(Item, Item.id == Playthrough.item_id)
        .where(
            public,
            *finished_run,
            Playthrough.finished_on.between(date(year, 1, 1), date(year, 12, 31)),
        )
    )
    totals = await session.execute(
        select(
            func.count().filter(Item.owned_format.is_distinct_from(OwnedFormat.NONE)),
            func.count().filter(
                Item.owned_format.is_distinct_from(OwnedFormat.NONE),
                Item.status == ItemStatus.FINISHED,
            ),
            func.round(func.avg(Item.rating), 1),
        ).where(public)
    )
    owned, finished_owned, average = totals.one()

    platforms = await session.execute(
        select(Item.platform, func.count())
        .where(public, Item.platform.is_not(None))
        .group_by(Item.platform)
    )
    formats = await session.execute(
        select(Item.platform_id, Item.physical_format, func.count())
        .where(
            public,
            Item.owned_format.is_distinct_from(OwnedFormat.NONE),
            Item.platform_id.in_(KEY_CARD_PLATFORMS),
        )
        .group_by(Item.platform_id, Item.physical_format)
    )
    by_format: dict[str, dict[str, int]] = {}
    for platform, physical_format, count in formats:
        counts = by_format.setdefault(
            str(platform),
            {
                "game_card": 0,
                "game_key_card": 0,
                "code_in_box": 0,
                "unknown": 0,
                "total": 0,
            },
        )
        # A disc counts toward the total and nothing else.
        key = "unknown" if physical_format is None else physical_format.value
        if key in counts:
            counts[key] += count
        counts["total"] += count

    type_counts = {row[0].value: row[1] for row in by_type}
    return PublicStatsOut(
        total=sum(type_counts.values()),
        by_type=type_counts,
        by_status={row[0].value: row[1] for row in by_status},
        rating_histogram={str(row[0]): row[1] for row in ratings},
        finishes_by_month={row[0]: row[1] for row in finishes},
        owned=owned,
        finished_owned=finished_owned,
        finished_this_year=finished_this_year or 0,
        average_rating=float(average) if average is not None else None,
        by_platform={name: n for name, n in platforms if name is not None},
        by_format={
            platform: PublicFormatCounts(**counts)
            for platform, counts in by_format.items()
        },
    )
