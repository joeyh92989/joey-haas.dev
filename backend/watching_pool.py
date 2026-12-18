"""The streaming pool build (#1068, epic #933): what is on Joey's services.

`build` reads TMDB discover per service and media type (`POOL_SERVICES`, five
pages each, `flatrate`, US), merges the pages into one candidate per
`(media_type, tmdb_id)` with the services whose discover held it, fetches
detail for at most `DETAIL_CAP` titles that are new or whose detail is older
than `DETAIL_MAX_AGE`, and returns the rows of the new pool. It writes nothing
and makes no model call. `replace_pool` swaps the rows in one transaction, so a
run that fails anywhere before it leaves last week's pool untouched.

The pure steps (`merge_discover`, `plan_details`, `build_rows`) take plain
values and are tested without a source. Plan:
docs/planning/2026-12-17-watching-pool-design.md.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol, runtime_checkable

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from models import StreamingPool
from sources.base import SourceDetail, SourceError, SourceRateLimited
from sources.tmdb_discover import DiscoverRow
from sources.watching_providers import POOL_SERVICES

logger = logging.getLogger(__name__)

PAGES = 5
DETAIL_CAP = 200
DETAIL_MAX_AGE = timedelta(days=30)
# The detail phase ends after this many failures in a row (TMDB is down or the
# token is bad) or after this many seconds, so a run stays well inside the
# nightly step's 600 s curl timeout.
DETAIL_FAILURE_LIMIT = 5
DETAIL_DEADLINE = 240.0
MEDIA_TYPES = ("movie", "tv")

Key = tuple[str, int]


class PoolError(Exception):
    """The build could not finish; the stored pool is left as it was."""


@runtime_checkable
class PoolSource(Protocol):
    """The part of `TmdbSource` the build reads."""

    def configured(self) -> bool: ...

    async def discover(
        self, media_type: str, provider_ids: tuple[int, ...], page: int
    ) -> tuple[list[DiscoverRow], int]: ...

    async def fetch_title(self, media_type: str, tmdb_id: int) -> SourceDetail: ...


@dataclass(frozen=True)
class Candidate:
    """A title seen in this build's discover results."""

    media_type: str
    tmdb_id: int
    snapshot: dict
    services: tuple[str, ...]


@dataclass(frozen=True)
class Existing:
    """What the stored pool already knows about a title."""

    snapshot: dict
    detail_fetched_at: datetime | None


@dataclass(frozen=True)
class PoolRow:
    """One row of the new pool."""

    media_type: str
    tmdb_id: int
    snapshot: dict
    services: tuple[str, ...]
    last_seen_at: datetime
    detail_fetched_at: datetime | None


@dataclass(frozen=True)
class BuildResult:
    rows: list[PoolRow]
    discovered: int
    details_fetched: int


def merge_discover(
    results: Mapping[tuple[str, str], Sequence[DiscoverRow]],
) -> dict[Key, Candidate]:
    """One candidate per title from `{(service, media_type): rows}`; its
    services are every service whose discover held it, sorted."""
    snapshots: dict[Key, dict] = {}
    services: dict[Key, set[str]] = {}
    for (service, media_type), rows in results.items():
        for row in rows:
            key = (media_type, row.tmdb_id)
            snapshots.setdefault(key, row.snapshot())
            services.setdefault(key, set()).add(service)
    return {
        key: Candidate(key[0], key[1], snapshots[key], tuple(sorted(services[key])))
        for key in snapshots
    }


def plan_details(
    candidates: Mapping[Key, Candidate],
    existing: Mapping[Key, Existing],
    now: datetime,
    cap: int,
    max_age: timedelta = DETAIL_MAX_AGE,
) -> list[Key]:
    """The titles to fetch detail for, at most `cap`: those with no detail yet,
    most popular first, then those whose detail is older than `max_age`, oldest
    first."""
    fresh_after = now - max_age
    new: list[tuple[float, Key]] = []
    stale: list[tuple[datetime, Key]] = []
    for key, candidate in candidates.items():
        known = existing.get(key)
        if known is None or known.detail_fetched_at is None:
            new.append((candidate.snapshot.get("popularity") or 0.0, key))
        elif known.detail_fetched_at < fresh_after:
            stale.append((known.detail_fetched_at, key))
    new.sort(key=lambda item: (-item[0], item[1]))
    stale.sort(key=lambda item: (item[0], item[1]))
    return [key for _, key in [*new, *stale]][: max(cap, 0)]


