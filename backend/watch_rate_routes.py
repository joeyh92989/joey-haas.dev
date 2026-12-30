"""Rate a few to start the taste profile: `/api/watching/rate` (#1072, epic #933).

`GET` lists titles that have no rating yet: the pool's popular films and shows
(`streaming_pool`, ordered by the snapshot's `popularity`) and the owned discs
that carry a TMDB id. A title is left out once its `watch_titles` row has a
rating, `seen_before` or any watch, or its disc has a rating. A pool row that is
also an owned disc shows once, as a disc, with its services. It reads stored
rows only: no TMDB call, no model call, no migration.

`POST` rates one title as seen before the log began (`watch_log.mark_seen_before`:
the rating on the title and its disc, no dated watch). The film log's route is
film-only and carries watch fields, so a show rates here too. A rating of null
clears it, only while the title has no watches, and never links a disc. A rating
links a disc not yet linked, in the same transaction, except a public disc whose
private title already holds a rating or a watch (`watch_log.link_would_publish`,
#1318): the rating is then saved on the title only. Lock order as
`watch_routes.log`: the disc item first, then the title. Admin only, at the router.
Plan:
docs/planning/2026-12-17-watching-rate-a-few-design.md.
"""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

import watch_log
from core.auth import require_admin
from core.deps import get_session
from models import (
    Item,
    ItemType,
    OwnedFormat,
    StreamingPool,
    Watch,
    WatchTitle,
)
from watch_routes import TitleOut, _hidden_by_item, _lock_item, _require_same_link
from watch_routes import _title_out as _title_out

PAGE_SIZE = 24

Kind = Literal["all", "movie", "tv", "disc"]


class CardOut(BaseModel):
    media_type: Literal["movie", "tv"]
    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    source: Literal["pool", "disc"]
    # The pool service keys that hold the title; empty for a disc with none.
    services: list[str]
    # Discs only.
    disc_format: str | None = None
    item_id: uuid.UUID | None = None


class RateOut(TitleOut):
    # False when the title has dated watches: the rating stays, so Undo is
    # refused and the page hides it.
    undoable: bool = True


class RateListOut(BaseModel):
    cards: list[CardOut]
    has_more: bool
    # `streaming_pool` has no rows: the weekly build has not run.
    pool_empty: bool


class RateIn(BaseModel):
    media_type: Literal["movie", "tv"]
    tmdb_id: int = Field(ge=1, le=2_147_483_647)
    title: str = Field(min_length=1, max_length=500)
    year: int | None = Field(default=None, ge=1800, le=2100)
    poster_url: str | None = Field(default=None, max_length=2000)
    # None clears the rating (undo).
    rating: int | None = None


router = APIRouter(
    prefix="/api/watching",
    tags=["watching"],
    dependencies=[Depends(require_admin)],
)


def install(app: FastAPI) -> None:
    """Include the router. No deps: it reads and writes the database only."""
    app.include_router(router)


def _popularity(row: StreamingPool) -> float:
    value = row.snapshot.get("popularity")
    return float(value) if isinstance(value, int | float) else 0.0


