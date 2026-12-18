"""The Closet's wardrobe routers and `install(app, deps)`: each route module's router
carries the prefix, tag and admin gate, and `install` includes them in the original
registration order. The routes and their rules live in `closet/wardrobe/`.
"""

from __future__ import annotations

from fastapi import FastAPI

from closet.wardrobe import (
    cutout_jobs,
    garments,
    laundry,
    listing,
    photos,
    profile,
    tagging,
)
from closet.wardrobe.deps import ClosetDeps

# Route order is the contract: `/openapi.json` path order and the route
# fingerprint follow it, so these stay in the order the routes were declared.
# Each module's router carries the prefix, tag and admin gate itself
# (`deps.new_router`); nesting them under one parent would leave each route's
# path relative and break the job-token gate.
ROUTERS = (
    listing.router,
    laundry.router,
    garments.router,
    photos.router,
    profile.router,
    tagging.router,
    cutout_jobs.router,
)


def install(app: FastAPI, deps: ClosetDeps) -> None:
    """Hand the routers their deps and include them in order. Call once per app,
    after `app.state.session_factory` is set."""
    app.state.closet_wardrobe = deps
    for router in ROUTERS:
        app.include_router(router)
