"""The job token opens exactly JOB_ROUTES (Spine Next spec, A2).

This file is the point of the token: a bearer token that opened any admin
route would be a second admin password kept in GitHub. Behaviour is tested
twice: on stub routes at the real templates, which answer 200 once the gate
passes, and on an app built from the real routers with no database, where a
route the gate let through answers 500 and one it refused answers 401. A
third test proves every whitelisted pair exists on the real routers, so a
renamed route cannot leave a dead entry behind.
"""

import asyncio
import logging
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
from fastapi import APIRouter, Depends, FastAPI, Request
from httpx2 import ASGITransport, AsyncClient
from starlette.middleware.sessions import SessionMiddleware

from analytics.routes import AnalyticsDeps
from analytics.routes import install as install_analytics
from closet.review_routes import ReviewDeps, install
from closet.routes import install as install_closet
from closet.wardrobe.deps import ClosetDeps
from comics.routes import ComicsDeps
from comics.routes import install as install_comics
from core.auth import JOB_ROUTES, _job_token_route, require_admin
from intake.routes import IntakeDeps
from intake.routes import install as install_intake
from physical_routes import PhysicalDeps
from physical_routes import install as install_physical
from recommendations_routes import RecommendationsDeps
from recommendations_routes import install as install_recommendations
from shelf import items_routes
from shelf import picker_routes as picker_routes
from tests.closet_today_support import install_today
from tests.no_database import NO_DATABASE
from tests.test_intake_budget import _config
from watching_pool_routes import PoolDeps
from watching_pool_routes import install as install_pool
from watching_queue_routes import QueueDeps
from watching_queue_routes import install as install_queue
from weather_routes import WeatherDeps
from weather_routes import install as install_weather

pytestmark = pytest.mark.asyncio

TOKEN = "test-job-token"


EXPECTED = {
    ("POST", "/api/physical/refresh-registry"),
    ("POST", "/api/physical/refresh"),
    ("POST", "/api/physical/refresh-switch1"),
    ("POST", "/api/physical/resolve"),
    ("POST", "/api/recommendations/generate"),
    ("GET", "/api/physical/status"),
    ("GET", "/api/physical/stores/{key}/html-skip"),
    ("POST", "/api/physical/stores/{key}/ingest"),
    ("POST", "/api/analytics/rollup"),
    ("POST", "/api/comics/refresh"),
    ("POST", "/api/comics/issues/sync"),
    ("POST", "/api/comics/tags/generate"),
    ("POST", "/api/weather/refresh"),
    ("POST", "/api/closet/jobs/tag"),
    ("POST", "/api/closet/jobs/week"),
    ("POST", "/api/closet/jobs/plan"),
    ("POST", "/api/closet/jobs/opinion"),
    ("GET", "/api/closet/jobs/cutouts/pending"),
    ("GET", "/api/closet/jobs/cutouts/{garment_id}/photo"),
    ("POST", "/api/closet/jobs/cutouts/summary"),
    ("POST", "/api/closet/jobs/cutouts/{garment_id}"),
    ("POST", "/api/intake/jobs/nightly"),
    ("POST", "/api/watching/jobs/pool"),
    ("POST", "/api/watching/jobs/queue"),
}


def _stub_app(token: str | None, signed_in: bool = False) -> FastAPI:
    """Routes at the real templates, gated like the real routers."""
    app = FastAPI()
    app.state.job_token = token
    gated = APIRouter(dependencies=[Depends(require_admin)])

    async def ok() -> dict:
        return {"ok": True}

    for method, path in EXPECTED:
        gated.add_api_route(path, ok, methods=[method])
    gated.add_api_route("/api/items/{item_id}", ok, methods=["PATCH"])
    gated.add_api_route("/api/items", ok, methods=["POST"])
    app.include_router(gated)
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test", https_only=False)
    return app


