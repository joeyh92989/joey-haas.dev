"""What the Closet routes take from the app: `ClosetDeps` (the model factory and the
tag job's lock), `get_deps` and `get_session`. Both read `app.state`, set by
`closet.routes.install`.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth import require_admin
from core.deps import get_session_factory, state_of
from llm import LLMProvider


def new_router() -> APIRouter:
    """One route module's router: the prefix, tag and admin gate live on each router,
    not on a parent. A parent that includes sub-routers leaves each route's `.path`
    relative (`/jobs/tag`), and the job-token gate matches the full template."""
    return APIRouter(
        prefix="/api/closet", tags=["closet"], dependencies=[Depends(require_admin)]
    )


@dataclass
class ClosetDeps:
    """What the Closet routes need beyond the session: `provider_factory` builds
    the model per tag run, so a missing key fails the tagging, never the boot;
    `lock` is the tag job's own, shared with nothing."""

    provider_factory: Callable[[], LLMProvider] | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


def get_deps(request: Request) -> ClosetDeps:
    """The app's `ClosetDeps`, set by `install`."""
    return state_of(request, "closet_wardrobe", "closet.routes.install(app, ...)")


async def get_session(
    request: Request, deps: ClosetDeps = Depends(get_deps)
) -> AsyncIterator[AsyncSession]:
    """One session per request, closed when the response is done."""
    async with get_session_factory(request)() as session:
        yield session
