"""#1037: picker, journal and public routes read the day from
`playthroughs.server_today()`, the one function a test freezes."""

import uuid
from datetime import UTC, date, datetime

import pytest
from fastapi import HTTPException

from models import Item, ItemType
from public import routes as public_routes
from shelf import picker_routes as picker_routes
from shelf import playthroughs as playthroughs
from tests.test_journal_routes import client_for as journal_client
from tests.test_picker_routes import client_for as picker_client
from tests.test_public_comics import client_for as public_client

pytestmark = pytest.mark.asyncio

# Far from today, so a route still on its own clock cannot match by luck.
FROZEN = date(2031, 5, 17)


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    monkeypatch.setattr(playthroughs, "server_today", lambda: FROZEN)


async def test_the_helper_is_the_utc_day(monkeypatch):
    """Un-frozen, the helper is `datetime.now(UTC).date()`: routing through it
    moves no visitor's day."""
    monkeypatch.undo()
    before = datetime.now(UTC).date()
    assert playthroughs.server_today() in {before, datetime.now(UTC).date()}


async def test_journal_default_day_follows_the_clock(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = Item(type=ItemType.GAME, title="Hades II", status="active")
        session.add(item)
        await session.commit()
        item_id = str(item.id)
    async with journal_client(sessionmaker_for_test) as client:
        made = await client.post(f"/api/items/{item_id}/sessions", json={"minutes": 30})
        future = await client.post(
            f"/api/items/{item_id}/sessions",
            json={"played_on": "2031-05-19", "minutes": 30},
        )
    assert made.status_code == 201
    assert made.json()["played_on"] == FROZEN.isoformat()
    assert future.status_code == 422  # two days past the frozen day


async def test_picker_continuing_follows_the_clock(sessionmaker_for_test, monkeypatch):
    seen = []

    async def build(session, rows, today):
        seen.append(today)
        return []

    monkeypatch.setattr(picker_routes, "build_continuing", build)
    async with picker_client(sessionmaker_for_test) as client:
        assert (await client.get("/api/picker/continuing")).status_code == 200
    assert seen == [FROZEN]


@pytest.mark.parametrize(
    ("loader", "path"),
    [
        ("load_public_comics", "/api/public/comics"),
        ("load_comic_index", "/api/public/comic-issues"),
        ("build_wall", "/api/public/items/x/issues"),
        ("build_issue_page", "/api/public/items/x/issues/1"),
        ("build_volume_page", "/api/public/items/x/volumes/v"),
    ],
)
async def test_public_comic_routes_follow_the_clock(
    sessionmaker_for_test, monkeypatch, loader, path
):
    seen = []

    async def spy(*args, **kwargs):
        seen.extend(
            a for a in args if isinstance(a, date) and not isinstance(a, datetime)
        )
        raise HTTPException(status_code=418)  # stop after the spy has the day

    async def resolve(session, key):
        return uuid.uuid4()

    monkeypatch.setattr(public_routes, loader, spy)
    monkeypatch.setattr(public_routes, "_resolve_key", resolve)
    async with public_client(sessionmaker_for_test) as client:
        await client.get(path)
    assert seen == [FROZEN]
