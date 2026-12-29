"""#1301: the two marking routes save, return and restore read dates, and no
other write invents one."""

from __future__ import annotations

import json
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from models import ComicIssue, ComicVolume, OwnedFormat
from tests.test_comic_issues_sync import PagingComicVine
from tests.test_comic_marks_paths import sync_all_marks
from tests.test_comic_volume_marks import add_volume
from tests.test_comics_routes import SAGA_ISSUES, VOLUME, FakeComicVine, client_for
from tests.test_comics_routes import _seed as seed_comic
from tests.test_intake_commit import TRADE, _commit, _seed, _series, _typed
from tests.test_intake_kinds import client_for as intake_client_for
from tests.test_items_bulk import client_for as items_client_for
from tests.test_public_issues import client_for as public_client_for

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 3, 10)
BEFORE = "2025-07-04"
DAY = TODAY.isoformat()


@pytest.fixture(autouse=True)
def _frozen_day(monkeypatch):
    """Only `comics.routes.owner_today` moves, so a date can come from nowhere
    else."""
    monkeypatch.setattr("comics.routes.owner_today", lambda: TODAY)


def admin(factory, source=None):
    return client_for(factory, source or FakeComicVine())


async def make(factory, **fields):
    base = {"title": "Lantern Moths", "owned_format": OwnedFormat.PHYSICAL}
    item_id = await seed_comic(factory, **(base | fields))
    await sync_all_marks(factory)  # its owned issues have rows, as stored
    return item_id


async def book(factory, item_id, low=1, high=3, **fields):
    return await add_volume(factory, item_id, links=[(item_id, low, high)], **fields)


async def dates(factory, item_id) -> dict[int, str | None]:
    """Read issues and their dates."""
    async with factory() as session:
        rows = await session.scalars(
            select(ComicIssue)
            .where(ComicIssue.item_id == item_id, ComicIssue.read.is_(True))
            .order_by(ComicIssue.number)
        )
        return {r.number: r.read_on and r.read_on.isoformat() for r in rows}


async def book_date(factory, volume_id) -> str | None:
    async with factory() as session:
        on = (await session.get(ComicVolume, volume_id)).read_on
        return on and on.isoformat()


