"""What the public routes take from the app: `PublicDeps` (the two caches),
`get_deps`, `get_session` and `new_router`. Both getters read `app.state`, set by
`public.routes.install`.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from dataclasses import field as dc_field

from fastapi import APIRouter, Request
from sqlalchemy.ext.asyncio import AsyncSession

from core.deps import get_session_factory, state_of
from public.next_cache import PublicNextCache
from public.outputs import (
    PublicNextOut,
)
from public.pick_for_me import PublicPickForMeOut


@dataclass
class PublicDeps:
    """What the public routes need beyond the session: two caches, one per app.
    `next_cache` holds /next's body, rebuilt only when its inputs change
    (public/next_cache.py); `pick_cache` holds /pick-for-me's, on the same
    fingerprint."""

    next_cache: PublicNextCache[PublicNextOut] = dc_field(
        default_factory=PublicNextCache
    )
    pick_cache: PublicNextCache[PublicPickForMeOut] = dc_field(
        default_factory=PublicNextCache
    )


def get_deps(request: Request) -> PublicDeps:
    """The app's `PublicDeps`, set by `install`."""
    return state_of(request, "public", "public.routes.install(app, ...)")


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    """One session per request, closed when the response is done."""
    async with get_session_factory(request)() as session:
        yield session


def new_router() -> APIRouter:
    """One route module's router. Deliberately no `require_admin` dependency:
    every query filters on is_public, so the gate is the data rather than the
    caller. Never add one here, and never drop a dependency a handler declares."""
    return APIRouter(prefix="/api/public", tags=["public"])
