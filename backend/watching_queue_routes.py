"""The queue job: `POST /api/watching/jobs/queue` (#1069, epic #933).

nightly.yml calls it through `core.auth.JOB_ROUTES`, inside its weekly block,
right after the pool job. It reads the log and the stored pool (Postgres only:
no TMDB call, no model call). First it fills every log title's snapshot from
the pool and its disc (`watch_log.fill_snapshots`, #1283) and commits that on
its own, so title locks are never held into the queue swap (the page's actions
lock a slot row before a title). The fill is additive: it stays when the build
is skipped (an empty pool still fills from discs) or fails. Then it plans the
week's three slots (`watching_queue.build`) and swaps them in one transaction
(`watching_queue.replace_queue`).

An empty pool answers 200 `{ok: true, skipped: "pool empty"}` and leaves the
queue alone, so a week the pool job did nothing (no TMDB token) stays green. A
build that raises answers 502 and keeps last week's queue; a second call while
one runs is a 409. Admin only, at the router.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

import watch_log
import watching_queue
from core.auth import require_admin
from core.deps import get_session, require_lock, state_of
from shelf.playthroughs import server_today

logger = logging.getLogger(__name__)

SKIPPED = "pool empty"


class QueueRunOut(BaseModel):
    """`POST /watching/jobs/queue`: a summary, or `skipped` and nothing else."""

    ok: bool
    skipped: str | None = None
    entries: int | None = None
    slots_used: int | None = None
    carried: int | None = None
    new: int | None = None


@dataclass
class QueueDeps:
    """The lock a run holds."""

    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


router = APIRouter(
    prefix="/api/watching",
    tags=["watching"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> QueueDeps:
    return state_of(
        request, "watching_queue", "watching_queue_routes.install(app, ...)"
    )


def install(app: FastAPI, deps: QueueDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.watching_queue = deps
    app.include_router(router)


@router.post(
    "/jobs/queue", response_model=QueueRunOut, response_model_exclude_none=True
)
async def build_queue(
    session: AsyncSession = Depends(get_session),
    deps: QueueDeps = Depends(get_deps),
) -> QueueRunOut:
    """The weekly job. A second call while one runs is a 409."""
    require_lock(deps.lock, detail="A queue build or swap is already running")
    async with deps.lock:
        try:
            await watch_log.fill_snapshots(session)
            await session.commit()
            result = await watching_queue.build(session, server_today())
            if result.plan is None:
                return QueueRunOut(ok=True, skipped=result.skipped or SKIPPED)
            await watching_queue.replace_queue(
                session, result.plan.entries, datetime.now(UTC)
            )
        except Exception as error:
            await session.rollback()
            logger.exception("watching queue: build failed")
            raise HTTPException(
                status_code=502, detail="The queue build failed; the old queue stays"
            ) from error
    plan = result.plan
    logger.info(
        "watching queue: %s entries, %s carried", len(plan.entries), plan.carried
    )
    return QueueRunOut(
        ok=True,
        entries=len(plan.entries),
        slots_used=sum(e.slots_used for e in plan.entries),
        carried=plan.carried,
        new=plan.new,
    )
