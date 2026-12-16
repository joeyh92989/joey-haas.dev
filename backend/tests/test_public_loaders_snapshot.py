"""Byte-for-byte snapshots of the public loaders' bodies (#1009, #1010).

One fixed shelf (fixed ids, a frozen clock) is read through every route the
shared PublicNextInputs loader and the trimmed item and list loaders feed:
/next, /pick-for-me, an item page per type and the list reads. The expected
bodies in tests/golden/public_loaders.json were captured from the code before
the refactor; the refactor must reproduce them exactly. Regenerate only on an
intended output change: UPDATE_GOLDEN=1 pytest tests/test_public_loaders_snapshot.py
"""

import json
import os
import re
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from models import (
    CatalogueRun,
    ComicIssue,
    ComicVolume,
    ComicVolumeCollect,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PhysicalFormat,
    PickAction,
    PickEvent,
    PlaySession,
    ReasonSource,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
    ShelfList,
    ShelfListEntry,
)
from physical_sources.stores import STORES
from shelf.playthroughs import apply_status
from tests.test_public_outputs import (
    MIDNIGHT,
    NOW,
    client_for,
    clock,  # noqa: F401 -- the autouse frozen clock
)

pytestmark = pytest.mark.asyncio

GOLDEN = Path(__file__).parent / "golden" / "public_loaders.json"
BATCH = uuid.UUID(int=900)
OLD_BATCH = uuid.UUID(int=901)
DISCOVER_BATCH = uuid.UUID(int=902)
CREATED = datetime(2026, 8, 1, tzinfo=UTC)


def _id(n: int) -> uuid.UUID:
    return uuid.UUID(int=n)


def _item(n: int, title: str, **fields) -> Item:
    base = {
        "id": _id(n),
        "type": ItemType.GAME,
        "title": title,
        "status": ItemStatus.BACKLOG,
        "is_public": True,
        "owned_format": OwnedFormat.PHYSICAL,
        "platform": "Nintendo Switch 2",
        "cover_url": f"http://covers/{n}",
        "created_at": CREATED,
        "source_metadata": {
            "genres": ["Roguelike", "Indie"] if n % 2 else ["Platformer", "Indie"],
            "time_to_beat": {"normally": 10 + n},
            "snapshot": {"url": f"https://www.igdb.com/games/g{n}"},
            "secret": "private-blob",
        },
    }
    return Item(**{**base, **fields})


def _rec(n: int, title: str, **fields) -> Recommendation:
    base = {
        "id": _id(n),
        "kind": RecommendationKind.RADAR,
        "type": ItemType.GAME,
        "title": title,
        "external_source": "igdb",
        "external_id": f"ext-{n}",
        "release_date": NOW.date() + timedelta(days=30 + n),
        "reason": "Out soon",
        "reason_source": ReasonSource.TEMPLATE,
        "score": 50 + n,
        "batch_id": BATCH,
        "generated_at": NOW - timedelta(hours=1),
        "status": RecommendationStatus.PENDING,
        "platform_id": 508,
        "platform": "Nintendo Switch 2",
        "physical_format": PhysicalFormat.GAME_CARD,
        "source_metadata": {"release_precision": "day", "release_source": "registry"},
    }
    return Recommendation(**{**base, **fields})


