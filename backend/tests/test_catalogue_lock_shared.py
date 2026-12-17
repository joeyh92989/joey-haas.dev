"""One `app.state.catalogue_lock` serialises the physical and recommendations
routers: a store refresh and Radar's generate never run at once."""

import asyncio

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from starlette.middleware.sessions import SessionMiddleware

from models import ItemType, StoreListing
from physical_routes import PhysicalDeps
from physical_routes import install as install_physical
from recommendations_routes import RecommendationsDeps, install

pytestmark = pytest.mark.asyncio

BUSY = "A refresh is already running"
GENERATE = {"kind": "radar", "platforms": [130]}


class BlockingIgdb:
    """IGDB for lane 3 that holds Radar's generate until `gate` is set."""

    def __init__(self):
        self.gate = asyncio.Event()
        self.entered = asyncio.Event()

    def configured(self):
        return True

    async def upcoming(self, platforms, now):
        self.entered.set()
        await self.gate.wait()
        return []


class BlockingSearchIgdb:
    """IGDB for Resolve that holds the batch inside `search` until `gate` is set."""

    def __init__(self):
        self.gate = asyncio.Event()
        self.entered = asyncio.Event()

    def configured(self):
        return True

    async def search(self, query, year=None, platform=None):
        self.entered.set()
        await self.gate.wait()
        return []


async def _seed_unresolved_listing(factory):
    async with factory() as session:
        session.add(
            StoreListing(
                store="super_rare",
                store_product_id="held",
                variant_id="held",
                handle="held",
                url="https://example.test/held",
                region="EUR",
                title="Held",
                title_normalized="held",
                platform_id=130,
                is_game=True,
                currency="GBP",
                availability="in_stock",
            )
        )
        await session.commit()


def _app(factory, igdb):
    app = FastAPI()
    app.state.session_factory = factory
    app.state.catalogue_lock = asyncio.Lock()
    install_physical(
        app,
        PhysicalDeps(
            registry={ItemType.GAME: igdb},
            http_client_factory=lambda: httpx2.AsyncClient(
                transport=httpx2.MockTransport(lambda request: httpx2.Response(404))
            ),
            sheets_key=None,
        ),
    )
    install(app, RecommendationsDeps(registry={ItemType.GAME: igdb}))

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    return app


def _client(app):
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


async def test_a_held_lock_refuses_both_routers(sessionmaker_for_test):
    app = _app(sessionmaker_for_test, BlockingIgdb())
    async with _client(app) as client, app.state.catalogue_lock:
        generate = await client.post("/api/recommendations/generate", json=GENERATE)
        resolve = await client.post("/api/physical/resolve")
    for response in (generate, resolve):
        assert response.status_code == 409
        assert response.json()["detail"] == BUSY


async def test_a_running_generate_refuses_a_physical_refresh(sessionmaker_for_test):
    igdb = BlockingIgdb()
    app = _app(sessionmaker_for_test, igdb)
    async with _client(app) as client:
        first = asyncio.create_task(
            client.post("/api/recommendations/generate", json=GENERATE)
        )
        await asyncio.wait_for(igdb.entered.wait(), timeout=10)
        assert app.state.catalogue_lock.locked()
        resolve = await client.post("/api/physical/resolve")
        again = await client.post("/api/recommendations/generate", json=GENERATE)
        igdb.gate.set()
        assert (await first).status_code == 200
    for response in (resolve, again):
        assert response.status_code == 409
        assert response.json()["detail"] == BUSY
    assert not app.state.catalogue_lock.locked()


async def test_a_running_resolve_refuses_generate(sessionmaker_for_test):
    await _seed_unresolved_listing(sessionmaker_for_test)
    igdb = BlockingSearchIgdb()
    app = _app(sessionmaker_for_test, igdb)
    async with _client(app) as client:
        first = asyncio.create_task(client.post("/api/physical/resolve"))
        await asyncio.wait_for(igdb.entered.wait(), timeout=10)
        assert app.state.catalogue_lock.locked()
        generate = await client.post("/api/recommendations/generate", json=GENERATE)
        igdb.gate.set()
        assert (await first).status_code == 200
    assert generate.status_code == 409
    assert generate.json()["detail"] == BUSY
    assert not app.state.catalogue_lock.locked()
