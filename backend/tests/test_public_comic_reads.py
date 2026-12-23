"""The dated reads in /api/public/comics (#1302): `reads` and
`undated_issues_read`. Public series only, and every number in a row belongs to
that row's series. All titles are invented."""

import uuid
from contextlib import asynccontextmanager
from datetime import date

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public

from models import (
    ComicIssue,
    ComicVolume,
    ComicVolumeCollect,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
)
from public.comic_reads import PublicComicRead
from public.comics import PublicComicsOut
from tests.test_public_comics import COMIC_FORBIDDEN, _keys
from tests.test_public_comics_kind import KIND_FORBIDDEN

pytestmark = pytest.mark.asyncio

DAY_1 = date(2026, 3, 1)
DAY_2 = date(2026, 3, 2)

READ_FIELDS = {
    "kind", "item_id", "item_slug", "title", "numbers", "volume_slug", "label",
    "cover_url", "read_on",
}  # fmt: skip
BODY_FIELDS = {"series", "stats", "this_week", "reads", "undated_issues_read"}
# What no comics body may carry under any key.
BODY_FORBIDDEN = (
    COMIC_FORBIDDEN
    | KIND_FORBIDDEN
    | {"edited", "intake_entry_id", "kind_raw", "tag_attempts", "tags_edited"}
)


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    install_public(app, factory)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def comic(title: str, **fields) -> Item:
    base = {
        "id": uuid.uuid4(),
        "slug": title.lower().replace(" ", "-"),
        "type": ItemType.COMIC,
        "title": title,
        "status": ItemStatus.ACTIVE,
        "is_public": True,
        "owned_format": OwnedFormat.PHYSICAL,
        "issues_owned": "1–9",
        "cover_url": f"https://img.test/{title.replace(' ', '-')}.jpg",
    }
    return Item(**{**base, **fields})


def private(title: str) -> Item:
    return comic(title, is_public=False)


def followed_only(title: str) -> Item:
    return comic(
        title,
        is_public=False,
        owned_format=OwnedFormat.NONE,
        following=True,
        issues_owned=None,
    )


def issues(item: Item, read_on: date | None, *numbers: int, **fields) -> list:
    base = {"owned": True, "read": True, **fields}
    return [
        ComicIssue(item_id=item.id, number=n, read_on=read_on, **base) for n in numbers
    ]


def book(
    item: Item,
    slug: str,
    label: str,
    read_on: date | None,
    *collects: tuple[Item, int, int],
    **fields,
) -> list:
    """A volume of `item` and its linked ranges, which may be another title's."""
    volume = ComicVolume(
        id=uuid.uuid4(),
        item_id=item.id,
        slug=slug,
        label=label,
        kind="trade",
        **{"owned": True, "read": True, "position": 0, **fields},
    )
    volume.read_on = read_on
    return [volume] + [
        ComicVolumeCollect(
            id=uuid.uuid4(),
            volume_id=volume.id,
            position=position,
            source="typed",
            series_name=other.title,
            issue_text=f"#{low}-{high}",
            item_id=other.id,
            from_number=low,
            to_number=high,
        )
        for position, (other, low, high) in enumerate(collects)
    ]


async def seed(factory, items: list[Item], *groups: list) -> None:
    async with factory() as session:
        session.add_all(items)
        await session.flush()
        rows = [row for group in groups for row in group]
        session.add_all(r for r in rows if not isinstance(r, ComicVolumeCollect))
        await session.flush()
        session.add_all(r for r in rows if isinstance(r, ComicVolumeCollect))
        await session.commit()


async def fetch(factory) -> dict:
    async with client_for(factory) as client:
        response = await client.get("/api/public/comics")
    assert response.status_code == 200
    return response.json()


def brief(reads: list[dict]) -> list[tuple]:
    return [(r["read_on"], r["title"], r["kind"], r["numbers"]) for r in reads]


def dated_numbers(reads: list[dict]) -> set[tuple[str, int]]:
    return {(r["item_id"], n) for r in reads for n in r["numbers"]}