async def _seed(factory) -> None:
    today = NOW.date()
    async with factory() as session:
        items = [
            _item(1, "Alpha Quest"),
            _item(2, "Beta Run", status=ItemStatus.ACTIVE),
            _item(
                3,
                "Gamma Tale",
                status=ItemStatus.FINISHED,
                finished_at=today - timedelta(days=5),
                rating=9,
            ),
            _item(4, "Delta Drift", status=ItemStatus.PAUSED),
            _item(5, "Wanted One", owned_format=OwnedFormat.NONE),
            _item(
                6,
                "Wanted Soon",
                owned_format=OwnedFormat.NONE,
                release_date=today + timedelta(days=40),
            ),
            _item(7, "Pinned Pal", pinned_at=NOW - timedelta(days=2)),
            _item(8, "Refused Rogue"),
            _item(
                9,
                "Epsilon Edge",
                status=ItemStatus.FINISHED,
                finished_at=today - timedelta(days=400),
                rating=7,
                external_source="igdb",
                external_id="9",
            ),
            _item(
                10,
                "Linked Game",
                external_source="igdb",
                external_id="ext-10",
                platform_id=508,
                source_metadata={"genres": ["Puzzle"], "similar_games": [9]},
            ),
            _item(11, "Secret Saga", is_public=False, status=ItemStatus.FINISHED,
                  finished_at=today - timedelta(days=1), rating=10),
            _item(
                12,
                "Owned Answer",
                is_public=False,
                external_source="igdb",
                external_id="ext-21",
                platform_id=508,
            ),
            _item(20, "Saga", type=ItemType.COMIC, status=ItemStatus.ACTIVE,
                  issues_owned="1-8", read_to=3,
                  source_metadata={"publisher": "Image", "genres": ["Sci-Fi"]},
                  platform=None),
            _item(21, "Hidden Comic", type=ItemType.COMIC, is_public=False,
                  issues_owned="1-3", platform=None),
            _item(22, "Backlog Comic", type=ItemType.COMIC, issues_owned="1-5",
                  source_metadata={"publisher": "Image", "genres": ["Sci-Fi"]},
                  platform=None),
            _item(30, "A Movie", type=ItemType.MOVIE, platform=None,
                  status=ItemStatus.FINISHED, finished_at=today - timedelta(days=9)),
            _item(31, "Backlog Movie", type=ItemType.MOVIE, platform=None),
        ]  # fmt: skip
        session.add_all(items)
        await session.flush()
        volume = ComicVolume(
            id=_id(500), item_id=_id(20), position=1, slug="vol-1",
            label="Volume One", kind="trade", owned=True,
        )  # fmt: skip
        session.add(volume)
        await session.flush()
        session.add_all(
            [
                ComicVolumeCollect(
                    id=_id(501), volume_id=volume.id, position=1,
                    series_name="Saga", issue_text="#1-6", source="typed",
                    item_id=_id(20), from_number=1, to_number=6,
                ),
                *[
                    ComicIssue(item_id=_id(20), number=n, owned=True, read=n <= 3)
                    for n in range(1, 9)
                ],
                PlaySession(item_id=_id(2), played_on=today - timedelta(days=2),
                            minutes=60, note="private note"),
                PlaySession(item_id=_id(2), played_on=today - timedelta(days=1),
                            minutes=30),
                PickEvent(item_id=_id(8), action=PickAction.NEVER,
                          created_at=MIDNIGHT - timedelta(hours=3)),
                PickEvent(item_id=_id(1), action=PickAction.NEVER,
                          created_at=MIDNIGHT + timedelta(hours=1)),
                CatalogueRun(id=_id(600), source=next(iter(STORES)), ok=True,
                             started_at=NOW - timedelta(hours=5),
                             finished_at=NOW - timedelta(hours=4)),
                _rec(1, "First Cart"),
                _rec(2, "Second Cart", platform_id=130, platform="Switch"),
                _rec(3, "Answered Wanted", status=RecommendationStatus.WANTED),
                _rec(4, "Old Gen", batch_id=OLD_BATCH, score=99,
                     generated_at=NOW - timedelta(days=9),
                     status=RecommendationStatus.DISMISSED),
                _rec(21, "Owned Answer", status=RecommendationStatus.OWNED,
                     reason="Like Secret Saga",
                     reason_source=ReasonSource.MODEL),
                _rec(5, "Discovered", kind=RecommendationKind.DISCOVER,
                     batch_id=DISCOVER_BATCH,
                     reason="Like Secret Saga and Alpha Quest",
                     reason_source=ReasonSource.MODEL,
                     based_on=[str(_id(1))]),
                _rec(6, "Discover Answered", kind=RecommendationKind.DISCOVER,
                     batch_id=DISCOVER_BATCH,
                     status=RecommendationStatus.DISMISSED),
            ]
        )  # fmt: skip
        await session.flush()
        for number, ids in ((1, [_id(2), _id(11), _id(1)]), (2, [_id(3)])):
            session.add(
                ShelfList(
                    id=_id(700 + number), slug=f"list-{number}",
                    title=f"List {number}", is_public=number == 1,
                    description="d" if number == 1 else None,
                    created_at=CREATED + timedelta(days=number),
                )
            )  # fmt: skip
            await session.flush()
            session.add_all(
                ShelfListEntry(
                    list_id=_id(700 + number),
                    item_id=item_id,
                    position=pos,
                    note=f"n{pos}",
                )
                for pos, item_id in enumerate(ids, start=1)
            )
        session.add(
            ShelfList(
                id=_id(703), slug="list-3", title="List 3", is_public=True,
                created_at=CREATED + timedelta(days=3),
            )
        )  # fmt: skip
        session.add(
            ShelfList(
                id=_id(704), slug="list-4", title="List 4", is_public=True,
                created_at=CREATED + timedelta(days=4),
            )
        )  # fmt: skip
        session.add(
            ShelfList(
                id=_id(705), slug="list-5", title="List 5", is_public=True,
                created_at=CREATED + timedelta(days=5),
            )
        )  # fmt: skip
        await session.flush()
        session.add_all(
            [
                ShelfListEntry(list_id=_id(703), item_id=_id(1), position=1, note=None),
                ShelfListEntry(list_id=_id(704), item_id=_id(11), position=1, note="x"),
            ]
        )
        await session.commit()
    async with factory() as session:
        row = await session.get(Item, _id(2))
        await apply_status(session, row, ItemStatus.ACTIVE, today - timedelta(days=9))
        await session.commit()


