"""The item routes on a film linked to the watch log (#1061): its rating,
status control and playthrough edits go through watch_log, so the log and the
disc's runs stay in step; an unlinked film and a game are untouched."""

import uuid
from contextlib import asynccontextmanager
from datetime import date

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from models import Item, ItemStatus, ItemType, Watch, WatchTitle
from shelf import items_routes
from shelf import playthroughs as playthroughs

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 14)


@pytest.fixture(autouse=True)
def _frozen_today(monkeypatch):
    monkeypatch.setattr(playthroughs, "server_today", lambda: TODAY)


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    app.state.session_factory = factory
    items_routes.install(app, items_routes.ItemsDeps())

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def _film(
    factory,
    *,
    linked=True,
    item_type=ItemType.MOVIE,
    item_public=False,
    title_public=True,
):
    async with factory() as session:
        item = Item(
            type=item_type,
            title="Dune",
            status=ItemStatus.BACKLOG,
            is_public=item_public,
        )
        session.add(item)
        await session.flush()
        title = WatchTitle(
            media_type="movie",
            tmdb_id=438631,
            title="Dune",
            item_id=item.id if linked else None,
            is_public=title_public,
        )
        session.add(title)
        await session.commit()
        return item.id, title.id


async def _state(factory, title_id: uuid.UUID):
    async with factory() as session:
        title = await session.get(WatchTitle, title_id)
        watches = list(
            (
                await session.execute(
                    select(Watch)
                    .where(Watch.title_id == title_id)
                    .order_by(Watch.watched_on)
                )
            ).scalars()
        )
        return title, watches


async def test_patch_rating_on_a_linked_film_writes_the_title(sessionmaker_for_test):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.patch(f"/api/items/{item_id}", json={"rating": 8})
    assert response.status_code == 200, response.text
    assert response.json()["rating"] == 8
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.rating == 8


async def test_patch_rating_on_an_unlinked_film_leaves_the_title(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test, linked=False)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.patch(f"/api/items/{item_id}", json={"rating": 6})
    assert response.status_code == 200
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.rating is None


async def test_the_status_control_logs_a_finish(sessionmaker_for_test):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/items/{item_id}/status",
            json={"status": "finished", "today": TODAY.isoformat()},
        )
    assert response.status_code == 200, response.text
    assert response.json()["times_completed"] == 1
    _, [watch] = await _state(sessionmaker_for_test, title_id)
    assert (watch.watched_on, watch.where_watched) == (TODAY, "disc")
    assert watch.playthrough_id is not None


async def test_the_status_control_on_an_unlinked_film_logs_nothing(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test, linked=False)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/items/{item_id}/status",
            json={"status": "finished", "today": TODAY.isoformat()},
        )
    assert response.status_code == 200
    _, watches = await _state(sessionmaker_for_test, title_id)
    assert watches == []


async def test_playthrough_edits_keep_the_watch_in_step(sessionmaker_for_test):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        added = await client.post(
            f"/api/items/{item_id}/playthroughs",
            json={"started_on": "2026-11-01", "finished_on": "2026-11-03"},
        )
        assert added.status_code == 201, added.text
        _, [watch] = await _state(sessionmaker_for_test, title_id)
        assert watch.watched_on == date(2026, 11, 3)

        edited = await client.patch(
            f"/api/items/{item_id}/playthroughs/1",
            json={"finished_on": "2026-11-05"},
        )
        assert edited.status_code == 200, edited.text
        _, [watch] = await _state(sessionmaker_for_test, title_id)
        assert watch.watched_on == date(2026, 11, 5)

        deleted = await client.delete(f"/api/items/{item_id}/playthroughs/1")
        assert deleted.status_code == 200, deleted.text
    _, watches = await _state(sessionmaker_for_test, title_id)
    assert watches == []


async def test_a_refused_edit_is_still_a_422(sessionmaker_for_test):
    item_id, _ = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/items/{item_id}/playthroughs",
            json={"started_on": "2026-11-05", "finished_on": "2026-11-01"},
        )
    assert response.status_code == 422


async def test_a_game_takes_the_routes_as_before(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        game = Item(
            type=ItemType.GAME,
            title="Hades",
            status=ItemStatus.BACKLOG,
            is_public=False,
        )
        session.add(game)
        await session.commit()
        game_id = game.id
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/items/{game_id}/status",
            json={"status": "finished", "today": TODAY.isoformat()},
        )
    assert response.status_code == 200
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(Watch.id)) is None


