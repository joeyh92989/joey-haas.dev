"""What the Today routes take from the app: `TodayDeps` (model factories, the job lock,
the owner's day, the per-day Wore this locks), `get_deps` and `get_session`. Both
read `app.state`, set by `closet.today.routes.install`.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from datetime import date

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from closet.routes import owner_today
from core.auth import require_admin
from core.deps import get_session_factory, state_of
from llm import LLMProvider


def new_router() -> APIRouter:
    """One route module's router: the prefix, tag and admin gate live on each router,
    not on a parent. A parent that includes sub-routers leaves each route's `.path`
    relative (`/jobs/plan`), and the job-token gate matches the full template."""
    return APIRouter(
        prefix="/api/closet", tags=["closet"], dependencies=[Depends(require_admin)]
    )


@dataclass
class TodayDeps:
    """What the Today router needs beyond the session: the model factories
    (None means no model), the job lock, the owner's day, and the per-day Wore
    this locks. One per app, so two apps in one process never share a lock."""

    provider_factory: Callable[[], LLMProvider] | None = None
    judgement_factory: Callable[[], LLMProvider] | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    today: Callable[[], date] = owner_today
    wore_locks: dict[date, asyncio.Lock] = field(default_factory=dict)
    wore_users: dict[date, int] = field(default_factory=dict)

    @contextlib.asynccontextmanager
    async def wore_lock(self, day: date) -> AsyncIterator[None]:
        """Hold the day's Wore this lock. A day's lock is dropped only when no
        request holds it or waits for it: `Lock.locked()` is already False
        while a released lock's next waiter has yet to run, so evicting on it
        would hand a newcomer a second lock (#1027)."""
        lock = self.wore_locks.setdefault(day, asyncio.Lock())
        self.wore_users[day] = self.wore_users.get(day, 0) + 1
        try:
            async with lock:
                yield
        finally:
            self.wore_users[day] -= 1
            if not self.wore_users[day]:
                del self.wore_users[day]
                del self.wore_locks[day]


def get_deps(request: Request) -> TodayDeps:
    """The app's `TodayDeps`, set by `install`."""
    return state_of(request, "closet_today", "closet.today.routes.install(app, ...)")


async def get_session(
    request: Request, deps: TodayDeps = Depends(get_deps)
) -> AsyncIterator[AsyncSession]:
    """One session per request, closed when the response is done."""
    async with get_session_factory(request)() as session:
        yield session