PATHS = [
    "/api/public/next",
    "/api/public/pick-for-me",
    "/api/public/lists",
    "/api/public/lists/list-1",
    "/api/public/lists/list-3",
    "/api/public/lists/list-4",
    "/api/public/lists/list-5",
    *(f"/api/public/items/{_id(n)}" for n in (1, 2, 3, 5, 9, 10, 20, 22, 30)),
]


async def _snapshot(factory) -> dict:
    out = {}
    async with client_for(factory) as client:
        for path in PATHS:
            response = await client.get(path)
            assert response.status_code == 200, path
            out[path] = response.json()
    return out


async def test_public_bodies_match_the_golden_snapshot(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    body = await _snapshot(sessionmaker_for_test)
    text = json.dumps(body, indent=1, sort_keys=False) + "\n"
    if os.environ.get("UPDATE_GOLDEN"):
        GOLDEN.write_text(text)
    assert text == GOLDEN.read_text()
    # The fixture is not vacuous: every part of the body is populated.
    next_body = body["/api/public/next"]
    assert next_body["tonight"]["continuing"]
    assert next_body["tonight"]["picks"]
    assert next_body["wanted"]
    assert next_body["comics_this_week"] is not None
    assert body["/api/public/pick-for-me"]["games"]
    assert body[f"/api/public/items/{_id(20)}"]["comic"]
    assert body["/api/public/lists/list-1"]["entries"]
    assert "Secret Saga" not in json.dumps(body)
    assert "private-blob" not in json.dumps(body)


async def test_no_snapshot_body_carries_a_smoke_private_key(sessionmaker_for_test):
    """scripts/smoke.sh's PRIVATE_KEYS, read from the script, over every body."""
    smoke = (Path(__file__).resolve().parents[2] / "scripts" / "smoke.sh").read_text()
    line = next(ln for ln in smoke.splitlines() if ln.startswith("PRIVATE_KEYS="))
    private = re.compile(
        line.split("=", 1)[1].strip().strip("'").replace("[[:space:]]", r"\s")
    )
    assert private.search('{"price": 1}')  # the regex was really read
    await _seed(sessionmaker_for_test)
    for path, body in (await _snapshot(sessionmaker_for_test)).items():
        assert private.search(json.dumps(body)) is None, path