def build_rows(
    candidates: Mapping[Key, Candidate],
    existing: Mapping[Key, Existing],
    details: Mapping[Key, dict],
    now: datetime,
) -> list[PoolRow]:
    """The new pool: every candidate, its snapshot the stored one, then this
    week's discover fields, then any detail fetched now. A title that is on no
    service any more is not here."""
    rows = []
    for key, candidate in candidates.items():
        known = existing.get(key)
        snapshot = {
            **(known.snapshot if known else {}),
            **candidate.snapshot,
            **details.get(key, {}),
        }
        if key in details:
            fetched_at = now
        else:
            fetched_at = known.detail_fetched_at if known else None
        rows.append(
            PoolRow(
                candidate.media_type,
                candidate.tmdb_id,
                snapshot,
                candidate.services,
                now,
                fetched_at,
            )
        )
    return rows


def _detail_snapshot(detail: SourceDetail) -> dict:
    snapshot: dict = {
        "title": detail.title,
        "year": detail.year,
        "poster_url": detail.cover_url,
    }
    if detail.creator:
        snapshot["creator"] = detail.creator
    return {**snapshot, **detail.source_metadata}


async def _discover_all(
    source: PoolSource,
) -> dict[tuple[str, str], list[DiscoverRow]]:
    results: dict[tuple[str, str], list[DiscoverRow]] = {}
    for service, provider_ids in POOL_SERVICES.items():
        for media_type in MEDIA_TYPES:
            rows: list[DiscoverRow] = []
            for page in range(1, PAGES + 1):
                try:
                    found, total_pages = await source.discover(
                        media_type, provider_ids, page
                    )
                except SourceError as error:
                    raise PoolError(
                        f"discover {service}/{media_type} page {page}: {error}"
                    ) from error
                if page == 1 and not found:
                    raise PoolError(
                        f"discover {service}/{media_type} returned no titles"
                    )
                rows.extend(found)
                if page >= total_pages:
                    break
            results[(service, media_type)] = rows
    return results


async def build(
    source: PoolSource,
    existing: Mapping[Key, Existing],
    now: datetime,
    detail_cap: int | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> BuildResult:
    """The new pool's rows. Raises `PoolError` when discover fails or finds
    nothing at all, or when any one (service, type) returns no titles on
    its first page (an empty answer is a failure, so it never replaces a pool
    with nothing or silently drops a service). One detail that fails is skipped;
    a rate limit that survived the retry, `DETAIL_FAILURE_LIMIT` failures in a
    row, or `DETAIL_DEADLINE` seconds end the detail phase, and the rest wait
    for the next run."""
    candidates = merge_discover(await _discover_all(source))
    if not candidates:
        raise PoolError("discover returned no titles")
    cap = DETAIL_CAP if detail_cap is None else detail_cap
    details: dict[Key, dict] = {}
    started = clock()
    failures = 0
    for key in plan_details(candidates, existing, now, cap):
        if clock() - started > DETAIL_DEADLINE:
            logger.warning("watching pool: detail deadline reached")
            break
        try:
            detail = await source.fetch_title(*key)
        except SourceRateLimited:
            logger.warning("watching pool: rate limited, detail phase stopped")
            break
        except SourceError as error:
            logger.warning("watching pool: no detail for %s %s: %s", *key, error)
            failures += 1
            if failures >= DETAIL_FAILURE_LIMIT:
                logger.warning("watching pool: detail phase stopped after failures")
                break
            continue
        failures = 0
        details[key] = _detail_snapshot(detail)
    return BuildResult(
        rows=build_rows(candidates, existing, details, now),
        discovered=len(candidates),
        details_fetched=len(details),
    )


async def load_existing(session: AsyncSession) -> dict[Key, Existing]:
    """The stored pool, by key."""
    rows = await session.scalars(select(StreamingPool))
    return {
        (row.media_type, row.tmdb_id): Existing(row.snapshot, row.detail_fetched_at)
        for row in rows
    }


async def replace_pool(session: AsyncSession, rows: Sequence[PoolRow]) -> None:
    """Swaps the stored pool for `rows` in one transaction and commits; on any
    error the transaction rolls back and the old pool stays."""
    try:
        await session.execute(delete(StreamingPool))
        if rows:
            await session.execute(
                insert(StreamingPool),
                [
                    {
                        "media_type": row.media_type,
                        "tmdb_id": row.tmdb_id,
                        "snapshot": row.snapshot,
                        "services": list(row.services),
                        "last_seen_at": row.last_seen_at,
                        "detail_fetched_at": row.detail_fetched_at,
                    }
                    for row in rows
                ],
            )
        await session.commit()
    except Exception:
        await session.rollback()
        raise
