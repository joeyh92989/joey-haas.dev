"""The Today router and its install: one parent router (prefix, tag, admin gate) that
includes each route module's sub-router in the original registration order, and
`install(app, deps)`.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, FastAPI

from closet.today import feedback, jobs, match, overrides, plans, today, wore
from closet.today.deps import TodayDeps
from core.auth import require_admin

router = APIRouter(
    prefix="/api/closet",
    tags=["closet"],
    dependencies=[Depends(require_admin)],
)
# Route order is the contract: `/openapi.json` path order and the route
# fingerprint follow it, so these stay in the order the routes were declared.
router.include_router(today.router)
router.include_router(plans.router)
router.include_router(feedback.router)
router.include_router(overrides.router)
router.include_router(match.router)
router.include_router(wore.router)
router.include_router(jobs.router)


def install(app: FastAPI, deps: TodayDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.closet_today = deps
    app.include_router(router)
