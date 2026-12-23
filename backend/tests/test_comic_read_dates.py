"""#1301: the date an issue is read, written by comics.store.sync_marks."""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from sqlalchemy import delete, select

from comics.domain import VolumeHold, read_dates
from comics.issues import upsert_issues
from comics.store import load_holds, sync_marks
from models import ComicIssue, ComicVolume, ComicVolumeCollect, Item, ItemType
from sources.comicvine import CvIssue
from tests.test_comic_volume_marks import add_volume, make

pytestmark = pytest.mark.asyncio

D1 = date(2026, 3, 1)
D2 = date(2026, 4, 2)
D3 = date(2026, 5, 3)
TITLE = "Lantern Orchard"


async def sync(factory, item_id, *, edit=None, **kwargs):
    async with factory() as session:
        item = await session.get(Item, item_id)
        for field, value in (edit or {}).items():
            setattr(item, field, value)
        result = await sync_marks(session, item, **kwargs)
        await session.commit()
        return result


async def dates(factory, item_id) -> dict[int, tuple[bool, date | None]]:
    async with factory() as session:
        rows = await session.scalars(
            select(ComicIssue)
            .where(ComicIssue.item_id == item_id)
            .order_by(ComicIssue.number)
        )
        return {r.number: (r.read, r.read_on) for r in rows}


async def book(factory, item_id, slug="vol-1", links=(), read_on=None, **kwargs):
    """A volume; dated when `read_on` is given (it is then read)."""
    volume_id = await add_volume(
        factory,
        item_id,
        slug,
        links,
        read=kwargs.pop("read", read_on is not None),
        **kwargs,
    )
    await edit_volume(factory, volume_id, read_on=read_on)
    return volume_id


async def edit_volume(factory, volume_id, **changes):
    async with factory() as session:
        volume = await session.get(ComicVolume, volume_id)
        for field, value in changes.items():
            setattr(volume, field, value)
        await session.commit()


async def volume_date(factory, volume_id):
    async with factory() as session:
        return (await session.get(ComicVolume, volume_id)).read_on


def _cv(cv_id, number):
    return CvIssue(
        cv_id=cv_id,
        number=number,
        name=f"#{number}",
        store_date=None,
        cover_date=None,
        cover_url=None,
        large_url=None,
        description=[],
    )


async def test_a_new_stub_read_in_this_call_takes_the_day(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE)
    result = await sync(
        sessionmaker_for_test,
        item_id,
        edit={"issues_owned": "1-2"},
        reads={1},
        new_read_on=D1,
    )
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (False, None),
    }
    assert (result.dated, result.newly_read, result.newly_owned) == (
        (1,),
        (1,),
        (1, 2),
    )
    assert result.cleared == {}


async def test_an_existing_row_marked_read_takes_the_day_once(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    async with sessionmaker_for_test() as session:
        await upsert_issues(session, item_id, [_cv(10, 1)], D1)
        await session.commit()
    first = await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D1)
    assert (first.dated, first.newly_read, first.newly_owned) == ((1, 2), (1, 2), ())
    again = await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D2)
    assert (again.dated, again.newly_read, again.rows_changed) == ((), (), 0)
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (True, D1),
    }


@pytest.mark.parametrize("kwargs", [{}, {"new_read_on": None}])
async def test_no_book_and_no_day_gives_no_date(sessionmaker_for_test, kwargs):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1")
    result = await sync(sessionmaker_for_test, item_id, reads={1}, **kwargs)
    assert await dates(sessionmaker_for_test, item_id) == {1: (True, None)}
    assert (result.dated, result.newly_read) == ((), (1,))


async def test_raising_read_to_gives_no_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    await sync(sessionmaker_for_test, item_id, edit={"read_to": 2}, from_read_to=True)
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, None),
        2: (True, None),
    }


async def test_lowering_read_to_clears_the_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D1)
    result = await sync(
        sessionmaker_for_test, item_id, edit={"read_to": 1}, from_read_to=True
    )
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (False, None),
    }
    assert result.cleared == {2: D1}


async def test_linked_issues_take_the_earliest_covering_book_date(
    sessionmaker_for_test,
):
    item_id = await make(sessionmaker_for_test, TITLE)
    later = await book(
        sessionmaker_for_test, item_id, "vol-1", read_on=D2
    )  # read before it links anything
    await book(sessionmaker_for_test, item_id, "vol-2", [(item_id, 2, 3)], D1)
    await book(sessionmaker_for_test, item_id, "vol-3", [(item_id, 4, 4)], read=True)
    async with sessionmaker_for_test() as session:
        session.add(
            ComicVolumeCollect(
                volume_id=later,
                position=0,
                series_name="x",
                issue_text="as written",
                source="typed",
                item_id=item_id,
                from_number=1,
                to_number=2,
            )
        )
        await session.commit()
    result = await sync(sessionmaker_for_test, item_id)
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D2),
        2: (True, D1),
        3: (True, D1),
        4: (True, None),
    }
    assert result.dated == (1, 2, 3)


@pytest.mark.parametrize(("given", "want"), [(None, None), (D3, D3)])
async def test_a_given_day_wins_over_the_books(sessionmaker_for_test, given, want):
    item_id = await make(sessionmaker_for_test, TITLE)
    await book(sessionmaker_for_test, item_id, links=[(item_id, 1, 1)], read_on=D1)
    await sync(sessionmaker_for_test, item_id, new_read_on=given)
    assert await dates(sessionmaker_for_test, item_id) == {1: (True, want)}


