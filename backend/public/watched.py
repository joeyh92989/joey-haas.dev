"""GET /api/public/watched: the film diary (#1063).

One entry per finished watch of a film. The response model is the privacy
gate: it has the five fields the page shows and nothing else, so a column
added to `watches` or `watch_titles` later cannot reach the public body.
Never carried: where it was watched, the note, minutes in, the title's item
link, its TMDB id, or any id.

Visibility, in one place (`_VISIBLE`): the title is public, and it is either
unlinked or linked to a public item. A title linked to a private item is
hidden whatever its own flag says. A stopped watch (`minutes_in` set) is not
"watched"; a show is out of scope; a film rated with no date has no watch row,
so it has nothing to sit under.

No server-side cache, but the route is behind the public Cache-Control
(core/middleware/public_cache.py: 60 seconds plus stale-while-revalidate 300),
so a title made private can stay visible for a few minutes.
"""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from models import Item, Watch, WatchTitle

_LINKED = aliased(Item)

_VISIBLE = and_(
    WatchTitle.media_type == "movie",
    WatchTitle.is_public.is_(True),
    or_(WatchTitle.item_id.is_(None), _LINKED.is_public.is_(True)),
    Watch.minutes_in.is_(None),
)


class PublicWatchedEntry(BaseModel):
    title: str
    year: int | None
    poster_url: str | None
    rating: int | None
    watched_on: date


class PublicWatchedOut(BaseModel):
    entries: list[PublicWatchedEntry]


async def load_public_watched(session: AsyncSession) -> PublicWatchedOut:
    """Finished film watches of visible titles, newest first, then title.

    One statement: the linked item is an outer join, not a lookup per title.
    """
    statement = (
        select(
            WatchTitle.title,
            WatchTitle.year,
            WatchTitle.poster_url,
            WatchTitle.rating,
            Watch.watched_on,
        )
        .join(WatchTitle, WatchTitle.id == Watch.title_id)
        .outerjoin(_LINKED, _LINKED.id == WatchTitle.item_id)
        .where(_VISIBLE)
        .order_by(Watch.watched_on.desc(), WatchTitle.title, Watch.id)
    )
    rows = (await session.execute(statement)).all()
    return PublicWatchedOut(
        entries=[
            PublicWatchedEntry(
                title=title,
                year=year,
                poster_url=poster_url,
                rating=rating,
                watched_on=watched_on,
            )
            for title, year, poster_url, rating, watched_on in rows
        ]
    )
