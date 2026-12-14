"""Detection resolution and partial failure (the photo route is gone).

The adapters are stubbed: the contract this module depends on is
SourceAdapter, so a stub implementing it is a more honest double than a
patched HTTP client, and no test makes a real call.
"""

import pytest

from importer import parse_detections, resolve_detections
from models import ItemType
from sources.base import SourceError, SourceNotConfigured, SourceResult

pytestmark = pytest.mark.asyncio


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


def _detection(title, media_type, year=None, platform=None):
    row = {"title": title, "media_type": media_type}
    if year is not None:
        row["year"] = year
    if platform is not None:
        row["platform"] = platform
    return row


async def _resolve(registry, payload):
    return await resolve_detections(registry, parse_detections(payload))


async def test_detections_are_resolved_against_the_matching_source():
    registry = {
        ItemType.MOVIE: StubSource(
            "tmdb",
            ItemType.MOVIE,
            [SourceResult(external_id="438631", title="Dune", year=2021)],
        )
    }
    rows = await _resolve(registry, {"detections": [_detection("Dune", "movie", 2021)]})

    detection = rows[0]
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
    payload = {
        "detections": [
            _detection("Dune", "movie"),
            _detection("Saga", "comic"),
        ]
    }

    rows = await _resolve(registry, payload)

    statuses = {row["media_type"]: row["status"] for row in rows}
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
    payload = {"detections": [_detection("Saga", "comic")]}

    rows = await _resolve(registry, payload)

    row = rows[0]
    assert row["status"] == "unresolved"
    assert "COMICVINE_API_KEY" in row["reason"]


async def test_a_type_with_no_adapter_is_unresolved_not_an_error():
    registry = {}
    payload = {"detections": [_detection("Inscryption", "game")]}

    rows = await _resolve(registry, payload)

    assert rows[0]["status"] == "unresolved"


async def test_input_order_is_preserved_across_grouping():
    # Detections are grouped by source to resolve, so the response has to be
    # put back in the order the model read them off the shelf.
    registry = {
        ItemType.MOVIE: StubSource("tmdb", ItemType.MOVIE),
        ItemType.BOARDGAME: StubSource("bgg", ItemType.BOARDGAME),
    }
    payload = {
        "detections": [
            _detection("Dune", "movie"),
            _detection("Gloomhaven", "boardgame"),
            _detection("Arrival", "movie"),
        ]
    }

    rows = await _resolve(registry, payload)

    assert [row["detected_title"] for row in rows] == [
        "Dune",
        "Gloomhaven",
        "Arrival",
    ]


async def test_the_detected_platform_is_returned_as_a_platform_id():
    # The page commits platform_id with each row; the server resolves the
    # name. An unknown platform stays None rather than being guessed.
    registry = {ItemType.GAME: StubSource("igdb", ItemType.GAME, [])}
    payload = {
        "detections": [
            _detection("Mario Kart World", "game", platform="Nintendo Switch 2"),
            _detection("Star Fox 64", "game", platform="N64"),
            _detection("Panzer Dragoon", "game", platform="Sega Saturn"),
            _detection("Loose Cart", "game"),
        ]
    }

    rows = await _resolve(registry, payload)

    ids = [row["platform_id"] for row in rows]
    assert ids == [508, 4, None, None]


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
