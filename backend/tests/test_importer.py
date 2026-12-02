"""Photo import: extraction, resolution, and partial failure.

The provider and the adapters are both stubbed. The contract this module
depends on is LLMProvider and SourceAdapter, so stubs implementing them are
more honest doubles than a patched HTTP client, and no test spends a real
model call.
"""

from contextlib import asynccontextmanager

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from starlette.middleware.sessions import SessionMiddleware

from importer import create_import_router
from llm import LLMError
from models import ItemType
from sources.base import SourceError, SourceNotConfigured, SourceResult

pytestmark = pytest.mark.asyncio

JPEG = ("shelf.jpg", b"\xff\xd8shelf", "image/jpeg")


class StubProvider:
    """Returns a canned extraction, or raises."""

    def __init__(self, payload=None, raises=None):
        self._payload = payload if payload is not None else {"detections": []}
        self._raises = raises

    async def complete_json(self, prompt, schema, images=None):
        if self._raises:
            raise self._raises
        return self._payload


class StubSource:
    def __init__(self, name, item_type, results=None, raises=None):
        self.source_name = name
        self.item_type = item_type
        self._results = results if results is not None else []
        self._raises = raises
        self.searches: list[tuple] = []

    def configured(self):
        return True

    async def search(self, query, year=None, platform=None):
        self.searches.append((query, year, platform))
        if self._raises:
            raise self._raises
        return self._results

    async def fetch(self, external_id):
        raise NotImplementedError


@asynccontextmanager
async def client_for(registry, provider, signed_in: bool = True):
    app = FastAPI()
    app.include_router(create_import_router(registry, lambda: provider))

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


def _detection(title, media_type, year=None, platform=None):
    row = {"title": title, "media_type": media_type}
    if year is not None:
        row["year"] = year
    if platform is not None:
        row["platform"] = platform
    return row


async def test_detections_are_resolved_against_the_matching_source():
    registry = {
        ItemType.MOVIE: StubSource(
            "tmdb",
            ItemType.MOVIE,
            [SourceResult(external_id="438631", title="Dune", year=2021)],
        )
    }
    provider = StubProvider({"detections": [_detection("Dune", "movie", 2021)]})

    async with client_for(registry, provider) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    assert response.status_code == 200
    detection = response.json()["detections"][0]
    assert detection["media_type"] == "movie"
    assert detection["status"] == "matched"
    assert detection["confidence"] == "exact"
    assert detection["match"]["external_id"] == "438631"
    assert detection["candidates"]


async def test_a_dead_source_marks_only_its_own_rows_unresolved():
    # A 200-item import must not be lost because one API was down.
    registry = {
        ItemType.MOVIE: StubSource(
            "tmdb", ItemType.MOVIE, [SourceResult(external_id="1", title="Dune")]
        ),
        ItemType.COMIC: StubSource(
            "comicvine", ItemType.COMIC, raises=SourceError("comicvine", "boom")
        ),
    }
    provider = StubProvider(
        {
            "detections": [
                _detection("Dune", "movie"),
                _detection("Saga", "comic"),
            ]
        }
    )

    async with client_for(registry, provider) as client:
        body = (await client.post("/api/import/photos", files={"photos": JPEG})).json()

    statuses = {row["media_type"]: row["status"] for row in body["detections"]}
    assert statuses["movie"] == "matched"
    assert statuses["comic"] == "unresolved"


async def test_an_unconfigured_source_marks_its_rows_unresolved_with_a_reason():
    registry = {
        ItemType.COMIC: StubSource(
            "comicvine",
            ItemType.COMIC,
            raises=SourceNotConfigured("comicvine", "COMICVINE_API_KEY is not set"),
        )
    }
    provider = StubProvider({"detections": [_detection("Saga", "comic")]})

    async with client_for(registry, provider) as client:
        body = (await client.post("/api/import/photos", files={"photos": JPEG})).json()

    row = body["detections"][0]
    assert row["status"] == "unresolved"
    assert "COMICVINE_API_KEY" in row["reason"]


async def test_a_type_with_no_adapter_is_unresolved_not_an_error():
    registry = {}
    provider = StubProvider({"detections": [_detection("Inscryption", "game")]})

    async with client_for(registry, provider) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    assert response.status_code == 200
    assert response.json()["detections"][0]["status"] == "unresolved"


async def test_input_order_is_preserved_across_grouping():
    # Detections are grouped by source to resolve, so the response has to be
    # put back in the order the model read them off the shelf.
    registry = {
        ItemType.MOVIE: StubSource("tmdb", ItemType.MOVIE),
        ItemType.BOARDGAME: StubSource("bgg", ItemType.BOARDGAME),
    }
    provider = StubProvider(
        {
            "detections": [
                _detection("Dune", "movie"),
                _detection("Gloomhaven", "boardgame"),
                _detection("Arrival", "movie"),
            ]
        }
    )

    async with client_for(registry, provider) as client:
        body = (await client.post("/api/import/photos", files={"photos": JPEG})).json()

    assert [row["detected_title"] for row in body["detections"]] == [
        "Dune",
        "Gloomhaven",
        "Arrival",
    ]


