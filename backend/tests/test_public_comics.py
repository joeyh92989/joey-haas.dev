"""Comics on the public site: /api/public/comics, the comic block on the item
page, and What's next's Comics this week. Only public rows (spec, D5)."""

import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public
from sqlalchemy import select

from models import ComicShelfFormat, Item, ItemStatus, ItemType, OwnedFormat
from public import routes as public_routes
from public.comics import (
    PublicComicDetail,
    PublicComicIssue,
    PublicComicRow,
    PublicComicStats,
)
from public.issues import (
    PublicComicIndex,
    PublicComicIndexIssue,
    PublicComicIndexVolume,
    PublicIssueAlsoIn,
    PublicIssuePage,
    PublicNeighbour,
    PublicVolumeBody,
    PublicVolumeCollect,
    PublicVolumeLink,
    PublicVolumeNeighbour,
    PublicVolumePage,
    PublicVolumeTitle,
    PublicWall,
    PublicWallEdition,
    PublicWallIssue,
)
from shelf import playthroughs as playthroughs
from tests.volume_seed import make_item, seed_row_volumes, set_editions

pytestmark = pytest.mark.asyncio

# A Friday; its week began on Wednesday 4 November.
NOW = datetime(2026, 11, 6, 15, 0, tzinfo=UTC)

# Keys no comics body may carry anywhere: the private columns, and anything
# about where to buy an issue.
COMIC_FORBIDDEN = {
    "issues_skipped", "skipped", "notes", "owned_format", "acquired_at",
    "source_metadata", "is_public", "price", "store", "url", "external_id",
    "following", "source",
}  # fmt: skip

ROW_FIELDS = {
    "item_id", "item_slug", "title", "publisher", "year", "cover_url", "ongoing",
    "wanted", "shelf_format", "edition_labels", "owned",
    "released", "missing", "run_state", "segments", "status", "rating",
    "read_to", "read", "read_next", "next_issue", "tags", "created_at",
    "caught_up", "kind", "volumes_owned", "volume_numbers", "volumes_unnumbered",
}  # fmt: skip
STATS_FIELDS = {
    "series", "issues_owned", "missing", "read_percent", "runs", "by_status",
    "publishers", "added_by_month", "books_owned", "volumes_missing",
    "issues_read",
}  # fmt: skip
ISSUE_FIELDS = {
    "item_id", "item_slug", "title", "publisher", "number", "store_date",
    "cover_url",
    "owned_text", "released",
}  # fmt: skip
DETAIL_FIELDS = {
    "publisher", "owned_text", "released", "ongoing", "run_state", "missing",
    "segments", "read_to", "read", "read_next", "editions", "next_issue",
    "issue_count",
    "shelf_format", "as_of", "status", "caught_up",
    "kind", "volumes", "volumes_owned", "slots",
}  # fmt: skip


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW.astimezone(tz) if tz else NOW

    monkeypatch.setattr(public_routes, "datetime", FrozenDatetime)
    monkeypatch.setattr(playthroughs, "server_today", lambda: NOW.date())


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    install_public(app, factory)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def _issue(number: str, store_date: str | None) -> dict:
    return {
        "number": number,
        "name": None,
        "store_date": store_date,
        "cover_date": None,
        "cover_url": None,
    }


def _comic(title: str, **fields) -> Item:
    base = {
        "id": uuid.uuid4(),
        "type": ItemType.COMIC,
        "title": title,
        "status": ItemStatus.ACTIVE,
        "is_public": True,
        "owned_format": OwnedFormat.PHYSICAL,
        "created_at": datetime(2026, 10, 3, tzinfo=UTC),
    }
    return make_item({**base, **fields})


def _saga(**fields) -> Item:
    """Ongoing, with a gap, a skipped issue, an edition and two issues ahead."""
    return _comic(
        "Saga",
        issues_owned="1–50, 52–54",
        issues_skipped="51",
        editions=[{"kind": "TPB", "label": "Vol. 10", "from": 55, "to": 60}],
        read_to=30,
        following=True,
        shelf_format=ComicShelfFormat.SINGLES,
        source_metadata={
            "publisher": "Image",
            "issues": [
                _issue("73", "2026-11-04"),
                _issue("74", "2026-11-18"),
            ],
            "released": 72,
            "issue_count": 75,
            "ongoing": True,
            "fetched_on": "2026-11-05",
        },
        **fields,
    )


