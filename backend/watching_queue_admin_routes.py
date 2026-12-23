"""The Watching queue page's routes, under /api/watching/queue (#1070, epic #933).

Reads and acts on the queue the weekly job builds (`watch_queue_slots`,
`watching_queue.py`): list it, re-check each open entry's availability, mark an
entry watched or stopped (through `watch_log`, the one writer, under the
title's row lock like POST /api/watch/log), swap it for the next best pool
title that fits, or skip it. Admin only, at the router; the nightly job token
reaches none of these, so `core.auth.JOB_ROUTES` is unchanged.

`services` come from the pool and TMDB and never leave this router: no entry
carries them, only `available`. A re-check is the one TMDB call, at most three
lookups, made with no transaction open (#645). A lookup that fails leaves its
entry as it was (unknown), never marked gone. Plan:
docs/planning/2026-12-17-watching-queue-page-design.md.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, field
from datetime import date

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

import watch_log
import watching_queue
from core.auth import require_admin
from core.deps import get_session, require_lock, state_of
from db import release_transaction
from models import ItemType, StreamingPool, Watch, WatchQueueSlot, WatchTitle
from shelf import playthroughs
from shelf.picker import build_taste
from shelf.picker_routes import load_log_items
from sources.base import SourceAdapter, SourceError
from sources.tmdb import TmdbSource
from sources.watching_providers import POOL_SERVICES
from watch_routes import NOTE_MAX, _lock_item, _require_same_link

logger = logging.getLogger(__name__)

SKIPPED = "tmdb not configured"
SHOWN = ("open", "watched", "stopped")
CHECKED_KEY = "availability_checked"
NO_SWAP = "Nothing in the pool fits this slot."
BUSY = "The queue is being rebuilt or swapped; try again."


class EntryOut(BaseModel):
    id: uuid.UUID
    position: int
    kind: str
    media_type: str
    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    slots_used: int
    minutes: int | None
    season: int | None
    episode: int | None
    episodes: int | None
    reason: str
    status: str
    # False only when no service carries it after a re-check; null before one.
    available: bool | None
    # The log title this entry is, once one exists (null before): its id, and
    # whether the public diary shows it. Admin only; the public queue has neither.
    title_id: uuid.UUID | None
    title_public: bool | None


class QueueOut(BaseModel):
    built_at: str | None
    slots_total: int
    slots_used: int
    entries: list[EntryOut]


class RecheckOut(BaseModel):
    ok: bool
    skipped: str | None = None
    checked: int


class WatchedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    watched_on: date
    rating: int | None = None
    note: str | None = None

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


class StoppedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    minutes_in: int = Field(ge=1, le=100_000)


@dataclass
class QueueAdminDeps:
    """The source registry; the film adapter is TMDB."""

    registry: dict[ItemType, SourceAdapter] = field(default_factory=dict)


router = APIRouter(
    prefix="/api/watching/queue",
    tags=["watching"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> QueueAdminDeps:
    return state_of(
        request, "watching_queue_admin", "watching_queue_admin_routes.install(app, ...)"
    )


def install(app: FastAPI, deps: QueueAdminDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.watching_queue_admin = deps
    app.include_router(router)


def _entry_out(slot: WatchQueueSlot, title: WatchTitle | None = None) -> EntryOut:
    snapshot = slot.snapshot or {}
    year = snapshot.get("year")
    checked = bool(snapshot.get(CHECKED_KEY))
    return EntryOut(
        id=slot.id,
        position=slot.position,
        kind=slot.kind,
        media_type=slot.media_type,
        tmdb_id=slot.tmdb_id,
        title=str(snapshot.get("title") or ""),
        year=year if isinstance(year, int) else None,
        poster_url=snapshot.get("poster_url"),
        slots_used=slot.slots_used,
        minutes=slot.minutes,
        season=slot.season,
        episode=slot.episode,
        episodes=slot.episodes,
        reason=slot.reason,
        status=slot.status,
        available=bool(slot.services) if checked else None,
        title_id=title.id if title is not None else None,
        title_public=title.is_public if title is not None else None,
    )


async def _log_title(session: AsyncSession, slot: WatchQueueSlot) -> WatchTitle | None:
    return await session.scalar(
        select(WatchTitle).where(
            WatchTitle.media_type == slot.media_type,
            WatchTitle.tmdb_id == slot.tmdb_id,
        )
    )


async def _open_slot(session: AsyncSession, slot_id: uuid.UUID) -> WatchQueueSlot:
    """The slot, row-locked; a missing one is a 404, one no longer open a 409."""
    slot = await session.scalar(
        select(WatchQueueSlot)
        .where(WatchQueueSlot.id == slot_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if slot is None:
        raise HTTPException(status_code=404, detail="Not found")
    if slot.status != "open":
        raise HTTPException(status_code=409, detail="This entry is no longer open.")
    return slot


@router.get("", response_model=QueueOut)
async def read_queue(session: AsyncSession = Depends(get_session)) -> QueueOut:
    """This week's entries in position order (swapped and skipped hidden)."""
    slots = list(
        await session.scalars(
            select(WatchQueueSlot)
            .where(WatchQueueSlot.status.in_(SHOWN))
            .order_by(WatchQueueSlot.position)
        )
    )
    keys = {(s.media_type, s.tmdb_id) for s in slots}
    titles = {}
    if keys:
        titles = {
            (t.media_type, t.tmdb_id): t
            for t in await session.scalars(
                select(WatchTitle).where(
                    tuple_(WatchTitle.media_type, WatchTitle.tmdb_id).in_(keys)
                )
            )
        }
    built = max((s.built_at for s in slots), default=None)
    return QueueOut(
        built_at=built.isoformat() if built else None,
        slots_total=watching_queue.CAPACITY,
        slots_used=sum(s.slots_used for s in slots),
        entries=[_entry_out(s, titles.get((s.media_type, s.tmdb_id))) for s in slots],
    )


