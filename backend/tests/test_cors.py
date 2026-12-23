"""CORS preflight for every method the API mounts (#638).

main.py builds the real app at import, so the test supplies the required
environment and imports it fresh. A browser sends an OPTIONS preflight for any
method that is not safelisted; Starlette answers 400 for one the middleware
does not list, which local dev (a same-origin Vite proxy) never shows.
"""

import importlib
import sys

import pytest
from httpx2 import ASGITransport, AsyncClient

pytestmark = pytest.mark.asyncio

SITE = "https://joey-haas.dev"
ENV = {
    "GOOGLE_CLIENT_ID": "id",
    "GOOGLE_CLIENT_SECRET": "secret",
    "SESSION_SECRET": "session-secret",
    "ADMIN_EMAIL": "admin@example.com",
    "FRONTEND_URL": SITE,
    "DATABASE_URL": "postgresql://user:pass@localhost/none",
    "DATABASE_URL_DIRECT": "postgresql://user:pass@localhost/none",
}


@pytest.fixture
def main_app(monkeypatch):
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    # main.py refuses to boot against a database at the wrong migration; this
    # test has no database, so the check is stubbed out for the import.
    monkeypatch.setattr("schema_check.verify_schema_is_current", lambda config: None)
    monkeypatch.delitem(sys.modules, "main", raising=False)
    module = importlib.import_module("main")
    yield module.app
    sys.modules.pop("main", None)


def mounted_methods(app) -> set[str]:
    """Every HTTP method any route answers. include_router keeps a router's
    routes behind an _IncludedRouter, so the walk follows original_router."""
    methods: set[str] = set()

    def walk(routes) -> None:
        for route in routes:
            nested = getattr(route, "original_router", None)
            if nested is not None:
                walk(nested.routes)
            methods.update(getattr(route, "methods", None) or ())

    walk(app.routes)
    return methods - {"OPTIONS", "HEAD"}


async def preflight(app, method: str, path: str = "/api/comics/volumes/x"):
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        return await client.options(
            path,
            headers={
                "Origin": SITE,
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "content-type",
            },
        )


async def test_put_preflight_from_the_site_is_allowed(main_app):
    response = await preflight(main_app, "PUT")
    assert response.status_code == 200
    allowed = response.headers["access-control-allow-methods"]
    assert "PUT" in allowed.split(", ")


async def test_every_mounted_method_passes_preflight(main_app):
    methods = mounted_methods(main_app)
    assert "PUT" in methods  # the volume edit routes
    for method in sorted(methods):
        response = await preflight(main_app, method)
        assert response.status_code == 200, method
        assert method in response.headers["access-control-allow-methods"], method


async def test_session_middleware_is_inner_to_public_cache(main_app):
    """user_middleware lists outermost first; public_cache must wrap Session so
    it can strip the cookie Session adds (#1175)."""
    from starlette.middleware.sessions import SessionMiddleware

    from core.middleware.public_cache import PublicCacheMiddleware

    order = [m.cls for m in main_app.user_middleware]
    assert order.index(PublicCacheMiddleware) < order.index(SessionMiddleware)


async def test_a_visibility_change_clears_the_public_stats_cache(main_app):
    """The real wiring (#1280): the items and lists routers both empty the
    summary cache the public stats read from."""
    clear = main_app.state.analytics.cache.clear
    assert main_app.state.lists.on_visibility_change == clear
    assert main_app.state.items.on_visibility_change == clear