@asynccontextmanager
async def client(token: str | None = TOKEN, signed_in: bool = False):
    async with AsyncClient(
        transport=ASGITransport(app=_stub_app(token, signed_in)),
        base_url="http://testserver",
    ) as http:
        yield http


def bearer(value: str = TOKEN) -> dict:
    return {"Authorization": f"Bearer {value}"}


def _real_app() -> FastAPI:
    """The admin routers as main.py includes them, with no database."""
    app = FastAPI()
    app.state.job_token = TOKEN
    lock = asyncio.Lock()
    app.state.catalogue_lock = lock
    app.state.session_factory = NO_DATABASE
    items_routes.install(app, items_routes.ItemsDeps(registry={}))
    app.include_router(picker_routes.router)
    install_physical(app, PhysicalDeps({}, lambda: None, None))
    install_recommendations(app, RecommendationsDeps(registry={}))
    install_comics(app, ComicsDeps(registry={}, lock=lock))
    install_weather(app, WeatherDeps(lock=lock))
    install_closet(app, ClosetDeps(lock=lock))
    install_today(app, NO_DATABASE, lock=lock)
    app.state.session_factory = NO_DATABASE
    install(app, ReviewDeps(lock=lock))
    install_analytics(app, AnalyticsDeps(secret="test"))
    install_intake(app, IntakeDeps(registry={}, config=_config()))
    install_pool(app, PoolDeps(lock=lock))
    install_queue(app, QueueDeps(lock=lock))
    app.add_middleware(SessionMiddleware, secret_key="test", https_only=False)
    return app


@asynccontextmanager
async def real_client():
    # A route the gate lets through fails on the missing database; the
    # transport answers that as a 500 instead of raising it into the test.
    async with AsyncClient(
        transport=ASGITransport(app=_real_app(), raise_app_exceptions=False),
        base_url="http://testserver",
    ) as http:
        yield http


async def test_the_whitelist_is_exactly_the_nightly_routes():
    assert frozenset(EXPECTED) == JOB_ROUTES


async def test_every_whitelisted_route_exists_on_the_real_routers():
    app = FastAPI()
    lock = asyncio.Lock()
    app.state.catalogue_lock = lock
    app.state.session_factory = NO_DATABASE
    items_routes.install(app, items_routes.ItemsDeps(registry={}))
    app.include_router(picker_routes.router)
    install_physical(app, PhysicalDeps({}, lambda: None, None))
    install_recommendations(app, RecommendationsDeps(registry={}))
    install_comics(app, ComicsDeps(registry={}, lock=lock))
    install_weather(app, WeatherDeps(lock=lock))
    install_closet(app, ClosetDeps(lock=lock))
    install_today(app, NO_DATABASE, lock=lock)
    app.state.session_factory = NO_DATABASE
    install(app, ReviewDeps(lock=lock))
    install_analytics(app, AnalyticsDeps(secret="test"))
    install_intake(app, IntakeDeps(registry={}, config=_config()))
    install_pool(app, PoolDeps(lock=lock))
    install_queue(app, QueueDeps(lock=lock))
    # FastAPI 0.141 includes routers lazily, so app.routes holds one opaque
    # entry per router; the OpenAPI schema lists the flattened templates.
    real = {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
    }
    assert real >= JOB_ROUTES


@pytest.mark.parametrize(("method", "path"), sorted(EXPECTED))
async def test_the_token_opens_each_whitelisted_route(method, path):
    async with client() as http:
        response = await http.request(method, path, headers=bearer(), json={})
    assert response.status_code == 200


