"""The disc shelf views: `GET /api/watching/discs?view=` (#1073, epic #933).

Three questions over the movie discs on the shelf, from stored rows only (no
TMDB call, nothing written, no public surface): which discs are unwatched,
which are DVDs worth replacing, and which are also on a streaming service.
One call answers the chosen view's rows and the counts of all three, so the
page's tabs switch without refetching. Admin only: a service is never shown
on a public page.

**A disc** is a movie `Item` that is owned: `owned_format` is NULL or not
`none` (the rule `continuing.py` and `shelf/lists.py` use; a NULL counts as
owned). The want list (`none`) and any other type are not discs.
Plan: docs/planning/2026-12-17-watching-disc-views-design.md.

- **unwatched**: no finished watch. A linked disc (a `watch_titles` row with
  its `item_id`) has no `watches` row with `minutes_in IS NULL` and is not
  `seen_before`; an unlinked disc has `times_completed = 0` and no finished
  playthrough. A stopped watch is not a finished one.
- **upgrade**: `disc_format = 'dvd'`. The format is the only signal, so
  nothing here claims a price or an availability.
- **on_service**: the disc's TMDB id (its linked title's, else the item's own
  `tmdb` external id) has a `streaming_pool` film row with a non-empty
  `services`; the row carries those service keys. A disc with no TMDB id
  cannot join; `unlinked` lists those. `pool_empty` is true when the pool has
  no rows (the weekly build has not run); `pool_built_at` is its newest
  `last_seen_at`.

Sorted by title; no pagination, but a hard `ROW_CAP` with `truncated`.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth import require_admin
from core.deps import get_session
from models import (
    Item,
    ItemType,
    Playthrough,
    PlaythroughOutcome,
    StreamingPool,
    Watch,
    WatchTitle,
)
from shelf.models import MovieDiscFormat, OwnedFormat

ROW_CAP = 500

View = Literal["unwatched", "upgrade", "on_service"]


class DiscOut(BaseModel):
    item_id: uuid.UUID
    slug: str | None
    title: str
    year: int | None
    poster_url: str | None
    disc_format: MovieDiscFormat | None
    # The service keys (on_service only); null in the other views.
    services: list[str] | None = None


class SkippedOut(BaseModel):
    item_id: uuid.UUID
    title: str
    year: int | None


class CountsOut(BaseModel):
    unwatched: int
    upgrade: int
    on_service: int


class DiscsOut(BaseModel):
    view: View
    rows: list[DiscOut]
    truncated: bool
    counts: CountsOut
    # Every disc on the shelf, whatever the view.
    disc_count: int
    unlinked_count: int
    unlinked: list[SkippedOut]
    pool_empty: bool
    pool_built_at: datetime | None


router = APIRouter(
    prefix="/api/watching", tags=["watching"], dependencies=[Depends(require_admin)]
)


def _tmdb_id(item: Item, title: WatchTitle | None) -> int | None:
    """The disc's film id on TMDB: its linked title's, else its own."""
    if title is not None:
        return title.tmdb_id
    if item.external_source == "tmdb" and (item.external_id or "").isdigit():
        return int(item.external_id or "")
    return None


@router.get("/discs", response_model=DiscsOut)
async def discs(
    view: View = Query(default="unwatched"),
    session: AsyncSession = Depends(get_session),
) -> DiscsOut:
    """The movie discs for one view, with the counts of all three."""
    items = list(
        (
            await session.execute(
                select(Item).where(
                    Item.type == ItemType.MOVIE,
                    or_(
                        Item.owned_format.is_(None),
                        Item.owned_format != OwnedFormat.NONE,
                    ),
                )
            )
        ).scalars()
    )
    ids = [item.id for item in items]
    titles = {
        title.item_id: title
        for title in (
            await session.execute(
                select(WatchTitle).where(
                    WatchTitle.media_type == "movie", WatchTitle.item_id.in_(ids)
                )
            )
        ).scalars()
    }
    title_ids = [title.id for title in titles.values()]
    finished_titles = set(
        (
            await session.execute(
                select(Watch.title_id)
                .where(Watch.title_id.in_(title_ids), Watch.minutes_in.is_(None))
                .distinct()
            )
        ).scalars()
    )
    run_items = set(
        (
            await session.execute(
                select(Playthrough.item_id)
                .where(
                    Playthrough.item_id.in_(ids),
                    Playthrough.outcome == PlaythroughOutcome.FINISHED,
                )
                .distinct()
            )
        ).scalars()
    )
    tmdb_ids = {item.id: _tmdb_id(item, titles.get(item.id)) for item in items}
    wanted = [tmdb for tmdb in tmdb_ids.values() if tmdb is not None]
    pool = {
        row.tmdb_id: [str(service) for service in row.services]
        for row in (
            await session.execute(
                select(StreamingPool).where(
                    StreamingPool.media_type == "movie",
                    StreamingPool.tmdb_id.in_(wanted),
                )
            )
        ).scalars()
        if row.services
    }
    pool_rows, pool_built_at = (
        await session.execute(
            select(func.count(), func.max(StreamingPool.last_seen_at)).select_from(
                StreamingPool
            )
        )
    ).one()

    def unwatched(item: Item) -> bool:
        title = titles.get(item.id)
        if title is not None:
            return title.id not in finished_titles and not title.seen_before
        return item.times_completed == 0 and item.id not in run_items

    members: dict[str, list[Item]] = {
        "unwatched": [item for item in items if unwatched(item)],
        "upgrade": [item for item in items if item.disc_format == MovieDiscFormat.DVD],
        "on_service": [
            item
            for item in items
            if tmdb_ids[item.id] is not None and tmdb_ids[item.id] in pool
        ],
    }
    unlinked = sorted(
        (item for item in items if tmdb_ids[item.id] is None),
        key=lambda item: item.title.casefold(),
    )

    def poster(item: Item) -> str | None:
        title = titles.get(item.id)
        return (title.poster_url if title else None) or item.cover_url

    chosen = sorted(members[view], key=lambda item: item.title.casefold())
    rows = [
        DiscOut(
            item_id=item.id,
            slug=item.slug,
            title=item.title,
            year=item.year,
            poster_url=poster(item),
            disc_format=item.disc_format,
            services=pool.get(tmdb_ids[item.id] or 0) if view == "on_service" else None,
        )
        for item in chosen[:ROW_CAP]
    ]
    return DiscsOut(
        view=view,
        rows=rows,
        truncated=len(chosen) > ROW_CAP,
        counts=CountsOut(**{key: len(found) for key, found in members.items()}),
        disc_count=len(items),
        unlinked_count=len(unlinked),
        unlinked=[
            SkippedOut(item_id=item.id, title=item.title, year=item.year)
            for item in unlinked[:ROW_CAP]
        ],
        pool_empty=pool_rows == 0,
        pool_built_at=pool_built_at,
    )


def install(app: FastAPI) -> None:
    """Include the router. Call once per app, after `app.state.session_factory`
    is set."""
    app.include_router(router)
