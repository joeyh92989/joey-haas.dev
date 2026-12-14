"""Metadata-only intake reads never select the photo blobs (#943), and a
photo that vanishes mid-read ends the read quietly (#946)."""

from __future__ import annotations

import uuid
from contextlib import contextmanager

import pytest
from sqlalchemy import event

from intake.nightly import _next_sitting
from intake.reader import read_next
from models import IntakeArea, IntakePhoto, IntakePhotoState, IntakeSitting
from tests.test_intake_kinds import client_for
from tests.test_intake_reader import CountingProvider, _registry

pytestmark = pytest.mark.asyncio


async def _seed(factory, state=IntakePhotoState.UPLOADED, area=IntakeArea.SHELF):
    async with factory() as session:
        sitting = IntakeSitting(area=area)
        session.add(sitting)
        await session.flush()
        photo = IntakePhoto(
            sitting_id=sitting.id,
            state=state,
            reading_jpeg=b"\xff\xd8reading",
            thumb_webp=b"thumb",
            width=10,
            height=10,
        )
        session.add(photo)
        await session.flush()
        await session.commit()
        return sitting.id, photo.id


@contextmanager
def selects(engine):
    """The SELECT statements run while the block is open."""
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        if statement.lstrip().upper().startswith("SELECT"):
            seen.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", record)


def blob_columns(statements, column):
    return [s for s in statements if f"intake_photos.{column}" in s]


async def test_reading_a_sitting_selects_no_photo_blobs(engine, sessionmaker_for_test):
    sitting_id, photo_id = await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        with selects(engine) as seen:
            response = await client.get(f"/api/intake/sittings/{sitting_id}")
    assert response.status_code == 200
    assert [p["id"] for p in response.json()["photos"]] == [str(photo_id)]
    assert blob_columns(seen, "reading_jpeg") == []
    assert blob_columns(seen, "thumb_webp") == []


async def test_retrying_a_photo_selects_no_photo_blobs(engine, sessionmaker_for_test):
    _, photo_id = await _seed(sessionmaker_for_test, IntakePhotoState.FAILED)
    async with client_for(sessionmaker_for_test) as client:
        with selects(engine) as seen:
            response = await client.post(f"/api/intake/photos/{photo_id}/retry")
    assert response.status_code == 200
    assert response.json()["state"] == "uploaded"
    assert blob_columns(seen, "reading_jpeg") == []
    assert blob_columns(seen, "thumb_webp") == []


async def test_serving_a_thumbnail_selects_only_the_thumbnail(
    engine, sessionmaker_for_test
):
    _, photo_id = await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        with selects(engine) as seen:
            response = await client.get(f"/api/intake/photos/{photo_id}/image")
    assert response.content == b"thumb"
    assert blob_columns(seen, "reading_jpeg") == []
    assert blob_columns(seen, "thumb_webp") != []


async def test_deleting_a_photo_selects_no_photo_blobs(engine, sessionmaker_for_test):
    sitting_id, photo_id = await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        with selects(engine) as seen:
            response = await client.delete(
                f"/api/intake/sittings/{sitting_id}/photos/{photo_id}"
            )
    assert response.status_code == 204
    assert blob_columns(seen, "reading_jpeg") == []
    assert blob_columns(seen, "thumb_webp") == []


async def test_the_nightly_queue_selects_no_photo_blobs(engine, sessionmaker_for_test):
    sitting_id, _ = await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        with selects(engine) as seen:
            found = await _next_sitting(session)
    assert found == sitting_id
    assert blob_columns(seen, "reading_jpeg") == []
    assert blob_columns(seen, "thumb_webp") == []


async def test_a_photo_removed_after_the_claim_ends_the_read_idle(
    sessionmaker_for_test,
):
    sitting_id, photo_id = await _seed(sessionmaker_for_test)

    async with sessionmaker_for_test() as session:
        real_get = session.get

        async def get(entity, ident, *args, **kwargs):
            if entity is IntakePhoto and ident == photo_id:
                return None
            return await real_get(entity, ident, *args, **kwargs)

        session.get = get
        provider = CountingProvider({"detections": []})
        outcome = await read_next(
            session, sitting_id, provider, 10, registry=_registry()
        )
    assert outcome.status == "idle"
    assert provider.calls == 0
    assert isinstance(photo_id, uuid.UUID)