async def test_an_already_read_issue_takes_no_book_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1")
    await sync(sessionmaker_for_test, item_id, reads={1})
    await book(sessionmaker_for_test, item_id, links=[(item_id, 1, 1)], read_on=D1)
    await sync(sessionmaker_for_test, item_id, new_read_on=D2)
    assert await dates(sessionmaker_for_test, item_id) == {1: (True, None)}


async def test_restore_overrides_newly_read_and_ignores_unread(
    sessionmaker_for_test,
):
    item_id = await make(sessionmaker_for_test, TITLE)
    await sync(
        sessionmaker_for_test,
        item_id,
        edit={"issues_owned": "1-3"},
        reads={1, 2},
        new_read_on=D1,
        restore={1: D2, 2: None, 3: D2, 9: D2},
    )
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D2),
        2: (True, None),
        3: (False, None),
    }


async def test_restore_fills_or_clears_but_never_replaces_a_date(
    sessionmaker_for_test,
):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-3")
    await sync(
        sessionmaker_for_test,
        item_id,
        reads={1, 2, 3},
        new_read_on=D1,
        restore={3: None},
    )
    result = await sync(sessionmaker_for_test, item_id, restore={1: D2, 2: None, 3: D3})
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (True, None),
        3: (True, D3),
    }
    assert result.cleared == {2: D1}
    assert (result.dated, result.newly_read, result.rows_changed) == ((3,), (), 0)


async def test_unmarking_reports_the_cleared_dates_and_restore_brings_them_back(
    sessionmaker_for_test,
):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D1)
    undone = await sync(sessionmaker_for_test, item_id, reads=set())
    assert undone.cleared == {1: D1, 2: D1}
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (False, None),
        2: (False, None),
    }
    await sync(
        sessionmaker_for_test,
        item_id,
        reads={1, 2},
        new_read_on=D2,
        restore=undone.cleared,
    )
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (True, D1),
    }


async def test_a_deleted_stub_reports_its_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1")
    await sync(sessionmaker_for_test, item_id, reads={1}, new_read_on=D1)
    result = await sync(sessionmaker_for_test, item_id, edit={"issues_owned": None})
    assert await dates(sessionmaker_for_test, item_id) == {}
    assert (result.cleared, result.stubs_removed) == ({1: D1}, 1)


@pytest.mark.parametrize("how", ["disown", "unlink", "remove"])
async def test_a_book_that_stops_holding_issues_clears_their_dates(
    sessionmaker_for_test, how
):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1")
    volume_id = await book(
        sessionmaker_for_test, item_id, links=[(item_id, 1, 3)], read_on=D1
    )
    await sync(sessionmaker_for_test, item_id, reads={1, 2, 3})
    async with sessionmaker_for_test() as session:
        if how == "disown":
            (await session.get(ComicVolume, volume_id)).owned = False
        elif how == "unlink":
            await session.execute(
                delete(ComicVolumeCollect).where(
                    ComicVolumeCollect.volume_id == volume_id
                )
            )
        else:
            await session.delete(await session.get(ComicVolume, volume_id))
        await session.commit()
    result = await sync(sessionmaker_for_test, item_id)
    # #1 is also a single of its own: it stays read, with its date.
    assert await dates(sessionmaker_for_test, item_id) == {1: (True, D1)}
    assert result.cleared == {2: D1, 3: D1}
    if how != "remove":
        assert await volume_date(sessionmaker_for_test, volume_id) == D1


async def test_an_item_retyped_away_from_comic_clears_the_dates(
    sessionmaker_for_test,
):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    async with sessionmaker_for_test() as session:
        await upsert_issues(session, item_id, [_cv(10, 1)], D1)
        await session.commit()
    await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D1)
    result = await sync(sessionmaker_for_test, item_id, edit={"type": ItemType.GAME})
    assert await dates(sessionmaker_for_test, item_id) == {1: (False, None)}
    assert result.cleared == {1: D1, 2: D1}


async def test_a_comic_vine_resync_keeps_the_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE, issues_owned="1-2")
    await sync(sessionmaker_for_test, item_id, reads={1, 2}, new_read_on=D1)
    async with sessionmaker_for_test() as session:
        # fills the stubs, then refreshes the filled rows
        for _ in range(2):
            await upsert_issues(session, item_id, [_cv(10, 1), _cv(11, 2)], D2)
            await session.commit()
    await sync(sessionmaker_for_test, item_id)
    assert await dates(sessionmaker_for_test, item_id) == {
        1: (True, D1),
        2: (True, D1),
    }


async def test_unreading_a_book_clears_its_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE)
    volume_id = await book(sessionmaker_for_test, item_id, read_on=D1)
    await edit_volume(sessionmaker_for_test, volume_id, read=False)
    assert await volume_date(sessionmaker_for_test, volume_id) is None


async def test_the_holds_carry_the_books_date(sessionmaker_for_test):
    item_id = await make(sessionmaker_for_test, TITLE)
    await book(sessionmaker_for_test, item_id, links=[(item_id, 1, 2)], read_on=D1)
    async with sessionmaker_for_test() as session:
        (hold,) = await load_holds(session, item_id)
    assert hold.read_on == D1


async def test_read_dates_takes_read_owned_holds_only():
    def hold(owned=True, read=True, read_on: date | None = D1, ranges=((1, 2),)):
        return VolumeHold(
            uuid.uuid4(), "v", "Book", owned, read, True, ranges, read_on=read_on
        )

    holds = [
        hold(read_on=D2),
        hold(ranges=((2, 3),)),
        hold(owned=False, ranges=((4, 4),)),
        hold(read=False, ranges=((5, 5),)),
        hold(read_on=None, ranges=((6, 6),)),
    ]
    assert read_dates(holds) == {1: D2, 2: D1, 3: D1}
