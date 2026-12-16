"""Characterization (#1108): what the volume-slot allocators produce today.

Two copies exist: the `_free_slug` / `_next_position` closures in
`comics/routes.py` (driven here through the create and move routes) and
`intake.volume_plan._next_slot`. A refactor that unifies them must keep every
value below. Pinned from the current code, not from a spec.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from intake.volume_plan import _next_slot
from models import ComicVolume
from tests.test_comic_issues_sync import PagingComicVine
from tests.test_comic_volume_admin import BASE, create
from tests.test_comic_volume_marks import make, volumes
from tests.test_comics_routes import client_for

pytestmark = pytest.mark.asyncio


async def add(factory, item_id, slug, position) -> uuid.UUID:
    async with factory() as session:
        volume = ComicVolume(
            id=uuid.uuid4(),
            item_id=item_id,
            slug=slug,
            position=position,
            label=slug,
            kind="trade",
        )
        session.add(volume)
        await session.commit()
        return volume.id


async def seed(factory, item_id, *pairs) -> None:
    for slug, position in pairs:
        await add(factory, item_id, slug, position)


async def created(factory, item_id) -> tuple[str, int]:
    async with client_for(factory, PagingComicVine()) as client:
        out = await create(client, item_id)
    return out["slug"], out["position"]


async def slot(factory, item_id) -> tuple[str, int]:
    async with factory() as session:
        return await _next_slot(session, item_id)


# (seeded (slug, position) pairs, expected (slug, position)); the route
# closures and `_next_slot` agree on every row.
CASES = {
    "empty": ([], ("vol-1", 0)),
    "contiguous": ([("vol-1", 0), ("vol-2", 1), ("vol-3", 2)], ("vol-4", 3)),
    "slug_gap": ([("vol-1", 0), ("vol-3", 1)], ("vol-2", 2)),
    "position_gap": ([("vol-1", 0), ("vol-2", 5)], ("vol-3", 6)),
    "non_vol_slugs": ([("ed-1-6", 0), ("custom", 1)], ("vol-1", 2)),
    "non_vol_mixed": ([("ed-1-6", 0), ("vol-1", 1)], ("vol-2", 2)),
    "vol_zero_and_prefix_lookalikes": (
        [("vol-0", 0), ("vol-01", 1), ("Vol-1", 2)],
        ("vol-1", 3),
    ),
}


@pytest.mark.parametrize("name", CASES)
async def test_create_route_allocates_slot(sessionmaker_for_test, name):
    pairs, expected = CASES[name]
    item = await make(sessionmaker_for_test, title="A")
    await seed(sessionmaker_for_test, item, *pairs)
    assert await created(sessionmaker_for_test, item) == expected


@pytest.mark.parametrize("name", CASES)
async def test_next_slot_allocates_slot(sessionmaker_for_test, name):
    pairs, expected = CASES[name]
    item = await make(sessionmaker_for_test, title="A")
    await seed(sessionmaker_for_test, item, *pairs)
    assert await slot(sessionmaker_for_test, item) == expected


async def test_other_titles_volumes_are_ignored(sessionmaker_for_test):
    a = await make(sessionmaker_for_test, title="A")
    b = await make(sessionmaker_for_test, title="B")
    await seed(sessionmaker_for_test, b, ("vol-1", 0), ("vol-2", 9))
    assert await slot(sessionmaker_for_test, a) == ("vol-1", 0)
    assert await created(sessionmaker_for_test, a) == ("vol-1", 0)
    assert await slot(sessionmaker_for_test, b) == ("vol-3", 10)


async def test_slot_is_reused_after_delete(sessionmaker_for_test):
    f = sessionmaker_for_test
    item = await make(f, title="A")
    async with client_for(f, PagingComicVine()) as client:
        one = await create(client, item)
        two = await create(client, item)
        three = await create(client, item)
        assert [(v["slug"], v["position"]) for v in (one, two, three)] == [
            ("vol-1", 0),
            ("vol-2", 1),
            ("vol-3", 2),
        ]
        # The middle slug frees up; the position stays max + 1.
        assert (await client.delete(f"{BASE}/volumes/{two['id']}")).status_code == 200
        again = await create(client, item)
        assert (again["slug"], again["position"]) == ("vol-2", 3)
        # Deleting the last frees its position too: max drops back.
        assert (await client.delete(f"{BASE}/volumes/{again['id']}")).status_code == 200
        assert (await client.delete(f"{BASE}/volumes/{three['id']}")).status_code == 200
        last = await create(client, item)
        assert (last["slug"], last["position"]) == ("vol-2", 1)
    assert await slot(f, item) == ("vol-3", 2)


async def test_move_into_empty_title_keeps_slug_at_position_zero(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    a = await make(f, title="A")
    b = await make(f, title="B")
    await seed(f, a, ("vol-1", 0), ("vol-2", 1))
    moved_id = (await volumes(f, a))[1].id
    async with client_for(f, PagingComicVine()) as client:
        r = await client.post(
            f"{BASE}/volumes/{moved_id}/move", json={"item_id": str(b)}
        )
    out = r.json()
    assert r.status_code == 200, r.text
    assert (out["volume"]["slug"], out["volume"]["position"]) == ("vol-2", 0)
    assert (out["previous_slug"], out["slug_kept"]) == ("vol-2", True)


async def test_move_keeps_free_slug_and_takes_max_plus_one(sessionmaker_for_test):
    f = sessionmaker_for_test
    a = await make(f, title="A")
    b = await make(f, title="B")
    await seed(f, a, ("custom", 0))
    await seed(f, b, ("vol-1", 0), ("vol-3", 7))
    moved_id = (await volumes(f, a))[0].id
    async with client_for(f, PagingComicVine()) as client:
        r = await client.post(
            f"{BASE}/volumes/{moved_id}/move", json={"item_id": str(b)}
        )
    out = r.json()
    assert (out["volume"]["slug"], out["volume"]["position"]) == ("custom", 8)
    assert out["slug_kept"] is True


async def test_move_collision_renames_to_smallest_free_vol_n(sessionmaker_for_test):
    f = sessionmaker_for_test
    a = await make(f, title="A")
    b = await make(f, title="B")
    await seed(f, a, ("vol-3", 0))
    await seed(f, b, ("vol-1", 0), ("vol-3", 1), ("ed-1-2", 4))
    moved_id = (await volumes(f, a))[0].id
    async with client_for(f, PagingComicVine()) as client:
        r = await client.post(
            f"{BASE}/volumes/{moved_id}/move", json={"item_id": str(b)}
        )
    out = r.json()
    assert (out["previous_slug"], out["slug_kept"]) == ("vol-3", False)
    assert (out["volume"]["slug"], out["volume"]["position"]) == ("vol-2", 5)
    async with f() as session:
        slugs = set(
            await session.scalars(
                select(ComicVolume.slug).where(ComicVolume.item_id == a)
            )
        )
    assert slugs == set()