@pytest.mark.parametrize(("method", "path"), sorted(EXPECTED))
async def test_the_token_passes_the_gate_on_each_real_route(method, path):
    async with real_client() as http:
        response = await http.request(method, path, headers=bearer(), json={})
    # Past the gate, the route reaches for the database it was not given.
    assert response.status_code == 500


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/items"),
        # Retired from the nightly when the public picks went live.
        ("POST", "/api/picker/next"),
        ("POST", "/api/physical/refresh-platform"),
        ("GET", "/api/recommendations?kind=radar"),
        ("GET", "/api/analytics"),
        # The Week page's edits (#563) are the owner's, never the job token's.
        ("POST", "/api/closet/plans/2026-12-01/swap"),
        ("POST", "/api/closet/week/plan"),
        # What-if (#564) is a read for the owner, not a job route.
        ("GET", "/api/closet/whatif"),
        ("POST", "/api/recommendations/0b7c6f3e-1111-4c1c-9a50-000000000001/want"),
        ("GET", "/api/intake/status"),
        ("POST", "/api/intake/sittings/0b7c6f3e-1111-4c1c-9a50-000000000001/read-next"),
    ],
)
async def test_the_token_opens_no_other_real_route(method, path):
    async with real_client() as http:
        response = await http.request(method, path, headers=bearer(), json={})
    assert response.status_code == 401


async def test_a_trailing_slash_is_redirected_before_the_gate():
    async with real_client() as http:
        response = await http.post(
            "/api/comics/refresh/", headers=bearer(), json={}, follow_redirects=False
        )
    # FastAPI's redirect_slashes answers 307 before routing, so the gate (and
    # the exact-template match behind it) never sees the slashed path.
    assert response.status_code == 307


def _routed(template: str, token: str = TOKEN) -> Request:
    """A request as the gate sees it: routed to `template`, bearing `token`."""
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": template,
            "headers": [(b"authorization", f"Bearer {token}".encode())],
            "app": SimpleNamespace(state=SimpleNamespace(job_token=TOKEN)),
            "route": SimpleNamespace(path=template),
        }
    )


async def test_a_valid_token_never_authorises_a_slashed_template():
    # Were a route ever registered at the slashed template, the match is
    # still exact: only the whitelisted spelling passes.
    assert _job_token_route(_routed("/api/comics/refresh")) == "/api/comics/refresh"
    assert _job_token_route(_routed("/api/comics/refresh/")) is None


async def test_an_accepted_token_is_logged_without_the_token(caplog):
    caplog.set_level(logging.INFO, logger="core.auth")
    async with client() as http:
        response = await http.post("/api/comics/refresh", headers=bearer(), json={})
    assert response.status_code == 200
    assert "job token accepted: POST /api/comics/refresh" in caplog.text
    assert TOKEN not in caplog.text


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("PATCH", "/api/items/0b7c6f3e-1111-4c1c-9a50-000000000001"),
        ("POST", "/api/items"),
    ],
)
async def test_the_token_opens_nothing_else(method, path):
    async with client() as http:
        response = await http.request(method, path, headers=bearer(), json={})
    assert response.status_code == 401


async def test_a_wrong_token_is_refused():
    async with client() as http:
        response = await http.post(
            "/api/comics/refresh", headers=bearer("nope"), json={}
        )
    assert response.status_code == 401


async def test_another_scheme_is_refused():
    async with client() as http:
        response = await http.post(
            "/api/comics/refresh", headers={"Authorization": f"Basic {TOKEN}"}, json={}
        )
    assert response.status_code == 401


async def test_no_configured_token_refuses_every_bearer():
    async with client(token=None) as http:
        response = await http.post("/api/comics/refresh", headers=bearer(), json={})
    assert response.status_code == 401


async def test_a_session_is_unchanged_with_or_without_a_header():
    async with client(signed_in=True) as http:
        plain = await http.patch(
            "/api/items/0b7c6f3e-1111-4c1c-9a50-000000000001", json={}
        )
        odd = await http.post("/api/items", headers=bearer("nope"), json={})
    assert plain.status_code == 200
    assert odd.status_code == 200


async def test_a_session_wins_on_a_job_route_with_a_wrong_token():
    async with client(signed_in=True) as http:
        response = await http.post(
            "/api/comics/refresh", headers=bearer("nope"), json={}
        )
    assert response.status_code == 200
