"""The feed routes: GET /next, /pick-for-me, /watched, /queue, /comics and /status."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from physical_sources import registry, registry_switch1, tracker
from physical_sources.catalogue import status_counts
from physical_sources.stores import STORES
from public.comics import (
    PublicComicsOut,
    load_public_comics,
)
from public.deps import PublicDeps, get_deps, get_session, new_router
from public.outputs import (
    PublicNextOut,
    PublicStatusOut,
    load_public_next,
)
from public.pick_for_me import PublicPickForMeOut, load_pick_for_me
from public.queue import PublicQueueOut, load_public_queue
from public.watched import PublicWatchedOut, load_public_watched
from shelf import playthroughs

# The runs that date the status strip's "Last refreshed": the stores and the
# registries, as on the Dashboard (lib/nightly.js, ANCHOR_KINDS). Resolve and
# Refresh N64 are pressed by hand, and would move it.
REFRESH_SOURCES = (*STORES, registry.SOURCE, tracker.SOURCE, registry_switch1.SOURCE)

router = new_router()


@router.get("/next", response_model=PublicNextOut)
async def public_next(
    session: AsyncSession = Depends(get_session),
    deps: PublicDeps = Depends(get_deps),
) -> PublicNextOut:
    """What's next: tonight's games, the wanted list, and what to look
    for in a store. Read-only; names only public games; no store data.
    Served from next_cache while the data it was built from is unchanged."""
    return await deps.next_cache.get(session, datetime.now(UTC), load_public_next)


@router.get("/pick-for-me", response_model=PublicPickForMeOut)
async def public_pick_for_me(
    session: AsyncSession = Depends(get_session),
    deps: PublicDeps = Depends(get_deps),
) -> PublicPickForMeOut:
    """Pick for me: every size and mood combination's top three, over
    public games only (public/pick_for_me.py). Read-only. Served from
    pick_cache on the same fingerprint as /next."""
    return await deps.pick_cache.get(session, datetime.now(UTC), load_pick_for_me)


@router.get("/watched", response_model=PublicWatchedOut)
async def public_watched(
    session: AsyncSession = Depends(get_session),
) -> PublicWatchedOut:
    """The film diary: finished watches of public films, newest first
    (public/watched.py). Read-only, no auth; no server-side cache.
    The public-read Cache-Control (public_cache.py) applies, so a title
    made private can stay visible for a few minutes."""
    return await load_public_watched(session)


@router.get("/queue", response_model=PublicQueueOut)
async def public_queue(
    session: AsyncSession = Depends(get_session),
) -> PublicQueueOut:
    """This week's Watching queue: title, year, poster, film or show and
    state only (public/queue.py). Read-only, no auth; no server-side cache.
    The public-read Cache-Control (public_cache.py) applies."""
    return await load_public_queue(session)


@router.get("/comics", response_model=PublicComicsOut)
async def public_comics(
    session: AsyncSession = Depends(get_session),
) -> PublicComicsOut:
    """/shelf/comics: public series, their stats and the weeks ahead.
    A series that is only followed is private and never listed (D5)."""
    return await load_public_comics(session, playthroughs.server_today())


@router.get("/status", response_model=PublicStatusOut)
async def public_status(
    response: Response,
    session: AsyncSession = Depends(get_session),
) -> PublicStatusOut:
    """The /spine status strip: when the catalogue last refreshed and how
    big it is. Uncached on the server (four counts over about 10k rows);
    the header spares repeat visits."""
    response.headers["Cache-Control"] = "public, max-age=300"
    counts = await status_counts(session, REFRESH_SOURCES)
    return PublicStatusOut(**counts, stores_watched=len(STORES))
