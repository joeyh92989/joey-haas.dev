"""Shared public-router test setup: install the router on a test app."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI

from public import routes as public_routes
from public.routes import PublicDeps


def install_public(
    app: FastAPI, factory: Any, deps: PublicDeps | None = None
) -> PublicDeps:
    """Set the app's session factory, then install the public router with `deps`
    (fresh caches by default). Returns the deps, so a test can reach the caches."""
    app.state.session_factory = factory
    deps = deps if deps is not None else PublicDeps()
    public_routes.install(app, deps)
    return deps
