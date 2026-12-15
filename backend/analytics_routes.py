"""Analytics routes: the public beacon, the admin read and the nightly rollup.

`POST /api/track` is unauthenticated and answers 204 to every request that
origin_check lets through (a foreign Origin is a 403 before it runs), so a
visitor's browser never sees an error and a caller learns nothing from it.
The body is validated by analytics.normalise; the visitor is a daily-salted
hash, and neither the IP nor the user agent is stored or logged.

`GET /api/analytics` and `POST /api/analytics/rollup` are admin only; the
rollup is also on core.auth.JOB_ROUTES for the nightly workflow.

`GET /api/public/site-stats` is the /stats page's read: the same summary
for the last thirty days and for everything, with the public reductions
(a host is named only when it is on analytics.PUBLIC_REFERRER_DOMAINS and
has PUBLIC_REFERRER_MIN visitors, a private item's page is never listed,
no best-day referrer), cached
for an hour on the cache the admin read shares, so the rollup clears both.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import delete, distinct, func, literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from analytics import (
    ITEM_PATH,
    MAX_BODY_BYTES,
    RANGES,
    RETENTION_DAYS,
    Stat,
    cap_key,
    client_ip,
    daily_salt,
    is_automated,
    is_public_referrer,
    normalise,
    range_start,
    summarise,
    visitor_hash,
)
from auth import session_admin
from core.auth import require_admin
from daily_cap import DailyCap
from db import rowcount
from misc_schemas import AdminSummaryOut, RollupOut
from models import DailyStat, Item, PageView
from public_outputs import PublicSiteStatsOut
from request_body import read_capped

logger = logging.getLogger(__name__)

# A referrer host with fewer visitors than this in the range is folded into
# `referrers_other` on the public read: a handful of visitors can name a
# person's own blog or a company's intranet host.
PUBLIC_REFERRER_MIN = 5
# The public body changes once a day (the rollup) and a little through the
# day (today's raw rows); an hour of staleness is fine for a public page.
PUBLIC_STATS_TTL = 3600
SITE_STATS_KEY = "public:site-stats"  # + ":<UTC day>", so midnight refreshes

Clock = Callable[[], datetime]


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _opted_out(request: Request) -> bool:
    """Global Privacy Control or Do Not Track. The beacon checks both before
    sending; this catches a browser that sends the header only."""
    return request.headers.get("sec-gpc") == "1" or request.headers.get("dnt") == "1"


def create_track_router(
    factory: async_sessionmaker[AsyncSession],
    secret: str,
    now: Clock = _utc_now,
) -> APIRouter:
    """The beacon's route. Unauthenticated: the gate is the validation."""
    router = APIRouter(tags=["analytics"])
    cap = DailyCap()

    # response_model=None: a bare 204 with no body.
    @router.post("/api/track", status_code=204, response_model=None)
    async def track(request: Request) -> Response:
        done = Response(status_code=204)
        if _opted_out(request) or session_admin(request) is not None:
            return done
        user_agent = request.headers.get("user-agent", "")
        # Before the cap, so a crawler spends none of an address's views.
        if is_automated(user_agent):
            return done
        raw = await read_capped(request, MAX_BODY_BYTES)
        event = normalise(raw) if raw is not None else None
        if event is None:
            return done
        day = now().astimezone(UTC).date()
        salt = daily_salt(secret, day)
        ip = client_ip(request.headers, request.client.host if request.client else None)
        if not cap.allow(cap_key(salt, ip), day):
            return done
        row = PageView(
            day=day,
            path=event.path,
            referrer_host=event.ref,
            device=event.device,
            visitor_hash=visitor_hash(salt, ip, user_agent),
        )
        try:
            async with factory() as session:
                session.add(row)
                await session.commit()
        except Exception as error:
            # The type only: the row's fields are not worth a log line.
            logger.warning("page view not stored: %s", type(error).__name__)
        return done

    return router


