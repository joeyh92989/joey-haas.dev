"""GET /api/closet/counts: the two badge numbers without the heavy payloads."""

from contextlib import asynccontextmanager
from datetime import date

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event
from starlette.middleware.sessions import SessionMiddleware

from closet.review_routes import ReviewDeps, install, untagged_count
from closet.routes import install as install_closet
from closet.wardrobe.deps import ClosetDeps
from models import Garment, GarmentCategory, GarmentStatus

pytestmark = pytest.mark.asyncio

DAY = date(2026, 11, 10)  # the autumn turn is in force
SUMMER = [5, 6, 7, 8, 9]

# name, status, seasons: untagged rows and out-of-season tagged rows
CLOSET = [
    ("linen shirt", GarmentStatus.ACTIVE, SUMMER),
    ("shorts", GarmentStatus.ACTIVE, SUMMER),
    ("oxford", GarmentStatus.ACTIVE, []),
    ("blank one", GarmentStatus.UNTAGGED, []),
    ("blank two", GarmentStatus.UNTAGGED, []),
]


@asynccontextmanager
async def client_for(factory, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    install_closet(app, ClosetDeps(provider_factory=None))
    install(app, ReviewDeps(provider_factory=None, today=lambda: DAY))
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def seed(factory, closet=CLOSET):
    async with factory() as session:
        for name, status, seasons in closet:
            session.add(
                Garment(
                    name=name,
                    category=GarmentCategory.TOP,
                    formality=3,
                    seasons=seasons,
                    status=status,
                    acquired_on=date(2025, 1, 1),
                    tag_attempts=0,
                )
            )
        await session.commit()


async def test_counts_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/closet/counts")).status_code == 401


async def test_counts_match_the_review_and_garments_reads(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        counts = (await client.get("/api/closet/counts")).json()
        review = (await client.get("/api/closet/review")).json()
        garments = (await client.get("/api/closet/garments")).json()
    assert counts["flagged"] > 0
    assert counts["untagged"] == 2
    assert counts["flagged"] == review["tiles"]["flagged"]
    assert counts["untagged"] == garments["counts"]["untagged"]


async def test_an_empty_closet_counts_zero(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/closet/counts")
    assert response.json() == {"flagged": 0, "untagged": 0}


async def test_the_untagged_count_is_one_aggregate_with_no_row_loads(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    engine = sessionmaker_for_test.kw["bind"].sync_engine
    statements: list[str] = []

    def capture(conn, cursor, statement, *args):
        statements.append(statement.lower())

    event.listen(engine, "before_cursor_execute", capture)
    try:
        async with sessionmaker_for_test() as session:
            assert await untagged_count(session) == 2
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert len(statements) == 1
    assert "count(" in statements[0]
    assert "from garments" in statements[0]
    assert "garments.name" not in statements[0]