@router.post("/recheck", response_model=RecheckOut, response_model_exclude_none=True)
async def recheck(
    session: AsyncSession = Depends(get_session),
    deps: QueueAdminDeps = Depends(get_deps),
) -> RecheckOut:
    """One TMDB watch-providers lookup per open entry; rewrites its `services`
    to the pool services that carry it. A failed lookup leaves that entry as it
    was. Without a TMDB token: 200 `skipped`, nothing touched."""
    source = deps.registry.get(ItemType.MOVIE)
    if not isinstance(source, TmdbSource) or not source.configured():
        return RecheckOut(ok=True, skipped=SKIPPED, checked=0)
    targets = [
        (slot.id, slot.media_type, slot.tmdb_id)
        for slot in await session.scalars(
            select(WatchQueueSlot)
            .where(WatchQueueSlot.status == "open")
            .order_by(WatchQueueSlot.position)
        )
    ]
    await release_transaction(session)
    found: dict[uuid.UUID, list[str]] = {}
    for slot_id, media_type, tmdb_id in targets:
        try:
            providers = await source.watch_providers(media_type, tmdb_id)
        except SourceError as error:
            logger.warning("queue recheck: %s %s: %s", media_type, tmdb_id, error)
            continue
        found[slot_id] = sorted(
            key for key, ids in POOL_SERVICES.items() if providers & set(ids)
        )
    checked_on = playthroughs.server_today().isoformat()
    for slot_id, services in found.items():
        slot = await session.scalar(
            select(WatchQueueSlot)
            .where(WatchQueueSlot.id == slot_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if slot is None or slot.status != "open":
            continue  # swapped, skipped or logged while the lookups ran
        slot.services = services
        if slot.kind == "new":
            slot.reason = watching_queue.reason_for(
                services, slot.media_type, slot.minutes or 0, checked=True
            )
        slot.snapshot = {**(slot.snapshot or {}), CHECKED_KEY: checked_on}
    await session.commit()
    return RecheckOut(ok=True, checked=len(found))


async def _locked_title(session: AsyncSession, slot: WatchQueueSlot) -> WatchTitle:
    """The log title for the slot, locked: the disc item first, then the title
    (the order POST /api/watch/log uses); made from the slot's snapshot when the
    log has none."""
    known = await session.scalar(
        select(WatchTitle).where(
            WatchTitle.media_type == slot.media_type,
            WatchTitle.tmdb_id == slot.tmdb_id,
        )
    )
    item_id = known.item_id if known is not None else None
    await _lock_item(session, item_id)
    snapshot = slot.snapshot or {}
    year = snapshot.get("year")
    title = await watch_log.lock_title(
        session,
        slot.media_type,
        slot.tmdb_id,
        title=str(snapshot.get("title") or "Untitled"),
        year=year if isinstance(year, int) else None,
        poster_url=snapshot.get("poster_url"),
    )
    _require_same_link(title, item_id)
    return title


async def _planned_episodes(
    session: AsyncSession, slot: WatchQueueSlot, title: WatchTitle
) -> list[tuple[int, int]]:
    """The slot's episodes in order: `episodes` of them from `(season,
    episode)`, rolling into the next season where the counts say so, less the
    ones the title already has a watch row for (logged since the build)."""
    snapshot = title.snapshot or {}
    if not watching_queue.season_counts(snapshot):
        pooled = await session.scalar(
            select(StreamingPool.snapshot).where(
                StreamingPool.media_type == "tv", StreamingPool.tmdb_id == slot.tmdb_id
            )
        )
        snapshot = pooled or {}
    counts = watching_queue.season_counts(snapshot) or None
    planned = [(slot.season or 1, slot.episode or 1)]
    while len(planned) < (slot.episodes or 1):
        following = watch_log.next_episode([planned[-1]], counts)
        if following is None:
            break
        planned.append(following)
    logged = {
        (row.season, row.episode)
        for row in await session.execute(
            select(Watch.season, Watch.episode).where(
                Watch.title_id == title.id, Watch.season.is_not(None)
            )
        )
    }
    return [pair for pair in planned if pair not in logged]


@router.post("/{slot_id}/watched", response_model=EntryOut)
async def watched(
    slot_id: uuid.UUID, body: WatchedIn, session: AsyncSession = Depends(get_session)
) -> EntryOut:
    """Logs the entry watched: a film once, a show each planned episode in
    order, then the rating if given. A refused log is a 422, an entry no longer
    open a 409."""
    slot = await _open_slot(session, slot_id)
    today = playthroughs.server_today()
    try:
        watch_log.check_rating(body.rating)
        title = await _locked_title(session, slot)
        if slot.media_type == "movie":
            await watch_log.log_watch(
                session, title, body.watched_on, note=body.note, today=today
            )
        else:
            planned = await _planned_episodes(session, slot, title)
            for index, (season, episode) in enumerate(planned):
                await watch_log.log_watch(
                    session,
                    title,
                    body.watched_on,
                    season=season,
                    episode=episode,
                    note=body.note if index == len(planned) - 1 else None,
                    today=today,
                )
            if title.state is None:
                await watch_log.set_state(session, title, "watching")
        if body.rating is not None:
            await watch_log.set_rating(session, title, body.rating)
    except (watch_log.WatchLogError, playthroughs.PlaythroughError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    slot.status = "watched"
    slot.title_id = title.id
    out = _entry_out(slot, title)
    await session.commit()
    return out


@router.post("/{slot_id}/stopped", response_model=EntryOut)
async def stopped(
    slot_id: uuid.UUID, body: StoppedIn, session: AsyncSession = Depends(get_session)
) -> EntryOut:
    """Logs a film stopped `minutes_in` minutes in, for today. A show is a 422
    (it is logged by episode)."""
    slot = await _open_slot(session, slot_id)
    if slot.media_type != "movie":
        raise HTTPException(
            status_code=422, detail="A show is logged by episode, not by minutes."
        )
    today = playthroughs.server_today()
    try:
        title = await _locked_title(session, slot)
        await watch_log.log_watch(
            session, title, today, minutes_in=body.minutes_in, today=today
        )
    except (watch_log.WatchLogError, playthroughs.PlaythroughError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    slot.status = "stopped"
    slot.title_id = title.id
    out = _entry_out(slot, title)
    await session.commit()
    return out


@router.post("/{slot_id}/swap", response_model=EntryOut)
async def swap(
    request: Request,
    slot_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
) -> EntryOut:
    """Replaces an open entry with the best scored pool title that takes no
    more slots and is not already queued or logged. The old row becomes
    `swapped`; the new one takes its position. 409 when nothing fits, or while
    the weekly build or another swap holds the queue lock (two swaps could
    otherwise pick the same title)."""
    lock = state_of(
        request, "watching_queue", "watching_queue_routes.install(app, ...)"
    ).lock
    require_lock(lock, detail=BUSY)
    async with lock:
        return await _swap(session, slot_id)


async def _swap(session: AsyncSession, slot_id: uuid.UUID) -> EntryOut:
    slot = await _open_slot(session, slot_id)
    today = playthroughs.server_today()
    pool = await watching_queue.load_pool(session)
    titles = await watching_queue.load_log_titles(session)
    taste = build_taste(await load_log_items(session), today)
    queued = {
        (row.media_type, row.tmdb_id)
        for row in await session.scalars(select(WatchQueueSlot))
    }
    _, excluded = watching_queue.classify(
        titles,
        {(p.media_type, p.tmdb_id): p.services for p in pool},
        {(p.media_type, p.tmdb_id): p.snapshot for p in pool},
    )
    candidates = watching_queue.candidate_entries(pool, taste, today, excluded)
    pick = watching_queue.pick_swap(candidates, slot.slots_used, queued)
    if pick is None:
        raise HTTPException(status_code=409, detail=NO_SWAP)
    slot.status = "swapped"
    new = WatchQueueSlot(
        id=uuid.uuid4(),
        position=slot.position,
        kind=pick.kind,
        media_type=pick.media_type,
        tmdb_id=pick.tmdb_id,
        title_id=pick.title_id,
        slots_used=pick.slots_used,
        season=pick.season,
        episode=pick.episode,
        episodes=pick.episodes,
        minutes=pick.minutes,
        score=pick.score,
        reason=pick.reason,
        services=list(pick.services),
        snapshot=pick.snapshot,
        status="open",
        built_at=slot.built_at,
    )
    session.add(new)
    await session.flush()
    out = _entry_out(new, await _log_title(session, new))
    await session.commit()
    return out


@router.post("/{slot_id}/skip", response_model=EntryOut)
async def skip(
    slot_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> EntryOut:
    """ "Not this week": the entry is skipped and hidden from the page."""
    slot = await _open_slot(session, slot_id)
    slot.status = "skipped"
    out = _entry_out(slot, await _log_title(session, slot))
    await session.commit()
    return out