async def tap(client, item_id, n, state="read", **body):
    response = await client.post(
        f"/api/comics/{item_id}/issues/{n}/mark", json={"state": state, **body}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def patch(client, volume_id, **body):
    response = await client.patch(f"/api/comics/volumes/{volume_id}", json=body)
    assert response.status_code == 200, response.text
    return response.json()


# --- the issue mark ------------------------------------------------------------


async def test_an_issue_read_today_is_saved_and_never_moves(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1-3")
    async with admin(factory) as client:
        first = await tap(client, item_id, 2)
        assert first["dated"] == [2] and first["newly_read"] == [2]
        assert first["cleared"] == [] and first["newly_owned"] == []
        assert first["unskipped"] == []
        again = await tap(client, item_id, 2, read_on=BEFORE)
    assert again["dated"] == [] and again["newly_read"] == []
    assert await dates(factory, item_id) == {2: DAY}


@pytest.mark.parametrize("empty", [None, ""])
async def test_an_empty_date_saves_none(sessionmaker_for_test, empty):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1")
    async with admin(factory) as client:
        body = await tap(client, item_id, 1, read_on=empty)
    assert body["dated"] == [] and body["newly_read"] == [1]
    assert await dates(factory, item_id) == {1: None}


async def test_a_future_date_is_refused_and_nothing_is_written(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1")
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    async with admin(factory) as client:
        url = f"/api/comics/{item_id}/issues/1/mark"
        for body in (
            {"state": "read", "read_on": tomorrow},
            {"state": "read", "restore": [{"number": 1, "read_on": tomorrow}]},
        ):
            assert (await client.post(url, json=body)).status_code == 422
        extra = [{"number": 1, "read_on": None, "read": True}]
        refused = await client.post(url, json={"state": "read", "restore": extra})
        assert refused.status_code == 422
    assert await dates(factory, item_id) == {}


async def test_a_misspelt_field_is_refused_and_nothing_is_written(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1")
    async with admin(factory) as client:
        response = await client.post(
            f"/api/comics/{item_id}/issues/1/mark",
            json={"state": "read", "readOn": None},
        )
    assert response.status_code == 422, response.text
    assert await dates(factory, item_id) == {}


async def test_a_range_dates_unsynced_issues_and_round_trips(sessionmaker_for_test):
    factory = sessionmaker_for_test
    # No Comic Vine issue rows at all: every mark is a stub.
    item_id = await make(factory, issues_owned="1", issues_skipped="3")
    async with admin(factory) as client:
        await tap(client, item_id, 1, read_on=BEFORE)
        marked = await tap(client, item_id, 1, to=4)
        assert marked["dated"] == marked["newly_read"] == [2, 3, 4]
        assert marked["newly_owned"] == [2, 3, 4]
        assert marked["unskipped"] == [3]
        assert await dates(factory, item_id) == {1: BEFORE, 2: DAY, 3: DAY, 4: DAY}
        gone = await tap(client, item_id, 1, "missing", to=4)
        assert gone["cleared"] == [
            {"number": 1, "read_on": BEFORE},
            *({"number": n, "read_on": DAY} for n in (2, 3, 4)),
        ]
        assert await dates(factory, item_id) == {}
        await tap(client, item_id, 1, to=4, read_on=None, restore=gone["cleared"])
    assert await dates(factory, item_id) == {1: BEFORE, 2: DAY, 3: DAY, 4: DAY}


async def test_unreading_one_issue_clears_it_and_undo_restores(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1")
    async with admin(factory) as client:
        await tap(client, item_id, 1, read_on=BEFORE)
        cleared = (await tap(client, item_id, 1, "owned"))["cleared"]
        assert cleared == [{"number": 1, "read_on": BEFORE}]
        undone = await tap(client, item_id, 1, read_on=None, restore=cleared)
    assert undone["dated"] == [1]
    assert await dates(factory, item_id) == {1: BEFORE}


async def test_the_owner_day_is_what_a_mark_saves(sessionmaker_for_test, monkeypatch):
    factory = sessionmaker_for_test
    monkeypatch.setattr("comics.routes.owner_today", lambda: date(2001, 2, 3))
    item_id = await make(factory, issues_owned="1")
    volume_id = await book(factory, item_id, 5, 5)
    async with admin(factory) as client:
        await tap(client, item_id, 1)
        await patch(client, volume_id, read=True)
    assert await dates(factory, item_id) == {1: "2001-02-03", 5: "2001-02-03"}
    assert await book_date(factory, volume_id) == "2001-02-03"


# --- the book mark -------------------------------------------------------------


async def test_a_book_read_dates_itself_and_its_issues_once(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        first = await patch(client, volume_id, read=True)
        assert first["read_on"] == DAY
        assert first["dated"] == {
            "book": True,
            "issues": [{"item_id": str(item_id), "number": n} for n in (1, 2, 3)],
        }
        assert first["cleared"] == {"read_on": None, "issues": []}
        again = await patch(client, volume_id, read=True, read_on=BEFORE)
        assert again["read_on"] == DAY
        assert again["dated"] == {"book": False, "issues": []}
    assert await dates(factory, item_id) == {1: DAY, 2: DAY, 3: DAY}


@pytest.mark.parametrize("empty", [None, ""])
async def test_a_book_with_an_empty_date_gets_none(sessionmaker_for_test, empty):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        body = await patch(client, volume_id, read=True, read_on=empty)
    assert body["read_on"] is None
    assert body["dated"] == {"book": False, "issues": []}
    assert await dates(factory, item_id) == {1: None, 2: None, 3: None}


async def test_a_book_refuses_a_future_date(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    async with admin(factory) as client:
        url = f"/api/comics/volumes/{volume_id}"
        issue = {"item_id": str(item_id), "number": 1, "read_on": tomorrow}
        for body in (
            {"read": True, "read_on": tomorrow},
            {"read": True, "restore": {"read_on": tomorrow}},
            {"read": True, "restore": {"issues": [issue]}},
            {"read": True, "restore": {"books": []}},
            {"read_on": DAY},  # neither owned nor read
        ):
            assert (await client.patch(url, json=body)).status_code == 422, body
    assert await dates(factory, item_id) == {}


async def test_unread_clears_the_book_and_undo_restores(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True, read_on=BEFORE)
        unread = await patch(client, volume_id, read=False)
        assert unread["read_on"] is None
        assert unread["cleared"]["read_on"] == BEFORE
        assert [c["read_on"] for c in unread["cleared"]["issues"]] == [BEFORE] * 3
        assert await dates(factory, item_id) == {}
        undone = await patch(
            client, volume_id, read=True, read_on=None, restore=unread["cleared"]
        )
    assert undone["read_on"] == BEFORE and undone["dated"]["book"] is True
    assert await dates(factory, item_id) == {1: BEFORE, 2: BEFORE, 3: BEFORE}


async def test_disown_keeps_the_book_date_and_undo_restores(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True, read_on=BEFORE)
        gone = await patch(client, volume_id, owned=False)
        assert gone["read_on"] == BEFORE and gone["cleared"]["read_on"] is None
        assert [c["number"] for c in gone["cleared"]["issues"]] == [1, 2, 3]
        assert await dates(factory, item_id) == {}
        restore = {"issues": gone["cleared"]["issues"]}
        await patch(client, volume_id, owned=True, read_on=None, restore=restore)
    assert await book_date(factory, volume_id) == BEFORE
    assert await dates(factory, item_id) == {1: BEFORE, 2: BEFORE, 3: BEFORE}


async def test_restore_on_a_read_book_fills_or_clears_never_replaces(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True, read_on=None)
        filled = await patch(client, volume_id, read=True, restore={"read_on": BEFORE})
        assert filled["read_on"] == BEFORE and filled["dated"]["book"] is True
        kept = await patch(client, volume_id, read=True, restore={"read_on": DAY})
        assert kept["read_on"] == BEFORE
        cleared = await patch(client, volume_id, read=True, restore={"read_on": None})
    assert cleared["read_on"] is None and cleared["cleared"]["read_on"] == BEFORE


async def test_a_singles_earlier_date_survives_under_a_book(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="2")
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await tap(client, item_id, 2, read_on=BEFORE)
        read = await patch(client, volume_id, read=True)
        assert [d["number"] for d in read["dated"]["issues"]] == [1, 3]
        unread = await patch(client, volume_id, read=False)
        assert [c["number"] for c in unread["cleared"]["issues"]] == [1, 3]
        assert await dates(factory, item_id) == {2: BEFORE}
        await patch(client, volume_id, read=True)
        gone = await patch(client, volume_id, owned=False)
    assert [c["number"] for c in gone["cleared"]["issues"]] == [1, 3]
    assert await dates(factory, item_id) == {2: BEFORE}


# --- the exact undo ------------------------------------------------------------


def undo_body(field, was, press):
    """What `undoMarks` (frontend lib/volumeEdits.js) builds from a press."""
    cleared = press["cleared"]
    book_on = {"read_on": cleared["read_on"]} if cleared["read_on"] else {}
    return {
        field: was,
        "read_on": None,
        "restore": {
            **book_on,
            "issues": cleared["issues"],
            "unread": press.get("newly_read", []),
            "reread": press.get("newly_unread", []),
        },
    }


def refs(item_id, *numbers):
    return [{"item_id": str(item_id), "number": n} for n in numbers]


async def test_undo_of_read_unmarks_a_loose_single_the_press_read(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="2")
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        press = await patch(client, volume_id, read=True)
        assert press["newly_read"] == refs(item_id, 1, 2, 3)
        assert press["newly_unread"] == []
        undone = await patch(client, volume_id, **undo_body("read", False, press))
    assert undone["newly_unread"] == refs(item_id, 1, 2, 3)
    assert await dates(factory, item_id) == {}


async def test_undo_of_read_keeps_an_issue_read_before_the_press(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await tap(client, item_id, 1, read_on=BEFORE)
        press = await patch(client, volume_id, read=True)
        assert press["newly_read"] == refs(item_id, 2, 3)
        await patch(client, volume_id, **undo_body("read", False, press))
    assert await dates(factory, item_id) == {1: BEFORE}
    assert await book_date(factory, volume_id) is None


async def test_undo_of_owned_off_brings_back_an_issue_read_and_dated(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await tap(client, item_id, 1, read_on=BEFORE)
        press = await patch(client, volume_id, owned=False)
        assert press["newly_unread"] == refs(item_id, 1)
        undone = await patch(client, volume_id, **undo_body("owned", True, press))
    assert undone["newly_read"] == refs(item_id, 1)
    assert await dates(factory, item_id) == {1: BEFORE}


async def test_a_book_read_today_never_takes_another_books_date(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    first = await book(factory, item_id, 1, 1)
    second = await book(factory, item_id, 1, 1, slug="vol-2")
    async with admin(factory) as client:
        await patch(client, first, read=True, read_on="2020-01-01")
        await tap(client, item_id, 1, "owned")
        await patch(client, second, read=True)
    assert await dates(factory, item_id) == {1: DAY}


@pytest.mark.parametrize("own_date", [BEFORE, None])
async def test_owning_a_read_book_dates_its_issues_from_it_alone(
    sessionmaker_for_test, own_date
):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id, 1, 2)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True, read_on=own_date)
        await patch(client, volume_id, owned=False)
        assert await dates(factory, item_id) == {}
        # Another read book with an older date over #1, and one over the
        # unmarked #5, neither synced into the rows yet.
        for slug, low, high, on in (
            ("vol-2", 1, 1, date(2020, 1, 1)),
            ("vol-3", 5, 5, date(2021, 1, 1)),
        ):
            other = await book(factory, item_id, low, high, slug=slug, read=True)
            async with factory() as session:
                (await session.get(ComicVolume, other)).read_on = on
                await session.commit()
        await patch(client, volume_id, owned=True)
    assert await dates(factory, item_id) == {1: own_date, 2: own_date, 5: "2021-01-01"}


# --- the other writes ----------------------------------------------------------


def replace_body(item_id, **fields):
    link = {"item_id": str(item_id), "from_number": 1, "to_number": 3}
    base = {
        "label": "Book",
        "kind": "trade",
        "owned": True,
        "read": True,
        "collects": [{"series_name": "x", "issue_text": "1-3", "link": link}],
    }
    return base | fields


async def put(client, volume_id, body):
    response = await client.put(f"/api/comics/volumes/{volume_id}", json=body)
    assert response.status_code == 200, response.text


async def test_put_clears_on_unread_and_dates_nothing_on_read(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await put(client, volume_id, replace_body(item_id))  # turns read on
        assert await book_date(factory, volume_id) is None
        assert await dates(factory, item_id) == {1: None, 2: None, 3: None}
        issues = [{"item_id": str(item_id), "number": n} for n in (1, 2, 3)]
        dated = [issue | {"read_on": BEFORE} for issue in issues]
        restore = {"read_on": BEFORE, "issues": dated}
        await patch(client, volume_id, read=True, restore=restore)
        await put(client, volume_id, replace_body(item_id, read=False))
        assert await book_date(factory, volume_id) is None
    # Current behaviour, from before read dates: PUT read=false leaves the
    # issues' marks (and so their dates) alone.
    assert await dates(factory, item_id) == {1: BEFORE, 2: BEFORE, 3: BEFORE}


async def test_put_disown_and_delete_clear_issue_dates(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True)
        await put(client, volume_id, replace_body(item_id, owned=False))
        assert await dates(factory, item_id) == {}
        assert await book_date(factory, volume_id) == DAY
        await put(client, volume_id, replace_body(item_id))
        deleted = await client.delete(f"/api/comics/volumes/{volume_id}")
        assert deleted.status_code == 200
    assert await dates(factory, item_id) == {}


async def test_issues_linked_later_take_the_books_date(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory)
    volume_id = await book(factory, item_id, 1, 1)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True, read_on=BEFORE)
        await put(client, volume_id, replace_body(item_id))
    assert await dates(factory, item_id) == {1: BEFORE, 2: BEFORE, 3: BEFORE}


async def test_item_edit_read_to_dates_nothing_and_lowering_clears(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="1-3")
    async with admin(factory) as client:
        response = await client.patch(f"/api/items/{item_id}", json={"read_to": 2})
        assert response.status_code == 200, response.text
        assert await dates(factory, item_id) == {1: None, 2: None}
        await tap(client, item_id, 3)
        await client.patch(f"/api/items/{item_id}", json={"read_to": 1})
    assert await dates(factory, item_id) == {1: None}


async def test_intake_commit_dates_nothing(sessionmaker_for_test):
    factory = sessionmaker_for_test
    # Read to #9: the #7 a sitting adds reads as read, with no date.
    item_id = await seed_comic(
        factory,
        title="Waterworld",
        external_id="7",  # what _series() matches
        owned_format=OwnedFormat.PHYSICAL,
        issues_owned="1",
        read_to=9,
    )
    entries = [("comic", "ready", _typed(TRADE, issues="7"), _series())]
    sitting_id = await _seed(factory, entries=entries)
    async with intake_client_for(factory) as client:
        response = await _commit(client, sitting_id)
    assert response.status_code == 200, response.text
    async with factory() as session:
        rows = list(await session.scalars(select(ComicIssue)))
        books = list(await session.scalars(select(ComicVolume)))
    assert [(r.item_id, r.read_on) for r in rows if r.number == 7 and r.read] == [
        (item_id, None)
    ]
    assert {r.read_on for r in rows} == {None}
    assert [b.read_on for b in books] == [None]


async def test_bulk_import_dates_nothing(sessionmaker_for_test):
    factory = sessionmaker_for_test
    row = {
        "type": "comic",
        "title": "Paper Harbour",
        "status": "backlog",
        "owned_format": "physical",
        "issues_owned": "1-3",
        "read_to": 2,
    }
    async with items_client_for(factory) as client:
        response = await client.post("/api/items/bulk", json={"items": [row]})
    assert response.status_code == 201, response.text
    async with factory() as session:
        rows = list(await session.scalars(select(ComicIssue)))
    assert [r.read_on for r in rows if r.read] == [None, None]


@pytest.mark.parametrize("route", ["sync", "refresh"])
async def test_refresh_and_issue_sync_keep_dates_and_add_none(
    sessionmaker_for_test, route
):
    factory = sessionmaker_for_test
    # Public, or the issue sync skips the series.
    item_id = await make(
        factory,
        issues_owned="66-67",
        is_public=True,
        external_source="comicvine",
        external_id=VOLUME,
    )
    # Pages #1-67, so both read issues are written over.
    source = PagingComicVine(totals={VOLUME: 67}, issues={VOLUME: SAGA_ISSUES})
    path = {
        "sync": "/api/comics/issues/sync",
        "refresh": f"/api/comics/{item_id}/refresh",
    }[route]
    async with admin(factory, source) as client:
        await tap(client, item_id, 66, read_on=BEFORE)
        await tap(client, item_id, 67, read_on=None)
        response = await client.post(path)
        assert response.status_code == 200, response.text
    if route == "sync":
        assert response.json()["ok"] is True
        assert response.json()["series"][0]["written"] == 67
    async with factory() as session:
        rows = await session.scalars(
            select(ComicIssue).where(ComicIssue.number.in_([66, 67]))
        )
        assert {r.number: r.cv_id for r in rows} == {66: 66, 67: 67}
    assert await dates(factory, item_id) == {66: BEFORE, 67: None}


async def test_only_the_comic_reads_publish_a_read_date(sessionmaker_for_test):
    factory = sessionmaker_for_test
    item_id = await make(factory, issues_owned="4", is_public=True)
    volume_id = await book(factory, item_id)
    async with admin(factory) as client:
        await patch(client, volume_id, read=True)
        await tap(client, item_id, 4)
        wall = await client.get(f"/api/comics/{item_id}/wall")
    assert wall.status_code == 200 and "read_on" not in wall.text
    paths = (
        "/api/public/comics",
        "/api/public/comic-issues",
        "/api/public/items",
        f"/api/public/items/{item_id}",
        f"/api/public/items/{item_id}/issues",
        f"/api/public/items/{item_id}/issues/1",
        f"/api/public/items/{item_id}/issues/4",
        f"/api/public/items/{item_id}/volumes/vol-1",
    )
    async with public_client_for(factory) as client:
        for path in paths:
            response = await client.get(path)
            assert response.status_code == 200, (path, response.text)
            body = response.json()
            if path == "/api/public/comics":
                # The one place a date is published (#1302).
                assert body.pop("reads"), path
            assert "read_on" not in json.dumps(body), path
