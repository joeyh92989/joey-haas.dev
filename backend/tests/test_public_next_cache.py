"""The fingerprint cache in front of GET /api/public/next (#44; spec, D3).

A hit must not rebuild, and every input the body is built from must make
the next request rebuild. The writes go through the real admin routes where
one exists, because the point is that no write path slips past the
fingerprint, bulk statements included.
"""

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public, patch_public
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.middleware.sessions import SessionMiddleware

from models import (
    CatalogueRun,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PhysicalFormat,
    PickAction,
    PickEvent,
    ReasonSource,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
)
from physical_sources.stores import STORES
from public.next_cache import PublicNextCache, next_fingerprint
from public.outputs import load_public_next
from recommendations_routes import RecommendationsDeps
from recommendations_routes import install as install_recommendations
from shelf import items_routes

pytestmark = pytest.mark.asyncio

NOW = datetime(2026, 9, 28, 15, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    """Freeze the public router's clock at NOW; call it to move the clock.

    The same shape as test_public_outputs.py's `clock`.
    """
    frozen = {"now": NOW}

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return frozen["now"].astimezone(tz) if tz else frozen["now"]

    patch_public(monkeypatch, "datetime", FrozenDatetime)

    def move_to(when: datetime) -> None:
        frozen["now"] = when

    return move_to


class CountingBuild:
    """load_public_next, counting its calls."""

    def __init__(self, release: asyncio.Event | None = None) -> None:
        self.calls = 0
        self.release = release

    async def __call__(self, session, now):
        self.calls += 1
        if self.release is not None:
            await self.release.wait()
        return await load_public_next(session, now)


@pytest.fixture
def build(monkeypatch) -> CountingBuild:
    """The route's builder, counted. The route reads the module global at
    call time, so patching it here counts every build the route asks for."""
    counting = CountingBuild()
    patch_public(monkeypatch, "load_public_next", counting)
    return counting


@asynccontextmanager
async def site_for(factory):
    """One app, so one cache, for the whole test: the public router and the
    admin routes whose writes must invalidate it, signed in."""
    app = FastAPI()
    install_public(app, factory)
    app.state.session_factory = factory
    items_routes.install(app, items_routes.ItemsDeps())
    app.state.catalogue_lock = asyncio.Lock()
    install_recommendations(app, RecommendationsDeps(registry={}))

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def _game(title: str, **fields) -> Item:
    base = {
        "id": uuid.uuid4(),
        "type": ItemType.GAME,
        "title": title,
        "status": ItemStatus.BACKLOG,
        "is_public": True,
        "owned_format": OwnedFormat.PHYSICAL,
        "source_metadata": {"genres": ["Roguelike", "Indie"]},
    }
    return Item(**{**base, **fields})


def _radar(title: str, **fields) -> Recommendation:
    base = {
        "id": uuid.uuid4(),
        "kind": RecommendationKind.RADAR,
        "type": ItemType.GAME,
        "title": title,
        "external_source": "igdb",
        "external_id": title.lower().replace(" ", "-"),
        "release_date": NOW.date() + timedelta(days=60),
        "reason": "Out in two months",
        "reason_source": ReasonSource.TEMPLATE,
        "score": 50,
        "batch_id": uuid.uuid4(),
        "generated_at": NOW - timedelta(hours=1),
        "status": RecommendationStatus.PENDING,
        "platform_id": 508,
        "platform": "Nintendo Switch 2",
        "physical_format": PhysicalFormat.GAME_CARD,
        "source_metadata": {"release_precision": "day", "release_source": "registry"},
    }
    return Recommendation(**{**base, **fields})


async def _add(factory, *rows):
    async with factory() as session:
        session.add_all(rows)
        await session.commit()


def _titles(body: dict, key: str) -> list[str]:
    return [row["title"] for row in body[key]]


def _suggested(body: dict) -> list[str]:
    keys = ("buy_now", "preorders", "later", "not_on_cartridge")
    return sorted(title for key in keys for title in _titles(body, key))


@pytest_asyncio.fixture
async def seeded(sessionmaker_for_test):
    """A wanted game, an owned one, a second owned one, and two Radar rows of
    one batch: enough for each invalidation to show in the rebuilt body."""
    wanted = _game("Wanted Game", owned_format=OwnedFormat.NONE)
    owned = _game("Owned Game")
    other = _game("Other Game")
    batch = uuid.uuid4()
    first = _radar("First Cart", batch_id=batch)
    second = _radar("Second Cart", batch_id=batch)
    await _add(sessionmaker_for_test, wanted, owned, other, first, second)
    return {
        "wanted": wanted,
        "owned": owned,
        "other": other,
        "first": first,
        "second": second,
    }


async def _next(client) -> dict:
    response = await client.get("/api/public/next")
    assert response.status_code == 200
    return response.json()


async def _warm(client, build) -> dict:
    """Two requests, one build: the cache is warm before the write under test."""
    body = await _next(client)
    assert await _next(client) == body
    assert build.calls == 1
    return body


async def test_a_second_request_is_served_from_the_cache(
    sessionmaker_for_test, seeded, build
):
    async with site_for(sessionmaker_for_test) as client:
        first = await _next(client)
        second = await _next(client)

    assert build.calls == 1
    assert second == first
    assert _titles(first, "wanted") == ["Wanted Game"]


async def test_a_title_edit_rebuilds(sessionmaker_for_test, seeded, build):
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        edit = await client.patch(
            f"/api/items/{seeded['wanted'].id}", json={"title": "Renamed Game"}
        )
        assert edit.status_code == 200
        body = await _next(client)

    assert build.calls == 2
    assert _titles(body, "wanted") == ["Renamed Game"]


async def test_a_finish_date_edit_rebuilds(sessionmaker_for_test, seeded, build):
    """Tonight's last finish is read from items, so the xmin digest covers it."""
    first = (NOW.date() - timedelta(days=3)).isoformat()
    second = (NOW.date() - timedelta(days=1)).isoformat()
    async with site_for(sessionmaker_for_test) as client:
        item = seeded["owned"].id
        finish = await client.post(
            f"/api/items/{item}/status",
            json={"status": "finished", "today": datetime.now(UTC).date().isoformat()},
        )
        assert finish.status_code == 200
        dated = await client.patch(
            f"/api/items/{item}/playthroughs/1", json={"finished_on": first}
        )
        assert dated.status_code == 200
        before = (await _warm(client, build))["tonight"]["last_finish"]
        edit = await client.patch(
            f"/api/items/{item}/playthroughs/1", json={"finished_on": second}
        )
        assert edit.status_code == 200
        after = (await _next(client))["tonight"]["last_finish"]

    assert build.calls == 2
    assert before["finished_at"] == first
    assert after["finished_at"] == second


async def test_a_journal_day_rebuilds(sessionmaker_for_test, seeded, build):
    """The Continue card's hours, sessions and "last played" are journal rows,
    which touch no item: play_sessions is in the digest on its own."""
    from models import PlaySession

    async with site_for(sessionmaker_for_test) as client:
        item = seeded["owned"].id
        start = await client.post(
            f"/api/items/{item}/status",
            json={"status": "active", "today": datetime.now(UTC).date().isoformat()},
        )
        assert start.status_code == 200
        before = (await _warm(client, build))["tonight"]["continuing"]
        async with sessionmaker_for_test() as session:
            session.add(
                PlaySession(item_id=item, played_on=NOW.date() - timedelta(days=1))
            )
            await session.commit()
        after = (await _next(client))["tonight"]["continuing"]

    assert build.calls == 2
    assert before[0]["sessions"] == 0
    assert after[0]["sessions"] == 1
    assert after[0]["last_played_on"] == (NOW.date() - timedelta(days=1)).isoformat()


async def test_a_start_date_edit_rebuilds(sessionmaker_for_test, seeded, build):
    """`playing_since` is the open run's row, not an item column."""
    earlier = (NOW.date() - timedelta(days=30)).isoformat()
    async with site_for(sessionmaker_for_test) as client:
        item = seeded["owned"].id
        start = await client.post(
            f"/api/items/{item}/status",
            json={"status": "active", "today": datetime.now(UTC).date().isoformat()},
        )
        assert start.status_code == 200
        before = (await _warm(client, build))["tonight"]["continuing"][0]
        edit = await client.patch(
            f"/api/items/{item}/playthroughs/1", json={"started_on": earlier}
        )
        assert edit.status_code == 200
        after = (await _next(client))["tonight"]["continuing"][0]

    assert build.calls == 2
    # The status route dates the start with the real server day (the frozen
    # clock is the public router's); the stale flag is read against NOW.
    assert before["playing_since"] == datetime.now(UTC).date().isoformat()
    assert (after["playing_since"], after["stale"]) == (earlier, True)


async def test_deleting_an_item_rebuilds(sessionmaker_for_test, seeded, build):
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        gone = await client.delete(f"/api/items/{seeded['wanted'].id}")
        assert gone.status_code == 204
        body = await _next(client)

    assert build.calls == 2
    assert body["wanted"] == []


async def test_unpublishing_and_publishing_in_bulk_rebuild(
    sessionmaker_for_test, seeded, build
):
    """The visibility route is one Core UPDATE, not an ORM flush."""
    wanted = str(seeded["wanted"].id)
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        hide = await client.post(
            "/api/items/visibility", json={"ids": [wanted], "is_public": False}
        )
        assert hide.json() == {"updated": 1}
        hidden = await _next(client)
        show = await client.post(
            "/api/items/visibility", json={"ids": [wanted], "is_public": True}
        )
        assert show.json() == {"updated": 1}
        shown = await _next(client)

    assert build.calls == 3
    assert hidden["wanted"] == []
    assert _titles(shown, "wanted") == ["Wanted Game"]


async def test_pinning_moving_the_pin_and_unpinning_rebuild(
    sessionmaker_for_test, seeded, build
):
    """Moving the pin clears the old one with a bulk UPDATE.

    Pinning starts the game, so the pinned game shows as the Continue card
    rather than Up next (Tonight continue); the point here is that each of
    the three writes rebuilds the body.
    """
    owned, other = seeded["owned"].id, seeded["other"].id
    async with site_for(sessionmaker_for_test) as client:
        before = await _warm(client, build)
        assert (await client.post(f"/api/items/{owned}/pin")).status_code == 200
        pinned = await _next(client)
        assert (await client.post(f"/api/items/{other}/pin")).status_code == 200
        moved = await _next(client)
        assert (await client.delete(f"/api/items/{other}/pin")).status_code == 200
        unpinned = await _next(client)

    def in_hand(body: dict) -> list[str]:
        return [card["title"] for card in body["tonight"]["continuing"]]

    assert build.calls == 4
    assert in_hand(before) == []
    assert in_hand(pinned) == ["Owned Game"]
    # The second pin starts that game too; both are in hand, newest first.
    assert in_hand(moved) == ["Other Game", "Owned Game"]
    # Unpinning does not stop a game being played, so the cards stay.
    assert in_hand(unpinned) == ["Other Game", "Owned Game"]
    for body in (before, pinned, moved, unpinned):
        assert body["tonight"]["up_next"] is None


async def test_answering_a_suggestion_rebuilds(sessionmaker_for_test, seeded, build):
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        answer = await client.post(f"/api/recommendations/{seeded['first'].id}/dismiss")
        assert answer.status_code == 200
        await _next(client)

    assert build.calls == 2


async def test_a_new_generation_rebuilds(sessionmaker_for_test, seeded, build):
    async with site_for(sessionmaker_for_test) as client:
        before = await _warm(client, build)
        await _add(sessionmaker_for_test, _radar("Third Cart", generated_at=NOW))
        after = await _next(client)

    assert build.calls == 2
    assert "Third Cart" not in _suggested(before)
    assert "Third Cart" in _suggested(after)


async def test_a_catalogue_run_rebuilds(sessionmaker_for_test, seeded, build):
    async with site_for(sessionmaker_for_test) as client:
        before = await _warm(client, build)
        await _add(
            sessionmaker_for_test,
            *[
                CatalogueRun(
                    source=source,
                    started_at=NOW - timedelta(minutes=5),
                    finished_at=NOW - timedelta(minutes=1),
                    ok=True,
                )
                for source in STORES
            ],
        )
        after = await _next(client)

    assert build.calls == 2
    assert before["generated_at"]["catalogue"] is None
    assert after["generated_at"]["catalogue"] == NOW.date().isoformat()


async def test_the_next_utc_day_rebuilds(sessionmaker_for_test, seeded, build, clock):
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        clock(NOW + timedelta(hours=8))  # 23:00, the same UTC day
        await _next(client)
        clock(NOW + timedelta(hours=10))  # 01:00 the next day
        await _next(client)

    assert build.calls == 2


async def test_creating_a_public_wanted_game_rebuilds(
    sessionmaker_for_test, seeded, build
):
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        created = await client.post(
            "/api/items",
            json={
                "type": "game",
                "title": "Newly Wanted",
                "status": "backlog",
                "is_public": True,
                "owned_format": "none",
            },
        )
        assert created.status_code == 201
        body = await _next(client)

    assert build.calls == 2
    assert sorted(_titles(body, "wanted")) == ["Newly Wanted", "Wanted Game"]


async def test_a_pick_event_written_today_neither_rebuilds_nor_changes_the_body(
    sessionmaker_for_test, seeded, build
):
    """The picks are live and read no shown or skipped event, and a never
    only from before midnight: browsing Play Next today changes nothing."""
    owned = seeded["owned"]
    async with site_for(sessionmaker_for_test) as client:
        before = await _warm(client, build)
        await _add(
            sessionmaker_for_test,
            *(
                PickEvent(item_id=owned.id, action=action, created_at=NOW)
                for action in (PickAction.SHOWN, PickAction.SKIPPED, PickAction.NEVER)
            ),
        )
        after = await _next(client)

    assert build.calls == 1
    assert after == before
    assert "Owned Game" in [pick["title"] for pick in after["tonight"]["picks"]]


async def test_a_write_that_bypasses_updated_at_still_rebuilds(
    sessionmaker_for_test, seeded, build
):
    """onupdate is SQLAlchemy's, not the database's: SQL written by hand
    leaves updated_at alone, and the fingerprint must not depend on it."""
    async with site_for(sessionmaker_for_test) as client:
        await _warm(client, build)
        async with sessionmaker_for_test() as session:
            await session.execute(
                text("UPDATE items SET title = 'Hand Edited' WHERE id = :id"),
                {"id": seeded["wanted"].id},
            )
            await session.commit()
        body = await _next(client)

    assert build.calls == 2
    assert _titles(body, "wanted") == ["Hand Edited"]


async def test_an_earlier_transaction_committing_later_still_rebuilds(
    sessionmaker_for_test, seeded, build
):
    """updated_at is the transaction's start time, so commits can land out
    of order: max(updated_at) would not move when the earlier one commits."""
    async with site_for(sessionmaker_for_test) as client:
        async with sessionmaker_for_test() as slow:
            row = await slow.get(Item, seeded["wanted"].id)
            row.title = "Committed Late"
            await slow.flush()  # updated_at = now(), this transaction's start
            async with sessionmaker_for_test() as quick:
                other = await quick.get(Item, seeded["other"].id)
                other.rating = 9
                await quick.commit()  # a later updated_at, committed first
            await _warm(client, build)
            await slow.commit()
        async with sessionmaker_for_test() as check:
            stamps = dict(
                (await check.execute(select(Item.title, Item.updated_at))).all()
            )
        assert stamps["Committed Late"] < stamps["Other Game"]
        body = await _next(client)

    assert build.calls == 2
    assert _titles(body, "wanted") == ["Committed Late"]


async def test_concurrent_misses_build_once(sessionmaker_for_test, seeded):
    cache = PublicNextCache()
    release = asyncio.Event()
    counting = CountingBuild(release)

    async def request():
        async with sessionmaker_for_test() as session:
            return await cache.get(session, NOW, counting)

    both = asyncio.gather(request(), request())
    await asyncio.sleep(0.2)  # both fingerprints taken, one build waiting
    release.set()
    first, second = await both

    assert counting.calls == 1
    assert first is second


async def test_a_hit_does_not_wait_for_a_build_in_progress(
    sessionmaker_for_test, seeded
):
    """The lock guards the build alone: a request whose fingerprint matches
    the stored body is answered while another request rebuilds."""
    cache = PublicNextCache()
    warm = CountingBuild()
    async with sessionmaker_for_test() as session:
        today = await cache.get(session, NOW, warm)

    release = asyncio.Event()
    slow = CountingBuild(release)

    async def tomorrow():
        async with sessionmaker_for_test() as session:
            return await cache.get(session, NOW + timedelta(days=1), slow)

    rebuilding = asyncio.create_task(tomorrow())
    await asyncio.sleep(0.2)
    assert slow.calls == 1  # holding the lock, waiting on `release`
    async with sessionmaker_for_test() as session:
        hit = await asyncio.wait_for(cache.get(session, NOW, slow), timeout=2)
    release.set()
    await rebuilding

    assert hit is today
    assert slow.calls == 1


async def test_a_failed_build_is_not_cached(sessionmaker_for_test, seeded):
    cache = PublicNextCache()

    async def broken(session, now):
        raise RuntimeError("build failed")

    async with sessionmaker_for_test() as session:
        with pytest.raises(RuntimeError):
            await cache.get(session, NOW, broken)
        counting = CountingBuild()
        await cache.get(session, NOW, counting)

    assert counting.calls == 1


async def test_the_fingerprint_is_unchanged_by_reads(sessionmaker_for_test, seeded):
    async with sessionmaker_for_test() as session:
        before = await next_fingerprint(session, NOW)
        await load_public_next(session, NOW)
        after = await next_fingerprint(session, NOW)

    assert after == before


async def test_a_read_mark_on_an_issue_row_moves_the_fingerprint(
    sessionmaker_for_test, seeded
):
    """Tonight's comic progress counts read marks, so comic_issues is in the
    fingerprint: a mark written with SQL by hand still rebuilds."""
    from models import ComicIssue, ItemType

    async with sessionmaker_for_test() as session:
        comic = Item(
            type=ItemType.COMIC, title="Saga", status=ItemStatus.BACKLOG, is_public=True
        )
        session.add(comic)
        await session.flush()
        session.add(ComicIssue(item_id=comic.id, number=1, owned=True))
        await session.commit()
        before = await next_fingerprint(session, NOW)
    async with sessionmaker_for_test() as session:
        await session.execute(
            text("UPDATE comic_issues SET read = true WHERE number = 1")
        )
        await session.commit()
    async with sessionmaker_for_test() as session:
        after = await next_fingerprint(session, NOW)
    assert before != after


async def test_a_tag_write_moves_the_fingerprint(sessionmaker_for_test, seeded):
    """Tags are on the item row, so a tag written with SQL by hand changes its
    xmin and the fingerprint with it: no second source to join."""
    async with sessionmaker_for_test() as session:
        before = await next_fingerprint(session, NOW)
    async with sessionmaker_for_test() as session:
        await session.execute(
            text(
                'UPDATE items SET tags = \'[{"group": "tone", "tag": "comedy"}]\' '
                "WHERE id = :id"
            ),
            {"id": seeded["wanted"].id},
        )
        await session.commit()
    async with sessionmaker_for_test() as session:
        after = await next_fingerprint(session, NOW)
    assert before != after


async def test_a_volume_or_collects_write_moves_the_fingerprint(
    sessionmaker_for_test, seeded
):
    """Volumes and their collects are public outputs (the volume page and the
    index): both tables are in the fingerprint, SQL by hand included."""
    from models import ComicVolume, ComicVolumeCollect, ItemType

    async with sessionmaker_for_test() as session:
        comic = Item(
            type=ItemType.COMIC, title="Saga", status=ItemStatus.BACKLOG, is_public=True
        )
        session.add(comic)
        await session.flush()
        volume = ComicVolume(
            item_id=comic.id, position=1, slug="vol-1", label="One", kind="trade"
        )
        session.add(volume)
        await session.flush()
        entry = ComicVolumeCollect(
            volume_id=volume.id,
            position=1,
            series_name="Saga",
            issue_text="#1",
            source="typed",
        )
        session.add(entry)
        await session.commit()
        start = await next_fingerprint(session, NOW)
    async with sessionmaker_for_test() as session:
        await session.execute(text("UPDATE comic_volumes SET label = 'Uno'"))
        await session.commit()
    async with sessionmaker_for_test() as session:
        after_volume = await next_fingerprint(session, NOW)
    assert after_volume != start
    async with sessionmaker_for_test() as session:
        await session.execute(
            text("UPDATE comic_volume_collects SET issue_text = '#1-2'")
        )
        await session.commit()
    async with sessionmaker_for_test() as session:
        after_collect = await next_fingerprint(session, NOW)
    assert after_collect != after_volume
    async with sessionmaker_for_test() as session:
        await session.execute(text("DELETE FROM comic_volume_collects"))
        await session.commit()
    async with sessionmaker_for_test() as session:
        assert await next_fingerprint(session, NOW) != after_collect


async def test_a_stale_miss_never_regresses_the_key(monkeypatch):
    """Request A reads K2, a write lands, request B reads K3 and builds; A then
    takes the lock. A must see K3 is current, not rebuild and store K2 (#944)."""
    from public import next_cache as public_next_cache

    database = {"key": "K2"}
    first_read_done = asyncio.Event()
    let_a_go = asyncio.Event()
    reads = {"n": 0}

    async def fingerprint(session, now):
        reads["n"] += 1
        if reads["n"] == 1:  # request A's read, taken before the write
            key = database["key"]
            first_read_done.set()
            await let_a_go.wait()
            return key
        return database["key"]

    monkeypatch.setattr(public_next_cache, "next_fingerprint", fingerprint)
    cache = PublicNextCache()
    builds = []

    async def build(session, now):
        builds.append(database["key"])
        return database["key"]

    no_session = AsyncSession()
    task_a = asyncio.create_task(cache.get(no_session, NOW, build))
    await first_read_done.wait()
    database["key"] = "K3"
    assert await cache.get(no_session, NOW, build) == "K3"
    let_a_go.set()
    await task_a

    assert cache._key == "K3"
    assert builds == ["K3"]
