"""The admin moderation routes over public_submissions (submissions_admin.py)."""

import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from models import PublicSubmission, SubmissionKind, SubmissionStatus
from submissions_admin import create_submissions_admin_router

pytestmark = pytest.mark.asyncio

BASE = datetime(2026, 12, 11, 12, tzinfo=UTC)
FIELDS = {
    "id",
    "kind",
    "title",
    "by_name",
    "message",
    "status",
    "created_at",
    "decided_at",
}


@asynccontextmanager
async def client_for(factory, *, signed_in=True):
    app = FastAPI()
    app.include_router(create_submissions_admin_router(factory))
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


async def make(
    factory, title, *, minutes=0, status=SubmissionStatus.PENDING, decided=False
) -> int:
    async with factory() as session:
        row = PublicSubmission(
            kind=SubmissionKind.GAME,
            title=title,
            by_name="Ana",
            message="Please",
            status=status,
            ip_hash="h" * 32,
            request_id=uuid.uuid4(),
            created_at=BASE + timedelta(minutes=minutes),
            decided_at=BASE if decided else None,
        )
        session.add(row)
        await session.commit()
        return row.id


async def stored(factory, row_id) -> PublicSubmission:
    async with factory() as session:
        return (
            await session.execute(
                select(PublicSubmission).where(PublicSubmission.id == row_id)
            )
        ).scalar_one()


async def test_signed_out_is_refused_on_every_route(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/submissions")).status_code == 401
        assert (await client.get("/api/submissions/count")).status_code == 401
        # 401 before the body is validated: no probing the schema or ids.
        for body in ({"status": "approved"}, {"status": "nope"}):
            r = await client.post("/api/submissions/1/decide", json=body)
            assert r.status_code == 401


async def test_list_is_pending_first_then_newest_first(sessionmaker_for_test):
    old_pending = await make(sessionmaker_for_test, "old pending", minutes=1)
    new_rejected = await make(
        sessionmaker_for_test,
        "new rejected",
        minutes=30,
        status=SubmissionStatus.REJECTED,
        decided=True,
    )
    new_pending = await make(sessionmaker_for_test, "new pending", minutes=10)
    old_approved = await make(
        sessionmaker_for_test,
        "old approved",
        minutes=2,
        status=SubmissionStatus.APPROVED,
        decided=True,
    )
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/submissions")).json()
    assert [r["id"] for r in body["items"]] == [
        new_pending,
        old_pending,
        new_rejected,
        old_approved,
    ]
    first = body["items"][0]
    assert set(first) == FIELDS
    assert first["kind"] == "game"
    assert first["status"] == "pending"
    assert first["by_name"] == "Ana"
    assert first["decided_at"] is None
    assert first["created_at"] == "2026-12-11T12:10:00Z"
    assert body["items"][2]["decided_at"] == "2026-12-11T12:00:00Z"


async def test_list_is_capped_at_200(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add_all(
            PublicSubmission(
                kind=SubmissionKind.GAME,
                title=f"t{i}",
                ip_hash="h" * 32,
                request_id=uuid.uuid4(),
                created_at=BASE + timedelta(seconds=i),
            )
            for i in range(205)
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        items = (await client.get("/api/submissions")).json()["items"]
    assert len(items) == 200
    assert items[0]["title"] == "t204"


async def test_empty_list(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        r = await client.get("/api/submissions")
    assert r.status_code == 200
    assert r.json() == {"items": []}


async def test_decide_sets_decided_at_and_undo_clears_it(sessionmaker_for_test):
    row_id = await make(sessionmaker_for_test, "Hades")
    url = f"/api/submissions/{row_id}/decide"
    async with client_for(sessionmaker_for_test) as client:
        approved = await client.post(url, json={"status": "approved"})
        assert approved.status_code == 200
        body = approved.json()
        assert set(body) == FIELDS
        assert body["id"] == row_id
        assert body["status"] == "approved"
        assert body["decided_at"] is not None
        assert body["decided_at"].endswith("Z")
        row = await stored(sessionmaker_for_test, row_id)
        assert row.status == SubmissionStatus.APPROVED
        assert row.decided_at is not None

        undone = await client.post(url, json={"status": "pending"})
        assert undone.status_code == 200
        assert undone.json()["status"] == "pending"
        assert undone.json()["decided_at"] is None
        row = await stored(sessionmaker_for_test, row_id)
        assert row.status == SubmissionStatus.PENDING
        assert row.decided_at is None

        rejected = await client.post(url, json={"status": "rejected"})
        assert rejected.json()["status"] == "rejected"
        assert rejected.json()["decided_at"] is not None


async def test_decide_unknown_id_is_404(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        r = await client.post(
            "/api/submissions/999999/decide", json={"status": "approved"}
        )
    assert r.status_code == 404


@pytest.mark.parametrize(
    "body", [{"status": "spam"}, {"status": ""}, {}, {"status": None}, []]
)
async def test_decide_bad_status_is_422_and_changes_nothing(
    sessionmaker_for_test, body
):
    row_id = await make(sessionmaker_for_test, "Hades")
    async with client_for(sessionmaker_for_test) as client:
        r = await client.post(f"/api/submissions/{row_id}/decide", json=body)
    assert r.status_code == 422
    row = await stored(sessionmaker_for_test, row_id)
    assert row.status == SubmissionStatus.PENDING
    assert row.decided_at is None


async def test_count_is_pending_only(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.get("/api/submissions/count")).json() == {"pending": 0}
        first = await make(sessionmaker_for_test, "a")
        await make(sessionmaker_for_test, "b")
        await make(
            sessionmaker_for_test, "c", status=SubmissionStatus.APPROVED, decided=True
        )
        assert (await client.get("/api/submissions/count")).json() == {"pending": 2}
        await client.post(
            f"/api/submissions/{first}/decide", json={"status": "rejected"}
        )
        assert (await client.get("/api/submissions/count")).json() == {"pending": 1}


@pytest.mark.parametrize("raw", ["99999999999999", "0", "-1", "abc"])
async def test_decide_out_of_range_or_malformed_id_is_422(sessionmaker_for_test, raw):
    async with client_for(sessionmaker_for_test) as client:
        r = await client.post(
            f"/api/submissions/{raw}/decide", json={"status": "approved"}
        )
    assert r.status_code == 422


async def test_same_created_at_orders_by_id_desc(sessionmaker_for_test):
    first = await make(sessionmaker_for_test, "one", minutes=5)
    second = await make(sessionmaker_for_test, "two", minutes=5)
    async with client_for(sessionmaker_for_test) as client:
        items = (await client.get("/api/submissions")).json()["items"]
    assert [r["id"] for r in items] == [second, first]


async def test_deciding_the_same_status_again_keeps_decided_at(sessionmaker_for_test):
    row_id = await make(
        sessionmaker_for_test, "Hades", status=SubmissionStatus.APPROVED, decided=True
    )
    async with client_for(sessionmaker_for_test) as client:
        again = await client.post(
            f"/api/submissions/{row_id}/decide", json={"status": "approved"}
        )
    assert again.status_code == 200
    assert again.json()["status"] == "approved"
    row = await stored(sessionmaker_for_test, row_id)
    assert row.decided_at == BASE