async def test_provider_failure_is_502_not_500():
    async with client_for({}, StubProvider(raises=LLMError("overloaded"))) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    assert response.status_code == 502
    assert "try again" in response.json()["detail"].lower()


async def test_a_non_image_upload_is_rejected_before_a_request_is_spent():
    async with client_for({}, StubProvider()) as client:
        response = await client.post(
            "/api/import/photos",
            files={"photos": ("notes.txt", b"hello", "text/plain")},
        )

    assert response.status_code == 415
    assert "notes.txt" in response.json()["detail"]


async def test_too_many_photos_is_rejected():
    async with client_for({}, StubProvider()) as client:
        response = await client.post(
            "/api/import/photos",
            files=[
                ("photos", (f"{i}.jpg", b"\xff\xd8x", "image/jpeg")) for i in range(21)
            ],
        )

    assert response.status_code == 422


async def test_an_oversized_photo_is_refused_before_it_is_read(monkeypatch):
    monkeypatch.setattr("importer.MAX_PHOTO_BYTES", 4)
    provider = StubProvider()
    async with client_for({}, provider) as client:
        response = await client.post(
            "/api/import/photos",
            files={"photos": ("big.jpg", b"\xff\xd8 too big", "image/jpeg")},
        )

    assert response.status_code == 413
    assert "big.jpg" in response.json()["detail"]


async def test_import_requires_the_admin_session():
    async with client_for({}, StubProvider(), signed_in=False) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    assert response.status_code == 401


async def test_the_detected_platform_is_returned_as_a_platform_id():
    # The page commits platform_id with each row; the server resolves the
    # name. An unknown platform stays None rather than being guessed.
    registry = {ItemType.GAME: StubSource("igdb", ItemType.GAME, [])}
    provider = StubProvider(
        {
            "detections": [
                _detection("Mario Kart World", "game", platform="Nintendo Switch 2"),
                _detection("Star Fox 64", "game", platform="N64"),
                _detection("Panzer Dragoon", "game", platform="Sega Saturn"),
                _detection("Loose Cart", "game"),
            ]
        }
    )

    async with client_for(registry, provider) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    ids = [row["platform_id"] for row in response.json()["detections"]]
    assert ids == [508, 4, None, None]


@pytest.mark.asyncio
async def test_candidate_json_carries_publisher_and_count_only_when_known():
    from importer import _candidate_json
    from sources.base import SourceResult

    known = _candidate_json(
        "comicvine",
        SourceResult("1", "Saga", 2012, publisher="Image", issue_count=66),
    )
    assert known["publisher"] == "Image"
    assert known["issue_count"] == 66
    bare = _candidate_json("tmdb", SourceResult("2", "Dune", 2021))
    assert "publisher" not in bare
    assert "issue_count" not in bare


def _spy_uploads(monkeypatch):
    """Records each read's size argument and every close."""
    from starlette.datastructures import UploadFile

    reads: list[int | None] = []
    closes: list[str] = []
    real_read, real_close = UploadFile.read, UploadFile.close

    async def read(self, size=-1):
        reads.append(size)
        # Starlette sets .size from the part; None is what a part without a
        # Content-Length looks like, which the old check skipped entirely.
        self.size = None
        return await real_read(self, size)

    async def close(self):
        closes.append(self.filename)
        await real_close(self)

    monkeypatch.setattr(UploadFile, "read", read)
    monkeypatch.setattr(UploadFile, "close", close)
    return reads, closes


async def test_a_photo_of_unknown_size_is_read_at_most_one_byte_past_the_cap(
    monkeypatch,
):
    monkeypatch.setattr("importer.MAX_PHOTO_BYTES", 4)
    reads, closes = _spy_uploads(monkeypatch)
    async with client_for({}, StubProvider()) as client:
        response = await client.post(
            "/api/import/photos",
            files={"photos": ("big.jpg", b"\xff\xd8 way too big", "image/jpeg")},
        )

    assert response.status_code == 413
    assert reads == [5]
    assert set(closes) == {"big.jpg"}


async def test_a_batch_over_the_byte_limit_fails_before_reading_further(monkeypatch):
    monkeypatch.setattr("importer.MAX_BATCH_BYTES", 10)
    reads, closes = _spy_uploads(monkeypatch)
    async with client_for({}, StubProvider()) as client:
        response = await client.post(
            "/api/import/photos",
            files=[
                ("photos", (f"{i}.jpg", b"\xff\xd8" + b"x" * 4, "image/jpeg"))
                for i in range(4)
            ],
        )

    assert response.status_code == 413
    assert "per batch" in response.json()["detail"]
    # 6 bytes each: the second photo is cut off at the 4 bytes left, and the
    # third and fourth are never read.
    assert reads == [11, 5]
    assert set(closes) == {"0.jpg", "1.jpg", "2.jpg", "3.jpg"}


async def test_every_upload_is_closed_on_success(monkeypatch):
    reads, closes = _spy_uploads(monkeypatch)
    async with client_for({}, StubProvider()) as client:
        response = await client.post("/api/import/photos", files={"photos": JPEG})

    assert response.status_code == 200
    assert set(closes) == {"shelf.jpg"}
