"""The streaming pool job: `POST /api/watching/jobs/pool` (#1068, epic #933).

nightly.yml calls it through `core.auth.JOB_ROUTES`, inside its weekly block.
It reads the stored pool, ends that transaction (`release_transaction`, #645),
builds the new pool from TMDB (`watching_pool.build`), then swaps it in one
transaction (`watching_pool.replace_pool`). No model call.

Without a TMDB token (production has none yet) it answers 200
`{ok: true, skipped: "tmdb not configured"}` and does nothing, so the weekly
run stays green. A failed build answers 502 and keeps the stored pool; a second
call while one runs is a 409. Admin only, at the router.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

import watching_pool
from core.auth import require_admin
from core.deps import get_session, require_lock, state_of
from db import release_transaction
from models import ItemType
from sources.base import SourceAdapter

logger = logging.getLogger(__name__)

SKIPPED = "tmdb not configured"


class PoolRunOut(BaseModel):
    """`POST /watching/jobs/pool`: a summary, or `skipped` and nothing else."""

    ok: bool
    skipped: str | None = None
    rows: int | None = None
    details_fetched: int | None = None


@dataclass
class PoolDeps:
    """The source registry (the film adapter is TMDB) and the lock a run holds."""

    registry: dict[ItemType, SourceAdapter] = field(default_factory=dict)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


router = APIRouter(
    prefix="/api/watching",
    tags=["watching"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> PoolDeps:
    return state_of(request, "watching_pool", "watching_pool_routes.install(app, ...)")


def install(app: FastAPI, deps: PoolDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.watching_pool = deps
    app.include_router(router)


@router.post("/jobs/pool", response_model=PoolRunOut, response_model_exclude_none=True)
async def build_pool(
    session: AsyncSession = Depends(get_session),
    deps: PoolDeps = Depends(get_deps),
) -> PoolRunOut:
    """The weekly job. A second call while one runs is a 409."""
    source = deps.registry.get(ItemType.MOVIE)
    if not isinstance(source, watching_pool.PoolSource) or not source.configured():
        return PoolRunOut(ok=True, skipped=SKIPPED)
    require_lock(deps.lock, detail="A pool build is already running")
    async with deps.lock:
        existing = await watching_pool.load_existing(session)
        await release_transaction(session)
        try:
            result = await watching_pool.build(source, existing, datetime.now(UTC))
        except watching_pool.PoolError as error:
            logger.warning("watching pool: %s", error)
            raise HTTPException(status_code=502, detail=str(error)) from error
        await watching_pool.replace_pool(session, result.rows)
    logger.info(
        "watching pool: %s rows, %s details", len(result.rows), result.details_fetched
    )
    return PoolRunOut(
        ok=True, rows=len(result.rows), details_fetched=result.details_fetched
    )