class SummaryCache:
    """The reads' bodies for up to `ttl` seconds (a minute by default),
    one per key: keyed on the caller's key and the monotonic bucket of
    `ttl` seconds, with PublicNextCache's lock and double check so
    concurrent misses build once. One instance serves the admin read and
    the public site-stats read, so the rollup's `clear` refreshes both."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._entries: dict[str, tuple[int, dict]] = {}
        self._lock = asyncio.Lock()
        # Bumped by clear(): a build that started before it holds a body from
        # before the change, so it is returned but not stored.
        self._generation = 0

    async def get(
        self, key: str, build: Callable[[], Awaitable[dict]], ttl: int = 60
    ) -> dict:
        bucket = int(self._clock() // ttl)
        hit = self._entries.get(key)
        if hit is not None and hit[0] == bucket:
            return hit[1]
        async with self._lock:
            hit = self._entries.get(key)
            if hit is None or hit[0] != bucket:
                generation = self._generation
                hit = (bucket, await build())
                if generation == self._generation:
                    self._entries[key] = hit
            return hit[1]

    def clear(self) -> None:
        self._generation += 1
        self._entries.clear()


async def _raw_stats(
    session: AsyncSession,
    days: list[date] | None,
    since: date | None = None,
    skip: set[date] | None = None,
) -> list[Stat]:
    """Stat rows computed from raw views, for `days` or from `since` on,
    leaving out the days in `skip` in SQL rather than after loading them.

    Counted by the database, one GROUP BY per dimension (the same rows as
    analytics.rollup_day): only the grouped counts reach Python, never the
    raw views, so a night's memory does not grow with the traffic (#948).
    """
    stats: list[Stat] = []
    for dimension, value, only in (
        ("total", literal_column("''"), None),
        ("path", PageView.path, None),
        # Only a view that carried a referrer; a NULL is a later view.
        ("referrer", PageView.referrer_host, PageView.referrer_host.is_not(None)),
        ("device", PageView.device, None),
    ):
        query = select(
            PageView.day,
            value,
            func.count(),
            func.count(distinct(PageView.visitor_hash)),
        ).group_by(PageView.day, *([] if dimension == "total" else [value]))
        if only is not None:
            query = query.where(only)
        if days is not None:
            query = query.where(PageView.day.in_(days))
        if since is not None:
            query = query.where(PageView.day >= since)
        if skip:
            query = query.where(PageView.day.not_in(skip))
        for day, name, views, visitors in (await session.execute(query)).all():
            if name is None:
                # Only the referrer column is nullable, and its query above
                # already leaves NULLs out.
                continue
            stats.append(Stat(day, dimension, name, views, visitors))
    return stats


async def load_stats(session: AsyncSession, start: date, today: date) -> list[Stat]:
    """Every Stat row from `start` through `today`: rolled-up days from
    daily_stats, and any day not rolled up yet (today, or a night the job
    missed) counted from raw rows."""
    rolled = (
        await session.scalars(
            select(DailyStat).where(DailyStat.day >= start, DailyStat.day <= today)
        )
    ).all()
    stats = [
        Stat(row.day, row.dimension, row.value, row.views, row.visitors)
        for row in rolled
    ]
    done = {stat.day for stat in stats}
    pending = await _raw_stats(session, None, since=start, skip=done)
    return [*stats, *pending]


async def load_summaries(
    session: AsyncSession,
    spans: list[str],
    today: date,
    **reductions,
) -> dict[str, dict]:
    """analytics.summarise for each of `spans`, from one load of the widest
    range, so two spans cost one read of daily_stats and the raw views."""
    starts = {span: range_start(span, today) for span in spans}
    stats = await load_stats(session, min(starts.values()), today)
    return {
        span: summarise(
            [stat for stat in stats if stat.day >= start],
            start,
            today,
            **reductions,
        )
        for span, start in starts.items()
    }


async def load_summary(
    session: AsyncSession,
    span: str,
    today: date,
    *,
    fold_referrers_below: int = 0,
    keep_referrer: Callable[[str], bool] | None = None,
    keep_path: Callable[[str], bool] | None = None,
) -> dict:
    """analytics.summarise over the range `span` ending `today`."""
    start = range_start(span, today)
    return summarise(
        await load_stats(session, start, today),
        start,
        today,
        fold_referrers_below=fold_referrers_below,
        keep_referrer=keep_referrer,
        keep_path=keep_path,
    )


async def public_path_filter(session: AsyncSession) -> Callable[[str], bool]:
    """A keep_path for the public read: an item page is listed only while
    its item is public, so a private game's page is never named. A comic's
    issue and edition pages (/shelf/<id>/<n>, /shelf/<id>/ed-...) follow
    their series the same way. A page is named by id or slug (#479); either
    counts as the item."""
    public: set[str] = set()
    for item_id, slug in (
        await session.execute(select(Item.id, Item.slug).where(Item.is_public))
    ).all():
        public.add(str(item_id))
        if slug:
            public.add(slug)

    def keep(path: str) -> bool:
        # ITEM_PATH spells out the issue and edition suffix, so every form of
        # an item page reaches the same check and nothing else does.
        match = ITEM_PATH.fullmatch(path)
        return match is None or match.group(1) in public

    return keep


def create_site_stats_router(
    factory: async_sessionmaker[AsyncSession],
    now: Clock = _utc_now,
    cache: SummaryCache | None = None,
) -> APIRouter:
    """The public read, `GET /api/public/site-stats`. Pass the admin
    router's `cache` so a rollup refreshes this read too."""
    router = APIRouter(prefix="/api/public", tags=["public"])
    cache = cache or SummaryCache()

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    @router.get("/site-stats", response_model=PublicSiteStatsOut)
    async def site_stats(
        response: Response,
        session: AsyncSession = Depends(get_session),
    ) -> dict:
        """The /stats page: the last thirty days and everything since the
        beacon went live, reduced for the public (see the module doc). The
        response model drops the best day's referrer."""
        today = now().astimezone(UTC).date()

        async def build() -> dict:
            reductions = {
                "fold_referrers_below": PUBLIC_REFERRER_MIN,
                "keep_referrer": is_public_referrer,
                "keep_path": await public_path_filter(session),
            }
            summaries = await load_summaries(
                session, ["30d", "all"], today, **reductions
            )
            return {"thirty": summaries["30d"], "all": summaries["all"]}

        response.headers["Cache-Control"] = "public, max-age=300"
        return await cache.get(
            f"{SITE_STATS_KEY}:{today.isoformat()}", build, ttl=PUBLIC_STATS_TTL
        )

    return router


def create_analytics_router(
    factory: async_sessionmaker[AsyncSession],
    now: Clock = _utc_now,
    cache: SummaryCache | None = None,
) -> APIRouter:
    """The admin read and the rollup. `cache` is shared with
    create_site_stats_router in main.py and injected by tests."""
    router = APIRouter(
        prefix="/api/analytics",
        tags=["analytics"],
        dependencies=[Depends(require_admin)],
    )
    cache = cache or SummaryCache()
    # Two overlapping rollups (a manual run during the nightly one) would
    # each delete a day's stats and then both insert them.
    rollup_lock = asyncio.Lock()

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    @router.get("", response_model=AdminSummaryOut)
    async def read(
        span: str = Query("30d", alias="range"),
        session: AsyncSession = Depends(get_session),
    ) -> dict:
        """Tiles, the day series and the three lists over a range ending
        today (load_summary), unreduced: this is the owner's view."""
        if span not in RANGES:
            raise HTTPException(status_code=422, detail="Unknown range")
        today = now().astimezone(UTC).date()

        async def build() -> dict:
            return await load_summary(session, span, today)

        return {"range": span, **await cache.get(span, build)}

    @router.post("/rollup", response_model=RollupOut)
    async def rollup(session: AsyncSession = Depends(get_session)) -> dict:
        """Recomputes daily_stats for every finished day that still has raw
        rows, then deletes raw rows older than RETENTION_DAYS. Idempotent, so
        a missed night is caught up by the next run."""
        async with rollup_lock:
            return await _rollup(session)

    async def _rollup(session: AsyncSession) -> dict:
        today = now().astimezone(UTC).date()
        days = list(
            (
                await session.scalars(
                    select(PageView.day).distinct().where(PageView.day < today)
                )
            ).all()
        )
        stats = await _raw_stats(session, days) if days else []
        if days:
            await session.execute(delete(DailyStat).where(DailyStat.day.in_(days)))
        session.add_all(
            DailyStat(
                day=stat.day,
                dimension=stat.dimension,
                value=stat.value,
                views=stat.views,
                visitors=stat.visitors,
            )
            for stat in stats
        )
        cutoff = today - timedelta(days=RETENTION_DAYS)
        deleted = await session.execute(delete(PageView).where(PageView.day < cutoff))
        await session.commit()
        cache.clear()
        return {"days": len(days), "deleted": rowcount(deleted)}

    return router