async def test_the_body_and_a_read_publish_exactly_these_fields():
    assert set(PublicComicsOut.model_fields) == BODY_FIELDS
    assert set(PublicComicRead.model_fields) == READ_FIELDS


async def test_issue_reads_group_by_series_and_day_newest_first(
    sessionmaker_for_test,
):
    beta, alpha = comic("Beta Tide"), comic("Alpha Kite")
    await seed(
        sessionmaker_for_test,
        [beta, alpha],
        issues(beta, DAY_1, 2, 1),
        issues(beta, DAY_2, 3),
        issues(alpha, DAY_2, 5),
        issues(alpha, DAY_1, 1),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [
        ("2026-03-02", "Alpha Kite", "issues", [5]),
        ("2026-03-02", "Beta Tide", "issues", [3]),
        ("2026-03-01", "Alpha Kite", "issues", [1]),
        ("2026-03-01", "Beta Tide", "issues", [1, 2]),
    ]
    assert body["undated_issues_read"] == 0


async def test_a_read_row_has_exactly_these_keys_and_its_values(
    sessionmaker_for_test,
):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1, cover_url="https://img.test/one.jpg"),
        issues(tide, DAY_1, 2),
    )
    [row] = (await fetch(sessionmaker_for_test))["reads"]
    assert set(row) == READ_FIELDS
    # The highest listed number has no cover of its own, so the series'.
    assert row == {
        "kind": "issues",
        "item_id": str(tide.id),
        "item_slug": "beta-tide",
        "title": "Beta Tide",
        "numbers": [1, 2],
        "volume_slug": None,
        "label": None,
        "cover_url": tide.cover_url,
        "read_on": "2026-03-01",
    }


async def test_an_issues_row_takes_the_highest_listed_cover(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1, cover_url="https://img.test/one.jpg"),
        issues(tide, DAY_1, 2, cover_url="https://img.test/two.jpg"),
    )
    [row] = (await fetch(sessionmaker_for_test))["reads"]
    assert row["cover_url"] == "https://img.test/two.jpg"


async def test_a_run_with_gaps_lists_only_the_numbers_read(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(sessionmaker_for_test, [tide], issues(tide, DAY_1, 1, 2, 3, 5))
    [row] = (await fetch(sessionmaker_for_test))["reads"]
    assert row["numbers"] == [1, 2, 3, 5]


async def test_a_book_takes_its_issues_and_a_book_with_none_is_still_a_row(
    sessionmaker_for_test,
):
    tide, road = comic("Beta Tide"), comic("Cedar Road", issues_owned=None)
    await seed(
        sessionmaker_for_test,
        [tide, road],
        issues(tide, DAY_1, 1, 2, 3),
        book(
            tide,
            "vol-1",
            "Tide One",
            DAY_1,
            (tide, 1, 3),
            cover_url="https://img.test/tide-one.jpg",
        ),
        book(road, "vol-1", "Cedar Road", DAY_2),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert [set(r) for r in reads] == [READ_FIELDS, READ_FIELDS]
    assert brief(reads) == [
        ("2026-03-02", "Cedar Road", "book", []),
        ("2026-03-01", "Beta Tide", "book", [1, 2, 3]),
    ]
    assert (reads[0]["volume_slug"], reads[0]["label"]) == ("vol-1", "Cedar Road")
    assert reads[0]["cover_url"] == road.cover_url
    assert reads[1]["cover_url"] == "https://img.test/tide-one.jpg"


async def test_books_come_before_issues_and_follow_their_line(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 9),
        book(tide, "vol-x", "Tide Extras", DAY_1, position=0),
        book(tide, "vol-b", "Tide Two", DAY_1, line_number=2, position=1),
        book(tide, "vol-a", "Tide One", DAY_1, line_number=1, position=2),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert [(r["kind"], r["volume_slug"]) for r in reads] == [
        ("book", "vol-a"),
        ("book", "vol-b"),
        ("book", "vol-x"),
        ("issues", None),
    ]


async def test_an_issue_two_books_share_is_listed_once(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1, 2, 3),
        book(tide, "vol-2", "Tide Two", DAY_1, (tide, 2, 3), line_number=2),
        book(tide, "vol-1", "Tide One", DAY_1, (tide, 1, 2), line_number=1),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert [(r["label"], r["numbers"]) for r in reads] == [
        ("Tide One", [1, 2]),
        ("Tide Two", [3]),
    ]


async def test_an_issue_dated_apart_from_its_book_gets_its_own_row(
    sessionmaker_for_test,
):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1),
        issues(tide, DAY_2, 2),
        issues(tide, None, 3),
        book(tide, "vol-1", "Tide One", DAY_1, (tide, 1, 3)),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [
        ("2026-03-02", "Beta Tide", "issues", [2]),
        ("2026-03-01", "Beta Tide", "book", [1]),
    ]
    assert body["undated_issues_read"] == 1


async def test_an_undated_book_gives_no_row(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, None, 1, 2),
        book(tide, "vol-1", "Tide One", None, (tide, 1, 2)),
    )
    body = await fetch(sessionmaker_for_test)
    assert body["reads"] == []
    assert body["undated_issues_read"] == 2
    assert body["stats"]["issues_read"] == 2


