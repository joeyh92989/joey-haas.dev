"""The watch log's admin routes (#1062): search, list, log, delete."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select
from starlette.middleware.sessions import SessionMiddleware

from config import Config
from models import Item, ItemStatus, ItemType, Watch, WatchTitle
from shelf import playthroughs as playthroughs
from sources.base import SourceError, SourceNotConfigured
from sources.tmdb import SHORT_REASON, TmdbSource
from watch_routes import create_watch_router

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 14)
FIXTURES = Path(__file__).parent / "fixtures"
DUNE = {"tmdb_id": 438631, "title": "Dune", "year": 2021, "poster_url": "https://p/1"}


@pytest.fixture(autouse=True)
def _frozen_today(monkeypatch):
    monkeypatch.setattr(playthroughs, "server_today", lambda: TODAY)


def _config(token: str | None = "t") -> Config:
    return Config(
        google_client_id="x",
        google_client_secret="x",
        session_secret="x",
        admin_email="x@example.com",
        frontend_url="http://localhost:5173",
        database_url="postgresql://x",
        database_url_direct="postgresql://x",
        tmdb_api_token=token,
    )


class FixtureTmdb(TmdbSource):
    """The real source, answering from the recorded search body."""

    async def _get(self, path, params):
        self._require_token()
        return json.loads((FIXTURES / "tmdb_search.json").read_text())


class BrokenTmdb(TmdbSource):
    async def _get(self, path, params):
        raise SourceError("tmdb", "HTTP 500 from TMDB")


@asynccontextmanager
async def client_for(factory, registry=None, *, signed_in=True):
    app = FastAPI()
    app.include_router(create_watch_router(factory, registry or {}))

    @app.middleware("http")
    async def _sign_in(request, call_next):
        if signed_in:
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def _registry(source):
    return {ItemType.MOVIE: source}


async def _rows(factory):
    async with factory() as session:
        titles = list((await session.execute(select(WatchTitle))).scalars())
        watches = list(
            (await session.execute(select(Watch).order_by(Watch.created_at))).scalars()
        )
        return titles, watches


# --- Auth. -----------------------------------------------------------------


async def test_every_route_needs_the_admin_session(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/watch/search?query=dune")).status_code == 401
        assert (await client.get("/api/watch/log")).status_code == 401
        body = {**DUNE, "mode": "watched"}
        assert (await client.post("/api/watch/log", json=body)).status_code == 401
        delete = await client.delete(
            "/api/watch/log/00000000-0000-0000-0000-000000000000"
        )
        assert delete.status_code == 401
        patch = await client.patch(
            "/api/watch/titles/00000000-0000-0000-0000-000000000000",
            json={"is_public": False},
        )
        assert patch.status_code == 401
    assert await _rows(sessionmaker_for_test) == ([], [])


# --- Search. ---------------------------------------------------------------


async def test_search_answers_ok_with_the_fixture_results(sessionmaker_for_test):
    registry = _registry(FixtureTmdb(_config()))
    async with client_for(sessionmaker_for_test, registry) as client:
        response = await client.get("/api/watch/search", params={"query": "dune"})
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "ok"
    assert body["reason"] is None
    first = body["results"][0]
    assert set(first) == {"tmdb_id", "title", "year", "poster_url", "is_public"}
    assert (first["tmdb_id"], first["title"], first["year"]) == (438631, "Dune", 2021)
    assert first["poster_url"].startswith("https://image.tmdb.org/")


async def _seed_title(factory, tmdb_id, *, is_public, media_type="movie"):
    async with factory() as session:
        session.add(
            WatchTitle(
                media_type=media_type,
                tmdb_id=tmdb_id,
                title=f"T{tmdb_id}",
                is_public=is_public,
            )
        )
        await session.commit()


async def _search_flags(factory):
    registry = _registry(FixtureTmdb(_config()))
    async with client_for(factory, registry) as client:
        response = await client.get("/api/watch/search", params={"query": "dune"})
    return {r["tmdb_id"]: r["is_public"] for r in response.json()["results"]}


async def test_search_reports_a_public_title_as_true(sessionmaker_for_test):
    await _seed_title(sessionmaker_for_test, 438631, is_public=True)
    assert (await _search_flags(sessionmaker_for_test))[438631] is True


async def test_search_reports_a_private_title_as_false(sessionmaker_for_test):
    await _seed_title(sessionmaker_for_test, 438631, is_public=False)
    assert (await _search_flags(sessionmaker_for_test))[438631] is False


async def test_search_reports_no_title_row_as_null(sessionmaker_for_test):
    assert (await _search_flags(sessionmaker_for_test))[438631] is None


async def test_search_ignores_a_show_with_the_same_tmdb_id(sessionmaker_for_test):
    await _seed_title(sessionmaker_for_test, 438631, is_public=True, media_type="tv")
    assert (await _search_flags(sessionmaker_for_test))[438631] is None


async def test_unconfigured_tmdb_is_a_200_with_the_reason(sessionmaker_for_test):
    registry = _registry(FixtureTmdb(_config(token=None)))
    async with client_for(sessionmaker_for_test, registry) as client:
        response = await client.get("/api/watch/search", params={"query": "dune"})
    assert response.status_code == 200
    assert response.json() == {
        "state": "not_configured",
        "reason": SHORT_REASON,
        "results": [],
    }
    assert "TMDB_API_TOKEN" in SHORT_REASON


async def test_no_tmdb_source_at_all_is_also_not_configured(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, {}) as client:
        response = await client.get("/api/watch/search", params={"query": "dune"})
    assert response.status_code == 200
    assert response.json()["state"] == "not_configured"


async def test_a_failing_search_is_a_200_failed_state(sessionmaker_for_test):
    registry = _registry(BrokenTmdb(_config()))
    async with client_for(sessionmaker_for_test, registry) as client:
        response = await client.get("/api/watch/search", params={"query": "dune"})
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "failed"
    assert body["results"] == []
    assert body["reason"] and "500" not in body["reason"]


async def test_an_unconfigured_error_raised_by_the_source_is_not_a_failure(
    sessionmaker_for_test,
):
    class Refuses(TmdbSource):
        async def search(self, query, year=None, platform=None):
            raise SourceNotConfigured("tmdb", "TMDB_API_TOKEN is not set")

    async with client_for(sessionmaker_for_test, _registry(Refuses(_config()))) as c:
        response = await c.get("/api/watch/search", params={"query": "dune"})
    assert response.json()["state"] == "not_configured"


async def test_search_needs_a_query(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, {}) as client:
        assert (await client.get("/api/watch/search")).status_code == 422
        assert (await client.get("/api/watch/search?query=")).status_code == 422


# --- Logging. --------------------------------------------------------------


async def test_watched_defaults_to_today_and_creates_the_title(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "where": "prime", "note": "Loud."},
        )
    assert response.status_code == 200
    body = response.json()
    assert body["title"]["tmdb_id"] == 438631
    assert body["title"]["seen_before"] is False
    entry = body["entry"]
    assert entry["watched_on"] == "2026-12-14"
    assert entry["where"] == "prime"
    assert entry["note"] == "Loud."
    assert entry["minutes_in"] is None
    assert entry["run_linked"] is False
    titles, watches = await _rows(sessionmaker_for_test)
    assert [(t.title, t.year, t.poster_url) for t in titles] == [
        ("Dune", 2021, "https://p/1")
    ]
    assert [w.watched_on for w in watches] == [TODAY]


async def test_watched_takes_a_past_date_and_refuses_a_future_one(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        ok = await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "watched_on": "2026-12-01"},
        )
        assert ok.json()["entry"]["watched_on"] == "2026-12-01"
        future = await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "watched_on": "2026-12-20"},
        )
    assert future.status_code == 422
    assert "not happened" in future.json()["detail"]
    assert len((await _rows(sessionmaker_for_test))[1]) == 1


async def test_stopped_needs_minutes_and_no_date(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        missing = await client.post("/api/watch/log", json={**DUNE, "mode": "stopped"})
        dated = await client.post(
            "/api/watch/log",
            json={
                **DUNE,
                "mode": "stopped",
                "minutes_in": 40,
                "watched_on": "2026-12-01",
            },
        )
        zero = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "stopped", "minutes_in": 0}
        )
        ok = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "stopped", "minutes_in": 40}
        )
    assert missing.status_code == 422
    assert dated.status_code == 422
    assert zero.status_code == 422
    assert ok.status_code == 200
    entry = ok.json()["entry"]
    assert (entry["minutes_in"], entry["watched_on"]) == (40, "2026-12-14")


async def test_watched_refuses_minutes(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "minutes_in": 30}
        )
    assert response.status_code == 422


async def test_a_rating_rides_on_a_watch(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "rating": 9}
        )
        bad = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "rating": 11}
        )
    assert response.json()["title"]["rating"] == 9
    assert bad.status_code == 422
    titles, _ = await _rows(sessionmaker_for_test)
    assert titles[0].rating == 9


async def test_seen_before_rates_with_no_watch_row(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "seen_before", "rating": 7}
        )
        unrated = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "seen_before"}
        )
        dated = await client.post(
            "/api/watch/log",
            json={
                **DUNE,
                "mode": "seen_before",
                "rating": 7,
                "watched_on": "2026-12-01",
            },
        )
    assert response.status_code == 200
    body = response.json()
    assert body["entry"] is None
    assert (body["title"]["rating"], body["title"]["seen_before"]) == (7, True)
    assert unrated.status_code == 422
    assert dated.status_code == 422
    titles, watches = await _rows(sessionmaker_for_test)
    assert (titles[0].seen_before, titles[0].rating) == (True, 7)
    assert watches == []


async def test_a_note_is_one_short_line(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        long = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "note": "x" * 501}
        )
        multi = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "note": "a\nb"}
        )
        blank = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "note": "   "}
        )
    assert long.status_code == 422
    assert multi.status_code == 422
    assert blank.status_code == 200
    assert blank.json()["entry"]["note"] is None


async def test_an_unknown_mode_or_place_is_refused(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        mode = await client.post("/api/watch/log", json={**DUNE, "mode": "loved"})
        where = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "where": "cinema"}
        )
    assert mode.status_code == 422
    assert where.status_code == 422


async def test_a_watch_of_a_linked_film_is_run_linked(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.flush()
        session.add(
            WatchTitle(
                media_type="movie", tmdb_id=438631, title="Dune", item_id=item.id
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
    assert response.json()["entry"]["run_linked"] is True


# --- The log, and delete. --------------------------------------------------


async def test_the_log_lists_newest_first_with_each_title(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "watched_on": "2026-12-01", "rating": 8},
        )
        await client.post(
            "/api/watch/log",
            json={"tmdb_id": 2, "title": "Heat", "mode": "stopped", "minutes_in": 50},
        )
        response = await client.get("/api/watch/log")
        limited = await client.get("/api/watch/log", params={"limit": 1})
        bad = await client.get("/api/watch/log", params={"limit": 0})
    entries = response.json()["entries"]
    assert [e["title"]["title"] for e in entries] == ["Heat", "Dune"]
    first = entries[1]
    assert set(first) == {
        "id", "watched_on", "where", "minutes_in", "note", "run_linked", "title",
    }  # fmt: skip
    assert set(first["title"]) == {
        "id", "tmdb_id", "title", "year", "poster_url", "rating", "seen_before",
        "is_public",
        "hidden_by_item",
    }  # fmt: skip
    assert first["title"]["rating"] == 8
    assert len(limited.json()["entries"]) == 1
    assert bad.status_code == 422


async def test_delete_removes_a_watch_with_no_run(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        watch_id = made.json()["entry"]["id"]
        gone = await client.delete(f"/api/watch/log/{watch_id}")
        again = await client.delete(f"/api/watch/log/{watch_id}")
    assert gone.status_code == 200
    assert gone.json() == {"id": watch_id}
    assert again.status_code == 404
    assert (await _rows(sessionmaker_for_test))[1] == []


async def test_delete_refuses_a_watch_that_is_a_disc_run(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.flush()
        session.add(
            WatchTitle(
                media_type="movie", tmdb_id=438631, title="Dune", item_id=item.id
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        refused = await client.delete(f"/api/watch/log/{made.json()['entry']['id']}")
    assert refused.status_code == 422
    assert "run" in refused.json()["detail"]
    assert len((await _rows(sessionmaker_for_test))[1]) == 1


# --- Concurrency. ----------------------------------------------------------


async def test_two_concurrent_stops_leave_one_stopped_row(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        stops = [
            client.post(
                "/api/watch/log", json={**DUNE, "mode": "stopped", "minutes_in": m}
            )
            for m in (30, 60)
        ]
        first, second = await asyncio.gather(*stops)
    assert (first.status_code, second.status_code) == (200, 200)
    titles, watches = await _rows(sessionmaker_for_test)
    assert len(titles) == 1
    stopped = [w for w in watches if w.minutes_in is not None]
    assert len(stopped) == 1
    # The row holds the later writer's minutes; both writers answer the one id.
    assert stopped[0].minutes_in in {30, 60}
    assert first.json()["entry"]["id"] == second.json()["entry"]["id"]
    assert [first.json()["created"], second.json()["created"]].count(True) == 1


async def test_a_film_log_finish_and_the_item_status_route_do_not_deadlock(
    sessionmaker_for_test,
):
    """Both take the item lock, then the title lock, so they serialise."""
    from shelf import items_routes

    for _ in range(5):
        async with sessionmaker_for_test() as session:
            item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
            session.add(item)
            await session.flush()
            session.add(
                WatchTitle(
                    media_type="movie", tmdb_id=438631, title="Dune", item_id=item.id
                )
            )
            await session.commit()
            item_id = item.id
        app = FastAPI()
        app.include_router(create_watch_router(sessionmaker_for_test, {}))
        app.state.session_factory = sessionmaker_for_test
        items_routes.install(app, items_routes.ItemsDeps())

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

        app.add_middleware(SessionMiddleware, secret_key="t", https_only=False)
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            logged, moved = await asyncio.wait_for(
                asyncio.gather(
                    client.post("/api/watch/log", json={**DUNE, "mode": "watched"}),
                    client.post(
                        f"/api/items/{item_id}/status",
                        json={"status": "finished", "today": TODAY.isoformat()},
                    ),
                ),
                timeout=20,
            )
        assert logged.status_code == 200, logged.text
        assert moved.status_code in {200, 422}, moved.text
        async with sessionmaker_for_test() as session:
            await session.execute(delete(Watch))
            await session.execute(delete(WatchTitle))
            await session.execute(delete(Item))
            await session.commit()


async def test_created_is_true_for_a_new_row_and_false_for_a_closed_stop(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        stop = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "stopped", "minutes_in": 40}
        )
        finish = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        again = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        seen = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "seen_before", "rating": 7}
        )
    assert stop.json()["created"] is True
    assert finish.json()["created"] is False  # closed the stopped row
    assert finish.json()["entry"]["id"] == stop.json()["entry"]["id"]
    assert again.json()["created"] is True
    assert seen.json()["created"] is False and seen.json()["entry"] is None


async def test_a_bad_rating_is_refused_before_any_write(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "rating": 11}
        )
    assert response.status_code == 422
    assert await _rows(sessionmaker_for_test) == ([], [])


async def test_the_year_and_tmdb_id_bounds(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        old = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "year": 1850}
        )
        huge = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "tmdb_id": 2**31}
        )
    assert old.status_code == 200
    assert huge.status_code == 422


async def test_concurrent_logs_of_a_new_title_make_one_title(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        calls = [
            client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
            for _ in range(4)
        ]
        responses = await asyncio.gather(*calls)
    assert [r.status_code for r in responses] == [200] * 4
    async with sessionmaker_for_test() as session:
        titles = await session.scalar(select(func.count()).select_from(WatchTitle))
        watches = await session.scalar(select(func.count()).select_from(Watch))
    assert (titles, watches) == (1, 4)


async def test_a_stop_and_a_finish_race_ends_with_a_consistent_log(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        stop = client.post(
            "/api/watch/log", json={**DUNE, "mode": "stopped", "minutes_in": 30}
        )
        finish = client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        results = await asyncio.gather(stop, finish)
    assert all(r.status_code == 200 for r in results)
    titles, watches = await _rows(sessionmaker_for_test)
    assert len(titles) == 1
    assert len([w for w in watches if w.minutes_in is not None]) <= 1


# --- Visibility on the public diary (#1063). ------------------------------


async def _public_titles(factory):
    from public import create_public_router

    app = FastAPI()
    app.include_router(create_public_router(factory))
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        body = (await client.get("/api/public/watched")).json()
    return [e["title"] for e in body["entries"]]


async def test_patch_flips_a_title_private_and_back(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "is_public": True}
        )
        title_id = made.json()["title"]["id"]
        assert made.json()["title"]["is_public"] is True
        assert await _public_titles(sessionmaker_for_test) == ["Dune"]
        hidden = await client.patch(
            f"/api/watch/titles/{title_id}", json={"is_public": False}
        )
        assert hidden.status_code == 200
        assert hidden.json() == {
            "id": title_id,
            "title": "Dune",
            "is_public": False,
            "hidden_by_item": False,
        }
        assert await _public_titles(sessionmaker_for_test) == []
        shown = await client.patch(
            f"/api/watch/titles/{title_id}", json={"is_public": True}
        )
        assert shown.json()["is_public"] is True
        assert await _public_titles(sessionmaker_for_test) == ["Dune"]
        listed = (await client.get("/api/watch/log")).json()["entries"]
    assert listed[0]["title"]["is_public"] is True


async def test_patch_shows_private_in_the_log_list(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "is_public": True}
        )
        title_id = made.json()["title"]["id"]
        await client.patch(f"/api/watch/titles/{title_id}", json={"is_public": False})
        listed = (await client.get("/api/watch/log")).json()["entries"]
    assert listed[0]["title"]["is_public"] is False


async def test_patch_unknown_title_is_404_json(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.patch(
            "/api/watch/titles/00000000-0000-0000-0000-000000000000",
            json={"is_public": False},
        )
    assert response.status_code == 404
    assert response.json() == {"detail": "Not found"}


async def test_patch_refuses_extra_or_missing_fields(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
        url = f"/api/watch/titles/{made.json()['title']['id']}"
        extra = await client.patch(url, json={"is_public": False, "title": "x"})
        empty = await client.patch(url, json={})
    assert extra.status_code == 422
    assert empty.status_code == 422


async def test_patch_on_a_title_of_a_private_disc_item_stays_absent(
    sessionmaker_for_test,
):
    """The title's flag flips, but the private item still keeps it off the diary."""
    async with sessionmaker_for_test() as session:
        item = Item(
            type=ItemType.MOVIE,
            title="Dune",
            status=ItemStatus.BACKLOG,
            is_public=False,
        )
        session.add(item)
        await session.flush()
        title = WatchTitle(
            media_type="movie",
            tmdb_id=438631,
            title="Dune",
            item_id=item.id,
            is_public=False,
        )
        session.add(title)
        await session.flush()
        session.add(Watch(title_id=title.id, watched_on=TODAY, where_watched="disc"))
        await session.commit()
        title_id = str(title.id)
    async with client_for(sessionmaker_for_test) as client:
        shown = await client.patch(
            f"/api/watch/titles/{title_id}", json={"is_public": True}
        )
    assert shown.status_code == 200
    assert shown.json()["is_public"] is True
    assert await _public_titles(sessionmaker_for_test) == []


