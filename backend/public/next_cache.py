"""A single-entry cache in front of GET /api/public/next (spec, PR 2, D3).

Building the body costs about a second of CPU on Render's free tier, and it
blocks the event loop while it runs. The body is rebuilt only when something
it is built from changes, which next_fingerprint reads with one primary-key
lookup (#1008):

- the UTC day. The picks are live (public_picks) and read no shown,
  skipped or pinned event, only "never" events dated before today's UTC
  midnight, so an event written today changes nothing until tomorrow; the
  day also seeds the picks' jitter and decides which dates are still to
  come;
- `public_revision.rev`, a counter that triggers in the database bump on
  every INSERT, UPDATE, DELETE and TRUNCATE of `items`, `recommendations`,
  `playthroughs`, `play_sessions`, `comic_issues`, `comic_volumes`,
  `comic_volume_collects` and `catalogue_runs` (models.PUBLIC_REVISION_TABLES,
  migration 0043). The bump is deferred to the writer's commit, so it lands
  atomically with the data: a reader that sees revision N sees every row
  committed up to N, whoever wrote them (the ORM, bulk SQL, `psql`, a script,
  a second worker), and an earlier transaction committing later still moves it.

A spurious change only costs a rebuild; a missed one would publish stale
data, so the triggers err wide (any write to a covered table). A table the
bodies read that has no trigger is a stale-data bug: add its trigger in a
migration and to PUBLIC_REVISION_TABLES. Admin routes never use this: the store
list stays live.

Deliberately stricter than the uncached route: a "never" event the admin
restore route deletes leaves the fingerprint unchanged, so a restored game
reappears at the next UTC midnight rather than at once.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Generic, TypeVar

from sqlalchemy import Text, cast, func, literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession

from models import (
    CatalogueRun,
    ComicIssue,
    ComicVolume,
    ComicVolumeCollect,
    Item,
    PlaySession,
    Playthrough,
    PublicRevision,
    Recommendation,
)

Body = TypeVar("Body")
Build = Callable[[AsyncSession, datetime], Awaitable[Body]]


# The tables the xmin fingerprint covered (plus catalogue_runs below); the
# contract test checks the triggers cover every one.
LEGACY_FINGERPRINT_MODELS = (
    Item,
    Recommendation,
    Playthrough,
    PlaySession,
    ComicIssue,
    ComicVolume,
    ComicVolumeCollect,
)

# A table without an `id` names its key columns.
_LEGACY_KEYS: dict[type, tuple] = {ComicIssue: (ComicIssue.item_id, ComicIssue.number)}


async def next_fingerprint(session: AsyncSession, now: datetime) -> tuple:
    """Everything /api/public/next's body depends on, as one comparable tuple.

    Pick for me's body is built from the same inputs and shares it. Neither
    reads a "never" dated today, so the day alone carries the nevers: a
    transaction that began before midnight and commits after the day's first
    rebuild waits for the next day, on both pages.

    One primary-key read. A missing counter row (it is seeded by the migration
    and recreated by the trigger on the next write) reads as 0.
    """
    rev = (
        await session.execute(select(PublicRevision.rev).where(PublicRevision.id == 1))
    ).scalar_one_or_none()
    return (now.astimezone(UTC).date(), rev or 0)


def _rows(model, *keys) -> tuple:
    """A row count and an order-free digest of every row's (id, xmin).

    hashtextextended is 64-bit; summed as numeric it cannot overflow, and a
    changed row moves the sum unless two 64-bit hashes collide.
    """
    xmin = cast(literal_column(f"{model.__tablename__}.xmin"), Text)
    ident = [cast(key, Text) for key in keys] or [cast(model.id, Text)]
    stamp = func.concat(*[part for key in ident for part in (key, ":")], xmin)
    return (
        select(func.count()).select_from(model).scalar_subquery(),
        select(func.coalesce(func.sum(func.hashtextextended(stamp, 0)), 0))
        .select_from(model)
        .scalar_subquery(),
    )


async def legacy_fingerprint(session: AsyncSession, now: datetime) -> tuple:
    """The xmin digest fingerprint that #1008 replaced, kept until a rollback is
    no longer needed (spike #980). Nothing calls it outside tests.

    Pick for me's body is built from the same inputs and shares it. Neither
    reads a "never" dated today, so the day alone carries the nevers: a
    transaction that began before midnight and commits after the day's first
    rebuild waits for the next day, on both pages.
    """
    row = (
        await session.execute(
            select(
                *[
                    column
                    for model in LEGACY_FINGERPRINT_MODELS
                    for column in _rows(model, *_LEGACY_KEYS.get(model, ()))
                ],
                select(func.count(CatalogueRun.finished_at)).scalar_subquery(),
                select(func.max(CatalogueRun.finished_at)).scalar_subquery(),
            )
        )
    ).one()
    return (now.astimezone(UTC).date(), *row)


class PublicNextCache(Generic[Body]):
    """Holds one built body and the fingerprint it was built at.

    Any body built only from what next_fingerprint covers may use one: Pick
    for me (public/pick_for_me.py) has its own instance, since its "never"
    events count only before today's UTC midnight and the day is in the key.
    """

    def __init__(self) -> None:
        self._key: tuple | None = None
        self._body: Body | None = None
        self._lock = asyncio.Lock()

    async def get(
        self, session: AsyncSession, now: datetime, build: Build[Body]
    ) -> Body:
        """The cached body when the fingerprint is unchanged, else a fresh
        build. The fingerprint is read outside the lock, so a hit never
        waits on a rebuild; concurrent misses build once.

        The fingerprint is read again once the lock is held, so a request
        that queued behind a newer build never overwrites its key. The build
        runs after that read, so a body is never older than its key: a write
        landing in between only costs one more rebuild on the next request.
        """
        key = await next_fingerprint(session, now)
        if key == self._key and self._body is not None:
            return self._body
        async with self._lock:
            # A request that queued here may hold a fingerprint a newer build
            # has since replaced: read it again, so a stale one never rebuilds
            # or overwrites the newer key (#944).
            key = await next_fingerprint(session, now)
            if key != self._key or self._body is None:
                self._body = await build(session, now)
                self._key = key
            return self._body
