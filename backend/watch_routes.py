"""The film log's admin routes, under /api/watch (#1062, epic #933).

Search a film on TMDB, log it watched, stopped or seen before, list the log,
delete an entry, and show or hide a film on the public diary (PATCH
/titles/{id}; the public read is behind the public_cache Cache-Control, so a
change reaches visitors within a few minutes). Every write goes through
`watch_log` (the one writer) and holds the title's row lock
(`watch_log.lock_title`), so two sessions logging one film serialise instead
of colliding on the unique key.

The search always answers 200: an unset TMDB token or a TMDB failure is a
`state` with a `reason` the page shows as plain text, not an error. Plan:
docs/planning/2026-12-14-watch-log-page-design.md.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import watch_log
from core.auth import require_admin
from core.deps import make_get_session
from models import Item, ItemType, Watch, WatchTitle
from shelf import playthroughs as playthroughs
from sources.base import SourceAdapter, SourceError, SourceNotConfigured
from sources.tmdb import SHORT_REASON

logger = logging.getLogger(__name__)

FAILED_REASON = "TMDB did not answer. Try again in a moment."
NOTE_MAX = 500
LOG_DEFAULT = 30
LOG_MAX = 200


class SearchResultOut(BaseModel):
    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    # The existing title's is_public; null when the film has no title row.
    is_public: bool | None = None


class SearchOut(BaseModel):
    state: Literal["ok", "not_configured", "failed"]
    reason: str | None
    results: list[SearchResultOut]


class TitleOut(BaseModel):
    id: uuid.UUID
    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    rating: int | None
    seen_before: bool
    is_public: bool
    # Linked to a disc that is private: hidden on the public diary whatever
    # `is_public` says.
    hidden_by_item: bool


class TitleVisibilityOut(BaseModel):
    id: uuid.UUID
    title: str
    is_public: bool
    hidden_by_item: bool


class EntryOut(BaseModel):
    id: uuid.UUID
    watched_on: date
    where: str | None
    minutes_in: int | None
    note: str | None
    run_linked: bool
    title: TitleOut


class LogOut(BaseModel):
    entries: list[EntryOut]


class LoggedOut(BaseModel):
    """`entry` is null for a seen-before log, which writes no watch row.
    `created` is true only for a freshly inserted watch row: false when the log
    closed or moved an existing stopped row, and for seen-before. Undo is safe
    only for a created row."""

    entry: EntryOut | None
    title: TitleOut
    created: bool = False


class DeletedOut(BaseModel):
    id: uuid.UUID


class VisibilityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_public: bool


class LogIn(BaseModel):
    tmdb_id: int = Field(ge=1, le=2_147_483_647)
    title: str = Field(min_length=1, max_length=300)
    year: int | None = Field(default=None, ge=1800, le=2100)
    poster_url: str | None = Field(default=None, max_length=500)
    mode: Literal["watched", "stopped", "seen_before"]
    watched_on: date | None = None
    where: str | None = Field(default=None, max_length=12)
    minutes_in: int | None = Field(default=None, le=100_000)
    rating: int | None = None
    note: str | None = None
    # None leaves the title's flag as it is (a new title starts private).
    is_public: bool | None = None

    @field_validator("note")
    @classmethod
    def _one_short_line(cls, note: str | None) -> str | None:
        if note is None:
            return None
        note = note.strip()
        if "\n" in note or "\r" in note:
            raise ValueError("A note is one line.")
        if len(note) > NOTE_MAX:
            raise ValueError(f"A note is at most {NOTE_MAX} characters.")
        return note or None


async def _hidden_by_item(session: AsyncSession, title: WatchTitle) -> bool:
    """True when the title links to a disc that is not public."""
    if title.item_id is None:
        return False
    public = await session.scalar(
        select(Item.is_public).where(Item.id == title.item_id)
    )
    return public is False


def _title_out(title: WatchTitle, hidden_by_item: bool) -> TitleOut:
    return TitleOut(
        id=title.id,
        tmdb_id=title.tmdb_id,
        title=title.title,
        year=title.year,
        poster_url=title.poster_url,
        rating=title.rating,
        seen_before=title.seen_before,
        is_public=title.is_public,
        hidden_by_item=hidden_by_item,
    )


def _entry_out(watch: Watch, title: WatchTitle, hidden_by_item: bool) -> EntryOut:
    return EntryOut(
        id=watch.id,
        watched_on=watch.watched_on,
        where=watch.where_watched,
        minutes_in=watch.minutes_in,
        note=watch.note,
        run_linked=watch.playthrough_id is not None,
        title=_title_out(title, hidden_by_item),
    )


def check_mode(body: LogIn) -> None:
    """The fields each mode takes; a refusal is a WatchLogError (a 422).
    Runs before any write, the rating included."""
    watch_log.check_rating(body.rating)
    if body.mode == "watched" and body.minutes_in is not None:
        raise watch_log.WatchLogError("A finished watch has no minutes in.")
    if body.mode == "stopped":
        if body.minutes_in is None:
            raise watch_log.WatchLogError("A stop needs the minutes reached.")
        if body.watched_on is not None:
            raise watch_log.WatchLogError("A stop is logged for today, with no date.")
    if body.mode == "seen_before":
        if body.rating is None:
            raise watch_log.WatchLogError("A film seen before needs a rating.")
        if any(
            value is not None
            for value in (body.watched_on, body.where, body.minutes_in, body.note)
        ):
            raise watch_log.WatchLogError(
                "A film seen before takes a rating only, with no date, place, minutes "
                "or note."
            )


async def _lock_item(session: AsyncSession, item_id: uuid.UUID | None) -> None:
    """Locks the disc item a title is linked to, before the title's lock."""
    if item_id is not None:
        await session.get(Item, item_id, with_for_update=True, populate_existing=True)