async def test_log_with_is_public_false_makes_a_private_title(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "is_public": False}
        )
        assert made.json()["title"]["is_public"] is False
        assert await _public_titles(sessionmaker_for_test) == []
        # Logging again without the field leaves the flag alone.
        again = await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "watched_on": "2026-12-01"},
        )
    assert again.json()["title"]["is_public"] is False


async def test_log_with_is_public_changes_an_existing_title(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        shown = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "is_public": True}
        )
        assert shown.json()["title"]["is_public"] is True
        assert await _public_titles(sessionmaker_for_test) == ["Dune"]
        hidden = await client.post(
            "/api/watch/log",
            json={**DUNE, "mode": "watched", "watched_on": "2026-12-01",
                  "is_public": False},
        )  # fmt: skip
    assert hidden.json()["title"]["is_public"] is False
    assert await _public_titles(sessionmaker_for_test) == []


# --- #1153: new titles are private; hidden_by_item. ---------------------------


async def test_a_new_title_logged_without_is_public_is_private(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
    assert made.json()["title"]["is_public"] is False
    assert await _public_titles(sessionmaker_for_test) == []


async def test_a_new_title_logged_public_is_on_the_diary(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post(
            "/api/watch/log", json={**DUNE, "mode": "watched", "is_public": True}
        )
    assert made.json()["title"]["is_public"] is True
    assert await _public_titles(sessionmaker_for_test) == ["Dune"]


async def _linked(factory, *, tmdb_id, item_public, title_public=True):
    async with factory() as session:
        item = Item(
            type=ItemType.MOVIE,
            title=f"Film {tmdb_id}",
            status=ItemStatus.BACKLOG,
            is_public=item_public,
        )
        session.add(item)
        await session.flush()
        title = WatchTitle(
            media_type="movie",
            tmdb_id=tmdb_id,
            title=f"Film {tmdb_id}",
            item_id=item.id,
            is_public=title_public,
        )
        session.add(title)
        await session.flush()
        session.add(Watch(title_id=title.id, watched_on=TODAY))
        await session.commit()
        return title.id


async def test_hidden_by_item_is_true_only_for_a_title_on_a_private_item(
    sessionmaker_for_test,
):
    private = await _linked(sessionmaker_for_test, tmdb_id=1, item_public=False)
    public = await _linked(sessionmaker_for_test, tmdb_id=2, item_public=True)
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                WatchTitle(
                    media_type="movie", tmdb_id=3, title="Loose", is_public=True
                ),
            ]
        )
        await session.flush()
        loose = await session.scalar(
            select(WatchTitle.id).where(WatchTitle.tmdb_id == 3)
        )
        session.add(Watch(title_id=loose, watched_on=TODAY))
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        listed = (await client.get("/api/watch/log")).json()["entries"]
        patched = await client.patch(
            f"/api/watch/titles/{private}", json={"is_public": True}
        )
        patched_public = await client.patch(
            f"/api/watch/titles/{public}", json={"is_public": True}
        )
    flags = {e["title"]["tmdb_id"]: e["title"]["hidden_by_item"] for e in listed}
    assert flags == {1: True, 2: False, 3: False}
    assert patched.json()["hidden_by_item"] is True
    assert patched.json()["is_public"] is True
    assert patched_public.json()["hidden_by_item"] is False
    assert await _public_titles(sessionmaker_for_test) == ["Film 2", "Loose"]


async def test_the_log_response_carries_hidden_by_item(sessionmaker_for_test):
    await _linked(sessionmaker_for_test, tmdb_id=DUNE["tmdb_id"], item_public=False)
    async with client_for(sessionmaker_for_test) as client:
        made = await client.post("/api/watch/log", json={**DUNE, "mode": "watched"})
    assert made.status_code == 200, made.text
    assert made.json()["title"]["hidden_by_item"] is True
    assert made.json()["entry"]["title"]["hidden_by_item"] is True


async def test_the_log_list_reads_hidden_by_item_without_a_query_per_title(
    sessionmaker_for_test, engine
):
    from sqlalchemy import event

    for number in range(1, 5):
        await _linked(
            sessionmaker_for_test, tmdb_id=number, item_public=bool(number % 2)
        )
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        seen.append(statement)

    async with client_for(sessionmaker_for_test) as client:
        event.listen(engine.sync_engine, "before_cursor_execute", record)
        try:
            response = await client.get("/api/watch/log")
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", record)
    assert len(response.json()["entries"]) == 4
    assert len([s for s in seen if "FROM items" in s and "watch_titles" not in s]) == 0
    assert len(seen) <= 2
