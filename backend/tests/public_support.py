"""Shared public-router test setup: install the router on a test app."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI

from public import collection, comic_pages, feeds, item_detail, list_routes, shaping
from public import routes as public_routes
from public.deps import PublicDeps

# Every public module that can hold a name a handler reads.
READERS = (collection, feeds, comic_pages, item_detail, list_routes, shaping)


def install_public(
    app: FastAPI, factory: Any, deps: PublicDeps | None = None
) -> PublicDeps:
    """Set the app's session factory, then install the public router with `deps`
    (fresh caches by default). Returns the deps, so a test can reach the caches."""
    app.state.session_factory = factory
    deps = deps if deps is not None else PublicDeps()
    public_routes.install(app, deps)
    return deps


def patch_public(monkeypatch: pytest.MonkeyPatch, name: str, value: Any) -> None:
    """Patch `name` on every public module that holds it. A name is read from the
    module that imported it, so patching one module would miss the others."""
    patched = [module for module in READERS if hasattr(module, name)]
    assert patched, f"no public module holds {name}"
    for module in patched:
        monkeypatch.setattr(module, name, value)
