"""GET /api/public/queue: this week's Watching queue (#1071).

One entry per shown slot. The response model is the privacy gate: it has the
five fields the page shows and nothing else, so a column added to
`watch_queue_slots` later cannot reach the public body. Never carried: the
services (admin only), the reason, the score, minutes, episodes, slot counts,
the TMDB id, or any id.

Slot status -> state: `open` is `up_next`, `watched` is `watched`, `stopped` is
`paused`. `swapped` and `skipped` are never shown. `movie` is `film` and `tv`
is `show`.

Visibility mirrors the diary (`public/watched.py`, test pinned in
tests/test_public_queue.py): a slot with a `title_id` is shown only when that
log title is public and unlinked or linked to a public item. The log title is
found by `title_id`, or, when the slot has none, by its `(media_type, tmdb_id)`
key (unique), since a new pick's `title_id` stays null when the title is logged
after the build; a private title made later therefore hides the pick. With no
title row at all, a pick is public TMDB data and shows only while it is a `new`
slot still `open`: `title_id` is ON DELETE SET NULL, so a carry-over or a
logged slot with none may be a deleted private title, and is hidden. Title,
year and poster come from the slot's own snapshot.

No server-side cache, but the route is behind the public Cache-Control
(core/middleware/public_cache.py: 60 seconds plus stale-while-revalidate 300).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from models import Item, WatchQueueSlot, WatchTitle

_LINKED = aliased(Item)

_STATES: dict[str, Literal["up_next", "watched", "paused"]] = {
    "open": "up_next",
    "watched": "watched",
    "stopped": "paused",
}
_MEDIA: dict[str, Literal["film", "show"]] = {"movie": "film", "tv": "show"}

# The log title behind a slot (by id, else by key), when there is one: public,
# and unlinked or linked to a public item (the diary's rule).
_TITLE_MATCH = or_(
    WatchTitle.id == WatchQueueSlot.title_id,
    and_(
        WatchQueueSlot.title_id.is_(None),
        WatchTitle.media_type == WatchQueueSlot.media_type,
        WatchTitle.tmdb_id == WatchQueueSlot.tmdb_id,
    ),
)
_VISIBLE = or_(
    and_(
        WatchTitle.id.is_(None),
        WatchQueueSlot.title_id.is_(None),
        WatchQueueSlot.kind == "new",
        WatchQueueSlot.status == "open",
    ),
    (WatchTitle.is_public.is_(True))
    & or_(WatchTitle.item_id.is_(None), _LINKED.is_public.is_(True)),
)


class PublicQueueEntry(BaseModel):
    title: str
    year: int | None
    poster_url: str | None
    media_type: Literal["film", "show"]
    state: Literal["up_next", "watched", "paused"]


class PublicQueueOut(BaseModel):
    entries: list[PublicQueueEntry]


async def load_public_queue(session: AsyncSession) -> PublicQueueOut:
    """The visible slots in queue position order, in one statement."""
    statement = (
        select(
            WatchQueueSlot.snapshot,
            WatchQueueSlot.media_type,
            WatchQueueSlot.status,
        )
        .outerjoin(WatchTitle, _TITLE_MATCH)
        .outerjoin(_LINKED, _LINKED.id == WatchTitle.item_id)
        .where(WatchQueueSlot.status.in_(_STATES), _VISIBLE)
        .order_by(WatchQueueSlot.position, WatchQueueSlot.id)
    )
    entries: list[PublicQueueEntry] = []
    for snapshot, media_type, status in (await session.execute(statement)).all():
        snapshot = snapshot or {}
        year = snapshot.get("year")
        poster = snapshot.get("poster_url")
        entries.append(
            PublicQueueEntry(
                title=str(snapshot.get("title") or ""),
                year=year if isinstance(year, int) else None,
                poster_url=poster if isinstance(poster, str) else None,
                media_type=_MEDIA[media_type],
                state=_STATES[status],
            )
        )
    return PublicQueueOut(entries=entries)