def _shelf() -> list[Item]:
    return [
        _saga(),
        _comic(
            "Monstress",
            issues_owned="1–10",
            source_metadata={"publisher": "Image", "released": 10, "ongoing": False},
            created_at=datetime(2026, 6, 1, tzinfo=UTC),
        ),
        _comic(
            "Absolute Batman",
            owned_format=OwnedFormat.NONE,
            status=ItemStatus.BACKLOG,
            shelf_format=ComicShelfFormat.OMNIBUS,
            source_metadata={"publisher": "DC", "released": 12, "ongoing": True},
        ),
        # Followed and nothing else: private (spec, D5), with an issue out
        # this week so the strip has it to leak.
        _comic(
            "Secret Follow",
            is_public=False,
            owned_format=OwnedFormat.NONE,
            following=True,
            source_metadata={
                "publisher": "Boom",
                "issues": [_issue("3", "2026-11-04")],
                "released": 2,
            },
        ),
    ]


async def _add(factory, *rows):
    async with factory() as session:
        session.add_all(rows)
        await seed_row_volumes(session, *rows)
        await session.commit()


def _keys(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from _keys(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from _keys(inner)


async def test_the_comic_models_publish_exactly_these_fields():
    assert set(PublicComicRow.model_fields) == ROW_FIELDS
    assert set(PublicComicStats.model_fields) == STATS_FIELDS
    assert set(PublicComicIssue.model_fields) == ISSUE_FIELDS
    assert set(PublicComicDetail.model_fields) == DETAIL_FIELDS


async def test_the_issue_page_models_publish_exactly_these_fields():
    """The issue and volume pages: no skip, price, store link or private id.
    COMIC_FORBIDDEN holds for every field name, nested models included."""
    assert set(PublicWall.model_fields) == {
        "series_title", "publisher", "issues", "editions",
    }  # fmt: skip
    assert set(PublicWallIssue.model_fields) == {
        "number", "owned", "read", "name", "store_date", "cover_url",
    }  # fmt: skip
    assert set(PublicWallEdition.model_fields) == {
        "slug", "kind", "label", "from_issue", "to_issue", "cover_url",
    }  # fmt: skip
    assert set(PublicNeighbour.model_fields) == {"number", "cover_url", "state"}
    assert set(PublicIssueAlsoIn.model_fields) == {
        "slug", "label", "kind", "line_number", "title_id", "title_slug", "title",
        "same_title",
    }  # fmt: skip
    assert set(PublicIssuePage.model_fields) == {
        "series_id", "series_slug", "series_title", "publisher", "number", "name",
        "store_date", "cover_date", "cover_url", "large_url", "description",
        "state", "owned", "read", "held_single", "also_in", "released",
        "ongoing", "neighbours", "source_url",
    }  # fmt: skip
    assert set(PublicComicIndex.model_fields) == {
        "item_id", "item_slug", "series_title", "kind", "issues", "volumes",
    }  # fmt: skip
    assert set(PublicComicIndexVolume.model_fields) == {
        "slug", "label", "kind", "line_number", "cover_url",
    }  # fmt: skip
    assert set(PublicVolumePage.model_fields) == {
        "title", "volume", "collects", "prev", "next", "source_url", "metron_credit",
    }  # fmt: skip
    assert set(PublicVolumeTitle.model_fields) == {
        "id", "slug", "title", "cover_url", "publisher", "year",
    }  # fmt: skip
    assert set(PublicVolumeBody.model_fields) == {
        "slug", "label", "kind", "line_number", "isbn", "pages", "description",
        "cover_url", "large_url", "owned", "read",
    }  # fmt: skip
    assert set(PublicVolumeCollect.model_fields) == {
        "series_name", "issue_text", "link",
    }  # fmt: skip
    assert set(PublicVolumeLink.model_fields) == {
        "item_id", "item_slug", "from_number", "to_number",
    }  # fmt: skip
    assert set(PublicVolumeNeighbour.model_fields) == {
        "slug", "label", "line_number",
    }  # fmt: skip
    assert set(PublicComicIndexIssue.model_fields) == {"number", "name", "cover_url"}
    for model in (
        PublicComicIndex, PublicComicIndexIssue,
        PublicWall, PublicWallIssue, PublicWallEdition, PublicNeighbour,
        PublicIssueAlsoIn, PublicIssuePage, PublicComicIndexVolume,
        PublicVolumePage, PublicVolumeTitle, PublicVolumeBody,
        PublicVolumeCollect, PublicVolumeLink, PublicVolumeNeighbour,
    ):  # fmt: skip
        assert COMIC_FORBIDDEN.isdisjoint(set(model.model_fields)), model


async def test_the_hero_numbers_and_cards_agree_with_the_rows(sessionmaker_for_test):
    """Spec AC2: Saga owns 59 of 72 (51 and 61-72 missing; a skip is still a
    gap) and reads to 30; Monstress owns all 10, unread."""
    await _add(sessionmaker_for_test, *_shelf())
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/comics")).json()
    stats = body["stats"]
    assert (stats["series"], stats["issues_owned"], stats["missing"]) == (2, 69, 13)
    assert stats["read_percent"] == 43
    assert stats["runs"] == {"complete": 1, "up_to_date": 0, "gaps": 1, "wanted": 1}
    assert stats["publishers"] == [{"publisher": "Image", "count": 2}]
    assert stats["by_status"] == {"active": 2}
    months = stats["added_by_month"]
    assert len(months) == 12
    assert months[-1] == {"month": "2026-11-01", "count": 0}
    assert {"month": "2026-10-01", "count": 2} in months
    assert {"month": "2026-06-01", "count": 1} in months


async def test_rows_carry_the_run_and_a_want_carries_none(sessionmaker_for_test):
    await _add(sessionmaker_for_test, *_shelf())
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/comics")).json()
    rows = {row["title"]: row for row in body["series"]}
    assert set(rows) == {"Saga", "Monstress", "Absolute Batman"}
    # Next issue first: Saga's #74 is dated, the rest by title.
    assert [row["title"] for row in body["series"]] == [
        "Saga",
        "Absolute Batman",
        "Monstress",
    ]
    saga = rows["Saga"]
    assert set(saga) == ROW_FIELDS
    assert (saga["owned"], saga["released"], saga["missing"]) == (59, 72, 13)
    assert saga["run_state"] == "gaps"
    assert sum(s["length"] for s in saga["segments"]) == 72 + 6  # the tail
    assert saga["edition_labels"] == ["Vol. 10"]
    assert saga["next_issue"] == {"number": "74", "store_date": "2026-11-18"}
    assert saga["read"] == 30
    want = rows["Absolute Batman"]
    assert want["wanted"] is True
    assert want["segments"] == []
    assert want["run_state"] is None
    assert want["shelf_format"] == "omnibus"


async def test_a_row_publishes_its_tags_and_not_whether_they_were_edited(
    sessionmaker_for_test,
):
    shelf = _shelf()
    stored = [{"group": "genre", "tag": "sci-fi"}, {"group": "form", "tag": "ongoing"}]
    saga = next(row for row in shelf if row.title == "Saga")
    saga.tags, saga.tags_edited = stored, True
    await _add(sessionmaker_for_test, *shelf)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/comics")).json()
    rows = {row["title"]: row for row in body["series"]}
    assert rows["Saga"]["tags"] == stored
    assert rows["Monstress"]["tags"] == []
    assert "tags_edited" not in rows["Saga"]


async def test_the_weeks_list_public_followed_series_only(sessionmaker_for_test):
    await _add(sessionmaker_for_test, *_shelf())
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/comics")).json()
    weeks = body["this_week"]["weeks"]
    assert [w["start"] for w in weeks][:2] == ["2026-11-04", "2026-11-11"]
    assert [[r["number"] for r in w["rows"]] for w in weeks] == [["73"], [], ["74"], []]
    row = weeks[0]["rows"][0]
    assert set(row) == ISSUE_FIELDS
    assert row["owned_text"] == "1–50, 52–60"
    assert row["released"] == 72


async def test_a_followed_series_with_only_a_cover_month_is_listed_as_later(
    sessionmaker_for_test,
):
    """A cover month and no store date puts the series in `later`, with the
    item's own slug (ComicSeries carries none)."""
    month_only = _comic(
        "Month Only",
        owned_format=OwnedFormat.NONE,
        following=True,
        source_metadata={
            "publisher": "Image",
            "issues": [{**_issue("1", None), "cover_date": "2026-12-01"}],
            "released": 0,
        },
    )
    await _add(sessionmaker_for_test, month_only)
    async with client_for(sessionmaker_for_test) as client:
        res = await client.get("/api/public/comics")
    assert res.status_code == 200
    assert res.json()["this_week"]["later"] == [
        {
            "item_id": str(month_only.id),
            "item_slug": month_only.slug,
            "title": "Month Only",
        }
    ]


async def test_comics_this_week_on_whats_next(sessionmaker_for_test):
    await _add(sessionmaker_for_test, *_shelf())
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/next")).json()
    assert [(r["title"], r["number"]) for r in body["comics_this_week"]] == [
        ("Saga", "73")
    ]
    wants = [r for r in body["wanted"] if r["type"] == "comic"]
    assert [(r["title"], r["shelf_format"]) for r in wants] == [
        ("Absolute Batman", "omnibus")
    ]


async def test_comics_this_week_is_empty_with_nothing_dated_this_week(
    sessionmaker_for_test,
):
    """Spec AC6: the section shows only when an issue is out this week."""
    saga = _saga()
    saga.source_metadata = {
        **saga.source_metadata,  # pyright: ignore[reportGeneralTypeIssues]
        "issues": [_issue("74", "2026-11-18")],
    }
    await _add(sessionmaker_for_test, saga)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/next")).json()
    assert body["comics_this_week"] == []


async def test_the_item_page_carries_the_comic_block(sessionmaker_for_test):
    game = Item(
        id=uuid.uuid4(),
        type=ItemType.GAME,
        title="A Game",
        status=ItemStatus.BACKLOG,
        is_public=True,
    )
    saga = _saga()
    await _add(sessionmaker_for_test, saga, game)
    async with client_for(sessionmaker_for_test) as client:
        comic = (await client.get(f"/api/public/items/{saga.id}")).json()["comic"]
        other = (await client.get(f"/api/public/items/{game.id}")).json()["comic"]
    assert other is None
    assert set(comic) == DETAIL_FIELDS
    assert comic["owned_text"] == "1–50, 52–60"
    assert comic["editions"] == [
        {"kind": "TPB", "label": "Vol. 10", "from_issue": 55, "to_issue": 60}
    ]
    assert comic["as_of"] == "2026-11-05"
    assert comic["issue_count"] == 75
    assert comic["read_to"] == 30
    assert comic["read_next"] == 31
    assert saga.shelf_format is not None
    assert comic["shelf_format"] == saga.shelf_format.value


@pytest.mark.parametrize(
    ("fields", "expected"),
    [
        # Past the singles, into the edition (55–60); 51 is skipped, so
        # missing, and never next.
        ({"read_to": 54}, 55),
        # A gap: read to 50, 51 is not held, so 52.
        ({"read_to": 50}, 52),
        # Everything held is read.
        ({"read_to": 60}, None),
        ({"read_to": 72}, None),
        # Not started: the first held issue.
        ({"read_to": None}, 1),
        ({"read_to": None, "issues_owned": "3–5", "editions": None}, 3),
    ],
)
async def test_read_next_is_the_first_held_issue_past_read_to(
    sessionmaker_for_test, fields, expected
):
    saga = _saga()
    for field, value in fields.items():
        if field == "editions":
            set_editions(saga, value)
        else:
            setattr(saga, field, value)
    await _add(sessionmaker_for_test, saga)
    async with client_for(sessionmaker_for_test) as client:
        row = (await client.get("/api/public/comics")).json()["series"][0]
        comic = (await client.get(f"/api/public/items/{saga.id}")).json()["comic"]
    assert row["read_next"] == comic["read_next"] == expected


async def test_a_private_followed_series_appears_in_no_public_body(
    sessionmaker_for_test,
):
    await _add(sessionmaker_for_test, *_shelf())
    async with client_for(sessionmaker_for_test) as client:
        responses = [
            await client.get(path)
            for path in (
                "/api/public/comics",
                "/api/public/next",
                "/api/public/items",
                "/api/public/stats",
            )
        ]
    # Positive control: Saga's issue out the same week is published.
    assert "Saga" in responses[1].text
    for response in responses:
        assert response.status_code == 200
        assert "Secret Follow" not in response.text
        assert "Boom" not in response.text
    for response in responses[:2]:
        assert COMIC_FORBIDDEN.isdisjoint(set(_keys(response.json())))


async def test_a_skip_changes_no_public_body(sessionmaker_for_test):
    """Skip is a private pull-list answer: skipping #73 leaves the strip, the
    run and the figures as they were."""
    await _add(sessionmaker_for_test, _saga())
    async with client_for(sessionmaker_for_test) as client:
        before = [
            (await client.get(p)).json()
            for p in ("/api/public/comics", "/api/public/next")
        ]
    async with sessionmaker_for_test() as session:
        item = (await session.execute(select(Item))).scalar_one()
        item.issues_skipped = "51, 73"
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        after = [
            (await client.get(p)).json()
            for p in ("/api/public/comics", "/api/public/next")
        ]
    assert before[0] == after[0]
    assert before[1]["comics_this_week"] == after[1]["comics_this_week"]


async def test_an_empty_shelf_is_zeroes_not_an_error(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/public/comics")
    assert response.status_code == 200
    body = response.json()
    assert body["series"] == []
    assert body["stats"]["read_percent"] is None
    assert body["this_week"]["later"] == []
    # Sanity: the clock is frozen, so the weeks start on 4 November.
    assert body["this_week"]["weeks"][0]["start"] == date(2026, 11, 4).isoformat()


async def test_the_series_read_count_follows_the_marks(sessionmaker_for_test):
    """Read is per book (5c): a book read out of order counts, though read_to
    (the unbroken run from #1) says none."""
    from models import ComicIssue

    comic = _comic("Waterworld", issues_owned="1–4", read_to=None)
    await _add(sessionmaker_for_test, comic)
    async with sessionmaker_for_test() as session:
        session.add(ComicIssue(item_id=comic.id, number=3, owned=True, read=True))
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get(f"/api/public/items/{comic.id}")).json()["comic"]
    assert body["read"] == 1 and body["read_to"] is None


async def test_the_shelf_card_counts_read_marks_like_the_series_page(
    sessionmaker_for_test,
):
    from models import ComicIssue

    comic = _comic("Waterworld", issues_owned="1–4", read_to=None)
    await _add(sessionmaker_for_test, comic)
    async with sessionmaker_for_test() as session:
        session.add(ComicIssue(item_id=comic.id, number=3, owned=True, read=True))
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        row = next(
            r
            for r in (await client.get("/api/public/comics")).json()["series"]
            if r["title"] == "Waterworld"
        )
        detail = (await client.get(f"/api/public/items/{comic.id}")).json()["comic"]
    assert row["read"] == detail["read"] == 1


async def _read_all(factory, comic, numbers):
    from models import ComicIssue

    async with factory() as session:
        session.add_all(
            ComicIssue(item_id=comic.id, number=n, owned=True, read=True)
            for n in numbers
        )
        await session.commit()


async def _shown(factory, comic):
    async with client_for(factory) as client:
        row = next(
            r
            for r in (await client.get("/api/public/comics")).json()["series"]
            if r["title"] == comic.title
        )
        page = (await client.get(f"/api/public/items/{comic.id}")).json()
        stats = (await client.get("/api/public/comics")).json()["stats"]
    return row, page, stats


async def test_all_read_on_a_complete_run_shows_finished_everywhere(
    sessionmaker_for_test,
):
    """#277: the row, the series page, its comic block and the status bar agree."""
    comic = _comic(
        "Creepshow",
        status=ItemStatus.BACKLOG,
        issues_owned="1–5",
        source_metadata={"released": 5, "ongoing": False},
    )
    await _add(sessionmaker_for_test, comic)
    await _read_all(sessionmaker_for_test, comic, range(1, 6))
    row, page, stats = await _shown(sessionmaker_for_test, comic)
    assert row["status"] == page["status"] == page["comic"]["status"] == "finished"
    assert row["caught_up"] is False and page["comic"]["caught_up"] is False
    assert stats["by_status"] == {"finished": 1}


async def test_all_read_on_an_ongoing_series_is_caught_up_not_finished(
    sessionmaker_for_test,
):
    comic = _comic(
        "Saga",
        status=ItemStatus.BACKLOG,
        issues_owned="1–3",
        source_metadata={"released": 3, "ongoing": True},
    )
    await _add(sessionmaker_for_test, comic)
    await _read_all(sessionmaker_for_test, comic, range(1, 4))
    row, page, _ = await _shown(sessionmaker_for_test, comic)
    assert row["status"] == page["status"] == "backlog"
    assert row["caught_up"] is True and page["comic"]["caught_up"] is True


async def test_a_partly_read_series_stays_to_read(sessionmaker_for_test):
    comic = _comic(
        "Monstress",
        status=ItemStatus.BACKLOG,
        issues_owned="1–5",
        source_metadata={"released": 5, "ongoing": False},
    )
    await _add(sessionmaker_for_test, comic)
    await _read_all(sessionmaker_for_test, comic, [1, 2])
    row, page, _ = await _shown(sessionmaker_for_test, comic)
    assert row["status"] == page["status"] == "backlog"
    assert row["caught_up"] is False


async def test_a_hand_set_status_is_never_derived_over(sessionmaker_for_test):
    comic = _comic(
        "Paused One",
        status=ItemStatus.PAUSED,
        issues_owned="1–2",
        source_metadata={"released": 2, "ongoing": False},
    )
    await _add(sessionmaker_for_test, comic)
    await _read_all(sessionmaker_for_test, comic, [1, 2])
    row, page, _ = await _shown(sessionmaker_for_test, comic)
    assert row["status"] == page["status"] == "paused"