def _require_same_link(title: WatchTitle, item_id: uuid.UUID | None) -> None:
    """The title's disc link is what was locked for; a changed link is a 409
    (the page says to try again)."""
    if title.item_id != item_id:
        raise HTTPException(
            status_code=409, detail="This film changed while saving. Try again."
        )


def create_watch_router(
    factory: async_sessionmaker[AsyncSession],
    registry: dict[ItemType, SourceAdapter] | None = None,
) -> APIRouter:
    """Builds the log routes bound to this session factory. `registry` supplies
    the film source (`ItemType.MOVIE`); without one, search is not configured."""
    registry = {} if registry is None else registry
    router = APIRouter(
        prefix="/api/watch", tags=["watch"], dependencies=[Depends(require_admin)]
    )

    get_session = make_get_session(factory)

    @router.get("/search", response_model=SearchOut)
    async def search(query: str = Query(min_length=1, max_length=200)) -> SearchOut:
        """Films matching `query`. Always 200: `state` is `ok`,
        `not_configured` (no TMDB token; `reason` says so) or `failed`."""
        adapter = registry.get(ItemType.MOVIE)
        if adapter is None or not adapter.configured():
            return SearchOut(state="not_configured", reason=SHORT_REASON, results=[])
        try:
            found = await adapter.search(query, None)
        except SourceNotConfigured:
            return SearchOut(state="not_configured", reason=SHORT_REASON, results=[])
        except SourceError as error:
            logger.warning("watch search failed: %s", error)
            return SearchOut(state="failed", reason=FAILED_REASON, results=[])
        ids = [int(row.external_id) for row in found]
        flags: dict[int, bool] = {}
        if ids:
            async with factory() as session:
                rows = await session.execute(
                    select(WatchTitle.tmdb_id, WatchTitle.is_public).where(
                        WatchTitle.media_type == "movie",
                        WatchTitle.tmdb_id.in_(ids),
                    )
                )
                flags = dict(rows.tuples().all())
        return SearchOut(
            state="ok",
            reason=None,
            results=[
                SearchResultOut(
                    tmdb_id=int(row.external_id),
                    title=row.title,
                    year=row.year,
                    poster_url=row.thumbnail_url,
                    is_public=flags.get(int(row.external_id)),
                )
                for row in found
            ],
        )

    @router.get("/log", response_model=LogOut)
    async def recent(
        limit: int = Query(default=LOG_DEFAULT, ge=1, le=LOG_MAX),
        session: AsyncSession = Depends(get_session),
    ) -> LogOut:
        """The latest watches, newest first, each with its title."""
        rows = await session.execute(
            select(Watch, WatchTitle, Item.is_public)
            .join(WatchTitle, WatchTitle.id == Watch.title_id)
            .outerjoin(Item, Item.id == WatchTitle.item_id)
            .order_by(Watch.watched_on.desc(), Watch.created_at.desc())
            .limit(limit)
        )
        return LogOut(
            entries=[
                _entry_out(w, t, item_public is False)
                for w, t, item_public in rows.all()
            ]
        )

    @router.post("/log", response_model=LoggedOut)
    async def log(body: LogIn, session: AsyncSession = Depends(get_session)):
        """Logs a film watched, stopped or seen before; finds or creates its
        title under the title lock. A refused watch is a 422."""
        today = playthroughs.server_today()
        try:
            check_mode(body)
            # Lock order: the disc item first, then the title (the item routes
            # do the same). The linked item is found without a lock, locked,
            # and the link re-checked once the title lock is held.
            known = await session.scalar(
                select(WatchTitle).where(
                    WatchTitle.media_type == "movie",
                    WatchTitle.tmdb_id == body.tmdb_id,
                )
            )
            item_id = known.item_id if known is not None else None
            await _lock_item(session, item_id)
            title = await watch_log.lock_title(
                session,
                "movie",
                body.tmdb_id,
                title=body.title,
                year=body.year,
                poster_url=body.poster_url,
            )
            _require_same_link(title, item_id)
            if body.is_public is not None:
                title.is_public = body.is_public
            watch: Watch | None = None
            created = False
            if body.mode == "seen_before":
                await watch_log.mark_seen_before(session, title, body.rating)
            else:
                before = await watch_log._open_watch(session, title)
                watch = await watch_log.log_watch(
                    session,
                    title,
                    body.watched_on or today,
                    minutes_in=body.minutes_in,
                    where=body.where,
                    note=body.note,
                    today=today,
                )
                created = before is None or before.id != watch.id
                if body.rating is not None:
                    await watch_log.set_rating(session, title, body.rating)
        except (watch_log.WatchLogError, playthroughs.PlaythroughError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        hidden = await _hidden_by_item(session, title)
        out = LoggedOut(
            entry=_entry_out(watch, title, hidden) if watch is not None else None,
            title=_title_out(title, hidden),
            created=created,
        )
        await session.commit()
        return out

    @router.delete("/log/{watch_id}", response_model=DeletedOut)
    async def delete(
        watch_id: uuid.UUID, session: AsyncSession = Depends(get_session)
    ) -> DeletedOut:
        """Deletes a watch with no disc run; a run's watch is a 422."""
        watch = await session.get(Watch, watch_id)
        if watch is None:
            raise HTTPException(status_code=404, detail="Not found")
        title = await session.get(WatchTitle, watch.title_id)
        if title is None:
            raise HTTPException(status_code=404, detail="Not found")
        item_id = title.item_id
        try:
            await _lock_item(session, item_id)
            title = await watch_log.lock_title_row(session, title)
            _require_same_link(title, item_id)
        except watch_log.WatchLogError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        # Another session may have deleted it, or linked a run, while we waited.
        watch = await session.get(Watch, watch_id, populate_existing=True)
        if watch is None:
            raise HTTPException(status_code=404, detail="Not found")
        try:
            await watch_log.delete_watch(session, watch)
        except watch_log.WatchLogError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        await session.commit()
        return DeletedOut(id=watch_id)

    @router.patch("/titles/{title_id}", response_model=TitleVisibilityOut)
    async def set_visibility(
        title_id: uuid.UUID,
        body: VisibilityIn,
        session: AsyncSession = Depends(get_session),
    ) -> TitleVisibilityOut:
        """Shows or hides a film on the public diary. The public read sits
        behind the public Cache-Control (public_cache.py), so a change can take
        a few minutes to reach visitors."""
        title = await session.get(WatchTitle, title_id)
        if title is None:
            raise HTTPException(status_code=404, detail="Not found")
        item_id = title.item_id
        try:
            await _lock_item(session, item_id)
            title = await watch_log.lock_title_row(session, title)
            _require_same_link(title, item_id)
        except watch_log.WatchLogError as error:
            raise HTTPException(status_code=404, detail="Not found") from error
        title.is_public = body.is_public
        out = TitleVisibilityOut(
            id=title.id,
            title=title.title,
            is_public=title.is_public,
            hidden_by_item=await _hidden_by_item(session, title),
        )
        await session.commit()
        return out

    return router