async def test_a_book_not_owned_is_never_published(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1),
        book(tide, "borrowed-slug", "Borrowed Label", DAY_1, (tide, 1, 1), owned=False),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [("2026-03-01", "Beta Tide", "issues", [1])]
    text = str(body)
    assert "borrowed-slug" not in text and "Borrowed Label" not in text


async def test_an_issue_read_but_not_owned_is_neither_listed_nor_counted(
    sessionmaker_for_test,
):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1),
        issues(tide, DAY_1, 2, owned=False),
        issues(tide, None, 3, owned=False),
        book(tide, "vol-1", "Tide One", DAY_1, (tide, 2, 3)),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [
        ("2026-03-01", "Beta Tide", "book", []),
        ("2026-03-01", "Beta Tide", "issues", [1]),
    ]
    assert body["undated_issues_read"] == 0


async def test_two_series_with_one_title_come_in_id_order(sessionmaker_for_test):
    first = comic("Beta Tide", id=uuid.UUID(int=1), slug="beta-tide-one")
    second = comic("Beta Tide", id=uuid.UUID(int=2), slug="beta-tide-two")
    await seed(
        sessionmaker_for_test,
        [second, first],
        issues(second, DAY_1, 2),
        issues(first, DAY_1, 1),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert [r["item_slug"] for r in reads] == ["beta-tide-one", "beta-tide-two"]


@pytest.mark.parametrize("line_number", [1, None])
async def test_books_at_one_place_in_the_line_come_by_position_then_slug(
    sessionmaker_for_test, line_number
):
    tide = comic("Beta Tide")
    place = {"line_number": line_number}
    await seed(
        sessionmaker_for_test,
        [tide],
        book(tide, "vol-c", "Tide C", DAY_1, position=2, **place),
        book(tide, "vol-b", "Tide B", DAY_1, position=1, **place),
        book(tide, "vol-a", "Tide A", DAY_1, position=2, **place),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert [r["volume_slug"] for r in reads] == ["vol-b", "vol-a", "vol-c"]


async def test_dated_and_undated_add_up_to_issues_read(sessionmaker_for_test):
    tide, kite = comic("Beta Tide"), comic("Alpha Kite")
    await seed(
        sessionmaker_for_test,
        [tide, kite],
        issues(tide, DAY_1, 1, 2),
        issues(tide, None, 3),
        issues(tide, None, 4, read=False),
        issues(kite, DAY_2, 1),
        issues(kite, None, 2, 3),
        book(tide, "vol-1", "Tide One", DAY_1, (tide, 1, 4)),
    )
    body = await fetch(sessionmaker_for_test)
    assert body["undated_issues_read"] == 3
    assert body["stats"]["issues_read"] == 6
    assert len(dated_numbers(body["reads"])) == 3
    rows = {r["title"]: r for r in body["series"]}
    assert (rows["Beta Tide"]["read"], rows["Alpha Kite"]["read"]) == (3, 3)


@pytest.mark.parametrize("hidden", [private, followed_only])
async def test_a_series_that_is_not_public_is_neither_listed_nor_counted(
    sessionmaker_for_test, hidden
):
    tide, secret = comic("Beta Tide"), hidden("Hidden Lantern")
    await seed(
        sessionmaker_for_test,
        [tide, secret],
        issues(tide, DAY_1, 1),
        issues(tide, None, 2),
        issues(secret, DAY_2, 1, 2, cover_url="https://img.test/hidden-issue.jpg"),
        issues(secret, None, 3),
        book(secret, "hidden-slug", "Hidden Omnibus", DAY_2, (secret, 1, 2)),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [("2026-03-01", "Beta Tide", "issues", [1])]
    assert body["undated_issues_read"] == 1
    text = str(body)
    for leak in (
        "Hidden Lantern",
        str(secret.id),
        "hidden-lantern",
        "Hidden Omnibus",
        "hidden-slug",
        "hidden-issue",
    ):
        assert leak not in text


async def test_a_private_book_of_public_issues_leaks_nothing_of_its_title(
    sessionmaker_for_test,
):
    tide, secret = comic("Beta Tide"), private("Hidden Lantern")
    await seed(
        sessionmaker_for_test,
        [tide, secret],
        issues(tide, DAY_1, 1, 2),
        book(secret, "hidden-slug", "Hidden Omnibus", DAY_1, (tide, 1, 2)),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [("2026-03-01", "Beta Tide", "issues", [1, 2])]
    text = str(body)
    for leak in ("Hidden", str(secret.id), "hidden-"):
        assert leak not in text


async def test_a_public_book_never_names_a_private_series_issues(
    sessionmaker_for_test,
):
    tide, secret = comic("Beta Tide"), private("Hidden Lantern")
    await seed(
        sessionmaker_for_test,
        [tide, secret],
        issues(tide, DAY_1, 1),
        issues(secret, DAY_1, 7, 8),
        issues(secret, None, 9),
        book(tide, "vol-1", "Tide One", DAY_1, (tide, 1, 1), (secret, 7, 9)),
    )
    body = await fetch(sessionmaker_for_test)
    assert brief(body["reads"]) == [("2026-03-01", "Beta Tide", "book", [1])]
    assert body["undated_issues_read"] == 0
    assert "Hidden Lantern" not in str(body) and str(secret.id) not in str(body)


async def test_a_public_book_never_takes_another_public_series_issues(
    sessionmaker_for_test,
):
    tide, kite = comic("Beta Tide"), comic("Alpha Kite")
    await seed(
        sessionmaker_for_test,
        [tide, kite],
        issues(kite, DAY_1, 4),
        book(tide, "vol-1", "Tide One", DAY_1, (kite, 4, 4)),
    )
    reads = (await fetch(sessionmaker_for_test))["reads"]
    assert brief(reads) == [
        ("2026-03-01", "Alpha Kite", "issues", [4]),
        ("2026-03-01", "Beta Tide", "book", []),
    ]


async def test_an_empty_shelf_has_no_reads(sessionmaker_for_test):
    body = await fetch(sessionmaker_for_test)
    assert body["reads"] == []
    assert body["undated_issues_read"] == 0


async def test_the_body_still_carries_no_private_key(sessionmaker_for_test):
    tide = comic("Beta Tide")
    await seed(
        sessionmaker_for_test,
        [tide],
        issues(tide, DAY_1, 1),
        book(tide, "vol-1", "Tide One", DAY_2),
    )
    body = await fetch(sessionmaker_for_test)
    assert set(body) == BODY_FIELDS
    assert {r["kind"] for r in body["reads"]} == {"issues", "book"}
    assert BODY_FORBIDDEN.isdisjoint(set(_keys(body)))
