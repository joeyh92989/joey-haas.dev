"""The Today routers and `install(app, deps)`: each route module's router carries the
prefix, tag and admin gate, and `install` includes them in the original registration
order.
"""

from __future__ import annotations

from fastapi import FastAPI

from closet.today import feedback, jobs, match, overrides, plans, today, wore
from closet.today.deps import TodayDeps

# Route order is the contract: `/openapi.json` path order and the route
# fingerprint follow it, so these stay in the order the routes were declared.
# Each module's router carries the prefix, tag and admin gate itself
# (`deps.new_router`); nesting them under one parent would leave each route's
# path relative and break the job-token gate.
ROUTERS = (
    today.router,
    plans.router,
    feedback.router,
    overrides.router,
    match.router,
    wore.router,
    jobs.router,
)


def install(app: FastAPI, deps: TodayDeps) -> None:
    """Hand the routers their deps and include them in order. Call once per app,
    after `app.state.session_factory` is set."""
    app.state.closet_today = deps
    for router in ROUTERS:
        app.include_router(router)