async def test_deleting_the_disc_keeps_its_watches(sessionmaker_for_test):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/items/{item_id}/status",
            json={"status": "finished", "today": TODAY.isoformat()},
        )
        response = await client.delete(f"/api/items/{item_id}")
    assert response.status_code == 204, response.text
    title, [watch] = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert watch.playthrough_id is None
    assert watch.watched_on == TODAY


async def test_retyping_a_linked_film_unlinks_its_title(sessionmaker_for_test):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/items/{item_id}/status",
            json={"status": "finished", "today": TODAY.isoformat()},
        )
        response = await client.patch(f"/api/items/{item_id}", json={"type": "game"})
    assert response.status_code == 200, response.text
    title, [watch] = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert watch.watched_on == TODAY
    assert watch.playthrough_id is None


async def test_a_rating_with_a_colliding_relink_is_still_a_409(sessionmaker_for_test):
    item_id, _ = await _film(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        other = Item(
            type=ItemType.MOVIE,
            title="Arrival",
            status=ItemStatus.BACKLOG,
            external_source="tmdb",
            external_id="329865",
        )
        session.add(other)
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        response = await client.patch(
            f"/api/items/{item_id}",
            json={"rating": 7, "external_source": "tmdb", "external_id": "329865"},
        )
    assert response.status_code == 409, response.text


# --- #1153: a private film stays private when its item goes. ----------------


async def _public_titles(factory) -> list[str]:
    from public import create_public_router

    app = FastAPI()
    app.include_router(create_public_router(factory))
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        body = (await client.get("/api/public/watched")).json()
    return [e["title"] for e in body["entries"]]


async def _finish(client, item_id):
    await client.post(
        f"/api/items/{item_id}/status",
        json={"status": "finished", "today": TODAY.isoformat()},
    )


async def test_deleting_a_private_disc_leaves_its_title_private(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        assert await _public_titles(sessionmaker_for_test) == []
        response = await client.delete(f"/api/items/{item_id}")
    assert response.status_code == 204, response.text
    title, [_watch] = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert title.is_public is False
    assert await _public_titles(sessionmaker_for_test) == []


async def test_bulk_deleting_a_private_disc_leaves_its_title_private(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        response = await client.post(
            "/api/items/bulk-delete", json={"ids": [str(item_id)]}
        )
    assert response.status_code == 200, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert title.is_public is False
    assert await _public_titles(sessionmaker_for_test) == []


async def test_redo_of_a_private_disc_leaves_its_title_private(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        response = await client.post(f"/api/items/{item_id}/redo")
    assert response.status_code == 200, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert title.is_public is False
    assert await _public_titles(sessionmaker_for_test) == []


async def test_deleting_a_public_disc_leaves_a_public_title_public(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test, item_public=True)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        assert await _public_titles(sessionmaker_for_test) == ["Dune"]
        response = await client.delete(f"/api/items/{item_id}")
    assert response.status_code == 204, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.is_public is True
    assert await _public_titles(sessionmaker_for_test) == ["Dune"]


async def test_retyping_a_private_disc_leaves_its_title_private(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        response = await client.patch(f"/api/items/{item_id}", json={"type": "game"})
    assert response.status_code == 200, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert title.is_public is False
    assert await _public_titles(sessionmaker_for_test) == []


async def test_retyping_a_public_disc_leaves_a_public_title_public(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test, item_public=True)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        response = await client.patch(f"/api/items/{item_id}", json={"type": "game"})
    assert response.status_code == 200, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.is_public is True
    assert await _public_titles(sessionmaker_for_test) == ["Dune"]


async def test_retyping_and_hiding_a_public_disc_in_one_patch_hides_its_title(
    sessionmaker_for_test,
):
    item_id, title_id = await _film(sessionmaker_for_test, item_public=True)
    async with client_for(sessionmaker_for_test) as client:
        await _finish(client, item_id)
        assert await _public_titles(sessionmaker_for_test) == ["Dune"]
        response = await client.patch(
            f"/api/items/{item_id}", json={"type": "game", "is_public": False}
        )
    assert response.status_code == 200, response.text
    title, _ = await _state(sessionmaker_for_test, title_id)
    assert title.item_id is None
    assert title.is_public is False
    assert await _public_titles(sessionmaker_for_test) == []
