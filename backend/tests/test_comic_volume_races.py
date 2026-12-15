"""PATCH /volumes/{id} re-checks its lock set after locking (#945), and the
volume routes answer 404, not 500, when the parent title is gone (#946)."""

from __future__ import annotations

import pytest
from sqlalchemy import select, update

from models import ComicIssue, ComicVolume, ComicVolumeCollect, Item
from tests.test_comic_volume_marks import add_volume, make
from tests.test_comics_routes import FakeComicVine, client_for

pytestmark = pytest.mark.asyncio


class AfterPeek:
    """A session factory whose sessions run `action` once, right after the
    route's first read of `entity`: the window the race needs (the unlocked
    ComicVolume peek, or the first item lock)."""

    def __init__(self, factory, action, entity: type = ComicVolume):
        self.factory = factory
        self.action = action
        self.entity = entity
        self.fired = False

    def __call__(self):
        session = self.factory()
        real_get = session.get

        async def get(entity, ident, *args, **kwargs):
            found = await real_get(entity, ident, *args, **kwargs)
            if entity is self.entity and not self.fired:
                self.fired = True
                await self.action()
            return found

        session.get = get
        return session


async def test_mark_volume_409s_when_the_volume_moves_after_the_peek(
    sessionmaker_for_test,
):
    first = await make(sessionmaker_for_test, title="First")
    second = await make(sessionmaker_for_test, title="Second")
    volume_id = await add_volume(sessionmaker_for_test, first)

    async def move():
        async with sessionmaker_for_test() as session:
            await session.execute(
                update(ComicVolume)
                .where(ComicVolume.id == volume_id)
                .values(item_id=second)
            )
            await session.commit()

    racy = AfterPeek(sessionmaker_for_test, move)
    async with client_for(racy, FakeComicVine()) as client:
        response = await client.patch(
            f"/api/comics/volumes/{volume_id}", json={"read": True}
        )
    assert response.status_code == 409
    async with sessionmaker_for_test() as session:
        volume = await session.get(ComicVolume, volume_id)
        assert volume.read is False


async def test_mark_volume_409s_when_a_link_is_added_after_the_peek(
    sessionmaker_for_test,
):
    first = await make(sessionmaker_for_test, title="First", issues_owned="1")
    second = await make(sessionmaker_for_test, title="Second", issues_owned="1")
    volume_id = await add_volume(sessionmaker_for_test, first)

    async def link():
        async with sessionmaker_for_test() as session:
            session.add(
                ComicVolumeCollect(
                    volume_id=volume_id,
                    position=0,
                    series_name="x",
                    issue_text="as written",
                    source="typed",
                    item_id=second,
                    from_number=1,
                    to_number=2,
                )
            )
            await session.commit()

    racy = AfterPeek(sessionmaker_for_test, link, Item)
    async with client_for(racy, FakeComicVine()) as client:
        response = await client.patch(
            f"/api/comics/volumes/{volume_id}", json={"read": True}
        )
    assert response.status_code == 409
    async with sessionmaker_for_test() as session:
        marks = await session.scalars(
            select(ComicIssue.read).where(ComicIssue.item_id == second)
        )
        assert not any(marks)


class NoTitle:
    """A session factory whose sessions find no Item: the title was deleted
    after the route read the volume."""

    def __init__(self, factory):
        self.factory = factory

    def __call__(self):
        session = self.factory()
        real_get = session.get

        async def get(entity, ident, *args, **kwargs):
            if entity is Item:
                return None
            return await real_get(entity, ident, *args, **kwargs)

        session.get = get
        return session


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "", None),
        ("get", "/delete-preview", None),
        ("post", "/contents/parse", {"note": "Reprints Saga #1"}),
    ],
)
async def test_volume_routes_404_when_the_title_is_gone(
    sessionmaker_for_test, method, path, body
):
    item_id = await make(sessionmaker_for_test)
    volume_id = await add_volume(sessionmaker_for_test, item_id)
    async with client_for(NoTitle(sessionmaker_for_test), FakeComicVine()) as client:
        response = await client.request(
            method.upper(), f"/api/comics/volumes/{volume_id}{path}", json=body
        )
    assert response.status_code == 404, response.text