def _year(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


async def _done_keys(session: AsyncSession) -> set[tuple[str, int]]:
    """Titles already rated, seen before or logged: nothing left to ask."""
    rows = await session.execute(
        select(WatchTitle.media_type, WatchTitle.tmdb_id).where(
            (WatchTitle.rating.is_not(None))
            | WatchTitle.seen_before
            | exists().where(Watch.title_id == WatchTitle.id)
        )
    )
    return {(media_type, tmdb_id) for media_type, tmdb_id in rows}


async def _disc_cards(
    session: AsyncSession, services: dict[int, list[str]], done: set[tuple[str, int]]
) -> list[CardOut]:
    items = await session.scalars(
        select(Item)
        .where(
            Item.type == ItemType.MOVIE,
            Item.external_source == "tmdb",
            # NULL counts as owned; a want-row is not a disc on the shelf.
            or_(Item.owned_format.is_(None), Item.owned_format != OwnedFormat.NONE),
            Item.rating.is_(None),
        )
        .order_by(Item.title, Item.id)
    )
    cards: list[CardOut] = []
    seen: set[int] = set()
    for item in items:
        tmdb_id = watch_log.tmdb_movie_id(item)
        if tmdb_id is None or tmdb_id in seen or ("movie", tmdb_id) in done:
            continue
        seen.add(tmdb_id)
        cards.append(
            CardOut(
                media_type="movie",
                tmdb_id=tmdb_id,
                title=item.title,
                year=item.year,
                poster_url=item.cover_url,
                source="disc",
                services=services.get(tmdb_id, []),
                disc_format=item.disc_format.value if item.disc_format else None,
                item_id=item.id,
            )
        )
    return cards


def _pool_cards(pool: list[StreamingPool], skip: set[tuple[str, int]]) -> list[CardOut]:
    cards: list[CardOut] = []
    for row in sorted(pool, key=lambda r: (-_popularity(r), r.tmdb_id)):
        key = (row.media_type, row.tmdb_id)
        title = row.snapshot.get("title")
        if key in skip or not isinstance(title, str) or not title:
            continue
        poster = row.snapshot.get("poster_url")
        cards.append(
            CardOut(
                media_type="tv" if row.media_type == "tv" else "movie",
                tmdb_id=row.tmdb_id,
                title=title,
                year=_year(row.snapshot.get("year")),
                poster_url=poster if isinstance(poster, str) else None,
                source="pool",
                services=[s for s in row.services if isinstance(s, str)],
            )
        )
    return cards


@router.get("/rate", response_model=RateListOut)
async def list_to_rate(
    kind: Kind = "all",
    page: int = Query(default=0, ge=0, le=10_000),
    session: AsyncSession = Depends(get_session),
) -> RateListOut:
    """One page of titles to rate: discs first, then the pool by popularity."""
    pool = list(await session.scalars(select(StreamingPool)))
    done = await _done_keys(session)
    pool_services = {
        row.tmdb_id: [s for s in row.services if isinstance(s, str)]
        for row in pool
        if row.media_type == "movie"
    }
    discs = await _disc_cards(session, pool_services, done)
    disc_keys = {(card.media_type, card.tmdb_id) for card in discs}
    pooled = _pool_cards(pool, done | disc_keys)
    if kind == "disc":
        cards = discs
    elif kind == "movie":
        cards = discs + [c for c in pooled if c.media_type == "movie"]
    elif kind == "tv":
        cards = [c for c in pooled if c.media_type == "tv"]
    else:
        cards = discs + pooled
    start = page * PAGE_SIZE
    return RateListOut(
        cards=cards[start : start + PAGE_SIZE],
        has_more=len(cards) > start + PAGE_SIZE,
        pool_empty=not pool,
    )


async def _unlinked_disc(session: AsyncSession, tmdb_id: int) -> Item | None:
    """An owned film disc carrying this TMDB id that no title is linked to.
    A want-list row (`owned_format` none) is not a disc; unset counts as
    owned."""
    return await session.scalar(
        select(Item)
        .where(
            Item.type == ItemType.MOVIE,
            Item.external_source == "tmdb",
            Item.external_id == str(tmdb_id),
            or_(Item.owned_format.is_(None), Item.owned_format != OwnedFormat.NONE),
            ~exists().where(WatchTitle.item_id == Item.id),
        )
        .order_by(Item.created_at, Item.id)
        .limit(1)
    )


@router.post("/rate", response_model=RateOut)
async def rate(body: RateIn, session: AsyncSession = Depends(get_session)) -> RateOut:
    """Rates a title seen before the log, or clears that rating (null). A
    refusal is a 422 with a string `detail`."""
    try:
        watch_log.check_rating(body.rating)
        known = await session.scalar(
            select(WatchTitle).where(
                WatchTitle.media_type == body.media_type,
                WatchTitle.tmdb_id == body.tmdb_id,
            )
        )
        if body.rating is None and known is None:
            raise watch_log.WatchLogError("There is no rating to clear.")
        disc: Item | None = None
        item_id = known.item_id if known is not None else None
        # A clear never links: it would wipe the disc's own rating.
        if (
            body.rating is not None
            and body.media_type == "movie"
            and (known is None or known.item_id is None)
        ):
            disc = await _unlinked_disc(session, body.tmdb_id)
            item_id = disc.id if disc is not None else None
        # Lock order: the disc item first, then the title.
        await _lock_item(session, item_id)
        title = await watch_log.lock_title(
            session,
            body.media_type,
            body.tmdb_id,
            title=body.title,
            year=body.year,
            poster_url=body.poster_url,
        )
        if disc is not None and title.item_id is None:
            # A skipped link leaves the rating on the title alone (#1318).
            if not await watch_log.link_would_publish(session, title, disc):
                await watch_log.link(session, title, disc)
        else:
            _require_same_link(title, item_id)
        has_watch = await session.scalar(
            select(exists().where(Watch.title_id == title.id))
        )
        undoable = not has_watch
        if body.rating is None:
            if has_watch:
                raise watch_log.WatchLogError(
                    "This title is in the watch log; its rating stays."
                )
            await watch_log.set_rating(session, title, None)
            title.seen_before = False
            await session.flush()
        elif has_watch:
            # Linking can add dated `disc` watches from finished runs: a title
            # with watches is never marked seen before.
            await watch_log.set_rating(session, title, body.rating)
        else:
            await watch_log.mark_seen_before(session, title, body.rating)
    except watch_log.WatchLogError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    out = RateOut(
        **_title_out(title, await _hidden_by_item(session, title)).model_dump(),
        undoable=undoable,
    )
    await session.commit()
    return out
