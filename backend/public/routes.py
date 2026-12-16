"""The public, read-only view of the collection.

The only unauthenticated data router. /spine and /spine/:id are the
only pages that call it; Home and Projects read a build-time snapshot of it
instead (frontend/scripts/fetch-snapshot.mjs), so every other public page
renders while the free-tier backend is asleep.

Everything here is deliberately an allowlist. The response model names the
fields that may be published rather than serializing the ORM object, because
the failure mode of the latter is silent: adding a private column later would
publish it with no code change, no review signal, and no failing test.

This module only mounts the route modules (see README.md in this folder).
"""

from __future__ import annotations

from fastapi import FastAPI

from public import collection, comic_pages, feeds, item_detail, list_routes
from public.deps import PublicDeps

# Route order is the contract: OpenAPI path order and the fingerprint follow
# it. item_detail stays after comic_pages because `/items/{item_id}` was
# declared after the issues routes.
ROUTERS = (
    collection.router,
    feeds.router,
    comic_pages.router,
    item_detail.router,
    list_routes.router,
)


def install(app: FastAPI, deps: PublicDeps) -> None:
    """Set the app's `PublicDeps` and mount the public routers, in order."""
    app.state.public = deps
    for router in ROUTERS:
        app.include_router(router)
