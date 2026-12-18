"""The Watching queue page's routes (#1070): list, re-check, watched, stopped,
swap, skip under /api/watching/queue, and `pick_swap`.

TMDB is a MockTransport over the recorded watch/providers fixtures, never the
network; no model call.
"""

import asyncio
import json
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

import watching_queue_routes as queue_routes
from core.auth import JOB_ROUTES
from models import ItemType, StreamingPool, Watch, WatchQueueSlot, WatchTitle
from shelf import playthroughs
from sources import tmdb
from sources.base import Throttle
from sources.tmdb import TmdbSource
from tests.test_sources_tmdb import _config
from tests.test_watching_queue import _entry
from watching_queue import pick_swap
from watching_queue_admin_routes import QueueAdminDeps, install
from watching_queue_routes import QueueDeps

FIXTURES = Path(__file__).parent / "fixtures" / "watching"
BUILT = datetime(2026, 12, 21, 12, tzinfo=UTC)


def _recorded(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def _tmdb(monkeypatch, handler, token: str | None = "test-token") -> TmdbSource:
    @asynccontextmanager
    async def client_for(_name):
        yield httpx2.AsyncClient(transport=httpx2.MockTransport(handler))

    monkeypatch.setattr(tmdb.http_pool, "client_for", client_for)
    monkeypatch.setattr(tmdb, "RETRY_DELAY", 0)
    source = TmdbSource(_config(token=token))
    source._throttle = Throttle(min_interval=0)
    return source


@asynccontextmanager
async def _client(factory, source=None, signed_in=True, queue=None):
    app = FastAPI()
    app.state.session_factory = factory
    registry = {ItemType.MOVIE: source} if source else {}
    install(app, QueueAdminDeps(registry=registry))
    queue_routes.install(app, queue or QueueDeps())
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def _slot(factory, position, media="movie", tmdb_id=1, **fields) -> uuid.UUID:
    base = {
        "id": uuid.uuid4(),
        "position": position,
        "kind": "new",
        "media_type": media,
        "tmdb_id": tmdb_id,
        "slots_used": 1,
        "minutes": 90,
        "score": 50.0,
        "reason": "On prime; 90 minutes",
        "services": ["prime"],
        "snapshot": {"title": f"Slot {tmdb_id}", "year": 2020, "poster_url": "p"},
        "status": "open",
        "built_at": BUILT,
    }
    async with factory() as session:
        session.add(WatchQueueSlot(**{**base, **fields}))
        await session.commit()
    return base["id"] if "id" not in fields else fields["id"]


async def _row(factory, slot_id) -> WatchQueueSlot:
    async with factory() as session:
        row = await session.get(WatchQueueSlot, slot_id)
        assert row is not None
        return row


async def _pool(factory, rows):
    async with factory() as session:
        for media, tmdb_id, vote, extra, services in rows:
            session.add(
                StreamingPool(
                    media_type=media,
                    tmdb_id=tmdb_id,
                    snapshot={
                        "title": f"Pool {tmdb_id}",
                        "vote_average": vote,
                        "vote_count": 500,
                        **extra,
                    },
                    services=services,
                )
            )
        await session.commit()


# --- pick_swap (pure) -----------------------------------------------------------


def test_pick_swap_takes_the_first_that_fits_and_is_not_taken():
    best_long = _entry(1, 3)
    taken = _entry(2, 1)
    fits = _entry(3, 2)
    later = _entry(4, 1)
    candidates = [best_long, taken, fits, later]
    assert pick_swap(candidates, 2, {("movie", 2)}) is fits
    assert pick_swap(candidates, 3, set()) is best_long
    assert pick_swap(candidates, 1, {("movie", 2)}) is later


def test_pick_swap_is_none_when_nothing_fits():
    assert pick_swap([_entry(1, 3), _entry(2, 2)], 1, set()) is None
    assert pick_swap([], 3, set()) is None


# --- read -----------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_queue_lists_shown_entries_in_order_without_services(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    await _slot(f, 2, tmdb_id=2, slots_used=2, status="watched")
    first = await _slot(f, 1, tmdb_id=1)
    await _slot(f, 3, tmdb_id=3, status="swapped")
    await _slot(f, 4, tmdb_id=4, status="skipped")
    async with _client(f) as client:
        response = await client.get("/api/watching/queue")
    body = response.json()
    assert response.status_code == 200
    assert body["slots_total"] == 3 and body["slots_used"] == 3
    assert body["built_at"] == BUILT.isoformat()
    assert [e["position"] for e in body["entries"]] == [1, 2]
    entry = body["entries"][0]
    assert entry["id"] == str(first)
    assert entry["title"] == "Slot 1" and entry["year"] == 2020
    assert entry["poster_url"] == "p" and entry["available"] is None
    assert "services" not in entry and "score" not in entry
    assert "services" not in response.text


@pytest.mark.asyncio
async def test_an_empty_queue_reads_empty(sessionmaker_for_test):
    async with _client(sessionmaker_for_test) as client:
        body = (await client.get("/api/watching/queue")).json()
    assert body == {"built_at": None, "slots_total": 3, "slots_used": 0, "entries": []}


@pytest.mark.asyncio
async def test_every_route_needs_a_session(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1)
    async with _client(f, signed_in=False) as client:
        calls = [
            await client.get("/api/watching/queue"),
            await client.post("/api/watching/queue/recheck"),
            await client.post(f"/api/watching/queue/{slot}/skip"),
            await client.post(f"/api/watching/queue/{slot}/swap"),
            await client.post(
                f"/api/watching/queue/{slot}/stopped", json={"minutes_in": 5}
            ),
            await client.post(
                f"/api/watching/queue/{slot}/watched", json={"watched_on": "2026-12-01"}
            ),
        ]
    assert {c.status_code for c in calls} == {401}


def test_no_queue_page_route_is_a_job_route():
    assert not any("/watching/queue" in str(route) for route in JOB_ROUTES)


# --- recheck --------------------------------------------------------------------


def _providers_handler(by_id: dict[int, object]):
    def handler(request):
        tmdb_id = int(request.url.path.split("/")[3])
        answer = by_id[tmdb_id]
        if isinstance(answer, int):
            return httpx2.Response(answer)
        return httpx2.Response(200, json=answer)

    return handler


@pytest.mark.asyncio
async def test_recheck_rewrites_services_and_marks_the_entry_checked(
    sessionmaker_for_test, monkeypatch
):
    f = sessionmaker_for_test
    gone = await _slot(f, 1, "tv", 11, services=["prime"])
    moved = await _slot(f, 2, "tv", 12, services=[])
    off = await _slot(f, 3, "movie", 13, status="watched")
    source = _tmdb(
        monkeypatch,
        _providers_handler(
            {
                11: {"id": 11, "results": {"US": {"rent": []}}},
                12: _recorded("providers_the_boys"),
            }
        ),
    )
    async with _client(f, source) as client:
        response = await client.post("/api/watching/queue/recheck")
        queue = (await client.get("/api/watching/queue")).json()
    assert response.json() == {"ok": True, "checked": 2}
    assert (await _row(f, gone)).services == []
    assert (await _row(f, moved)).services == ["prime"]
    assert (await _row(f, off)).services == ["prime"]  # not open: not looked up
    by_id = {e["id"]: e for e in queue["entries"]}
    assert by_id[str(gone)]["available"] is False
    assert by_id[str(moved)]["available"] is True
    assert by_id[str(off)]["available"] is None


@pytest.mark.asyncio
async def test_a_failed_lookup_leaves_that_entry_unknown(
    sessionmaker_for_test, monkeypatch
):
    f = sessionmaker_for_test
    failing = await _slot(f, 1, "tv", 21, services=["prime"])
    working = await _slot(f, 2, "tv", 22, services=["prime"])
    source = _tmdb(
        monkeypatch,
        _providers_handler(
            {21: 500, 22: {"id": 22, "results": {"US": {"flatrate": []}}}}
        ),
    )
    async with _client(f, source) as client:
        response = await client.post("/api/watching/queue/recheck")
        entries = {
            e["id"]: e
            for e in (await client.get("/api/watching/queue")).json()["entries"]
        }
    assert response.status_code == 200 and response.json()["checked"] == 1
    assert (await _row(f, failing)).services == ["prime"]
    assert entries[str(failing)]["available"] is None
    assert (await _row(f, working)).services == []
    assert entries[str(working)]["available"] is False


@pytest.mark.asyncio
async def test_recheck_is_skipped_without_tmdb(sessionmaker_for_test, monkeypatch):
    f = sessionmaker_for_test
    slot = await _slot(f, 1, "tv", 31)
    calls = []
    source = _tmdb(monkeypatch, lambda request: calls.append(request), token=None)
    for registry_source in (source, None):
        async with _client(f, registry_source) as client:
            response = await client.post("/api/watching/queue/recheck")
        assert response.json() == {
            "ok": True,
            "skipped": "tmdb not configured",
            "checked": 0,
        }
    assert calls == []
    assert (await _row(f, slot)).services == ["prime"]


# --- watched --------------------------------------------------------------------


async def _logged(factory, media, tmdb_id):
    async with factory() as session:
        title = await session.scalar(
            select(WatchTitle).where(
                WatchTitle.media_type == media, WatchTitle.tmdb_id == tmdb_id
            )
        )
        watches = (
            list(await session.scalars(select(Watch).where(Watch.title_id == title.id)))
            if title
            else []
        )
        return title, watches


@pytest.mark.asyncio
async def test_a_film_watched_is_logged_rated_and_marked(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1, "movie", 41)
    async with _client(f) as client:
        response = await client.post(
            f"/api/watching/queue/{slot}/watched",
            json={"watched_on": "2026-12-01", "rating": 8, "note": " Lovely. "},
        )
    assert response.status_code == 200
    assert response.json()["status"] == "watched"
    title, watches = await _logged(f, "movie", 41)
    assert (title.title, title.rating) == ("Slot 41", 8)
    assert [(w.watched_on, w.minutes_in, w.note) for w in watches] == [
        (date(2026, 12, 1), None, "Lovely.")
    ]
    row = await _row(f, slot)
    assert row.status == "watched" and row.title_id == title.id


@pytest.mark.asyncio
async def test_a_show_watched_logs_each_planned_episode_in_order(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    await _pool(
        f,
        [
            (
                "tv",
                51,
                7.0,
                {
                    "seasons": [
                        {"season_number": 1, "episode_count": 2},
                        {"season_number": 2, "episode_count": 5},
                    ]
                },
                ["prime"],
            )
        ],
    )
    slot = await _slot(
        f, 1, "tv", 51, season=1, episode=2, episodes=3, snapshot={"title": "Show"}
    )
    async with _client(f) as client:
        response = await client.post(
            f"/api/watching/queue/{slot}/watched",
            json={"watched_on": "2026-12-01", "note": "Good"},
        )
    assert response.status_code == 200
    title, watches = await _logged(f, "tv", 51)
    ordered = sorted((w.season, w.episode, w.note) for w in watches)
    assert ordered == [(1, 2, None), (2, 1, None), (2, 2, "Good")]
    assert title.state == "watching"
    assert (await _row(f, slot)).status == "watched"


@pytest.mark.asyncio
async def test_watched_refusals_are_422_and_log_nothing(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1, "movie", 61)
    future = (playthroughs.server_today() + timedelta(days=3)).isoformat()
    async with _client(f) as client:
        base = f"/api/watching/queue/{slot}/watched"
        future_day = await client.post(base, json={"watched_on": future})
        bad_rating = await client.post(
            base, json={"watched_on": "2026-12-01", "rating": 11}
        )
        two_lines = await client.post(
            base, json={"watched_on": "2026-12-01", "note": "a\nb"}
        )
    assert future_day.status_code == 422
    assert bad_rating.status_code == 422
    assert two_lines.status_code == 422
    assert (await _logged(f, "movie", 61))[1] == []
    assert (await _row(f, slot)).status == "open"


@pytest.mark.asyncio
async def test_acting_on_a_closed_or_missing_entry_is_409_or_404(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    done = await _slot(f, 1, tmdb_id=71, status="watched")
    async with _client(f) as client:
        for action, body in (
            ("watched", {"watched_on": "2026-12-01"}),
            ("stopped", {"minutes_in": 10}),
            ("swap", None),
            ("skip", None),
        ):
            response = await client.post(
                f"/api/watching/queue/{done}/{action}", json=body
            )
            assert response.status_code == 409, action
        missing = await client.post(f"/api/watching/queue/{uuid.uuid4()}/skip")
    assert missing.status_code == 404


# --- stopped --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_film_stopped_logs_the_minutes_for_today(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1, "movie", 81)
    async with _client(f) as client:
        response = await client.post(
            f"/api/watching/queue/{slot}/stopped", json={"minutes_in": 35}
        )
    assert response.status_code == 200 and response.json()["status"] == "stopped"
    _, watches = await _logged(f, "movie", 81)
    assert [(w.watched_on, w.minutes_in) for w in watches] == [
        (playthroughs.server_today(), 35)
    ]
    assert (await _row(f, slot)).status == "stopped"


@pytest.mark.asyncio
async def test_a_show_cannot_be_stopped_and_minutes_must_be_positive(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    show = await _slot(f, 1, "tv", 91, season=1, episode=1, episodes=1)
    film = await _slot(f, 2, "movie", 92)
    async with _client(f) as client:
        on_show = await client.post(
            f"/api/watching/queue/{show}/stopped", json={"minutes_in": 10}
        )
        zero = await client.post(
            f"/api/watching/queue/{film}/stopped", json={"minutes_in": 0}
        )
    assert on_show.status_code == 422 and zero.status_code == 422
    assert (await _row(f, show)).status == "open"
    assert (await _logged(f, "tv", 91))[1] == []


# --- skip -----------------------------------------------------------------------


@pytest.mark.asyncio
async def test_skip_hides_the_entry(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1)
    async with _client(f) as client:
        response = await client.post(f"/api/watching/queue/{slot}/skip")
        queue = (await client.get("/api/watching/queue")).json()
    assert response.json()["status"] == "skipped"
    assert queue["entries"] == [] and queue["slots_used"] == 0


# --- swap -----------------------------------------------------------------------


@pytest.mark.asyncio
async def test_swap_takes_the_best_fit_not_queued_or_logged(sessionmaker_for_test):
    f = sessionmaker_for_test
    old = await _slot(f, 2, "movie", 100, slots_used=1)
    await _slot(f, 1, "movie", 101)  # queued: not a candidate
    async with f() as session:
        logged = WatchTitle(media_type="movie", tmdb_id=102, title="Logged")
        session.add(logged)
        await session.flush()
        session.add(Watch(title_id=logged.id, watched_on=date(2026, 12, 1)))
        await session.commit()
    await _pool(
        f,
        [
            ("movie", 101, 9.9, {"runtime_minutes": 50}, ["prime"]),
            ("movie", 102, 9.8, {"runtime_minutes": 50}, ["prime"]),
            ("movie", 103, 9.7, {"runtime_minutes": 170}, ["prime"]),  # 3 slots
            ("movie", 104, 6.0, {"runtime_minutes": 50}, ["hbo_max"]),
            ("movie", 105, 5.0, {"runtime_minutes": 50}, ["prime"]),
        ],
    )
    async with _client(f) as client:
        response = await client.post(f"/api/watching/queue/{old}/swap")
        queue = (await client.get("/api/watching/queue")).json()
    assert response.status_code == 200
    new = response.json()
    assert (new["tmdb_id"], new["position"], new["status"]) == (104, 2, "open")
    assert new["id"] != str(old) and new["slots_used"] == 1
    assert "services" not in response.text
    assert (await _row(f, old)).status == "swapped"
    stored = await _row(f, uuid.UUID(new["id"]))
    assert stored.services == ["hbo_max"] and stored.kind == "new"
    assert stored.built_at == BUILT
    assert [e["tmdb_id"] for e in queue["entries"]] == [101, 104]


@pytest.mark.asyncio
async def test_swap_with_nothing_that_fits_is_a_409_and_changes_nothing(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    old = await _slot(f, 1, "movie", 110, slots_used=1)
    await _pool(f, [("movie", 111, 9.0, {"runtime_minutes": 170}, ["prime"])])
    async with _client(f) as client:
        response = await client.post(f"/api/watching/queue/{old}/swap")
    assert response.status_code == 409
    assert response.json()["detail"]
    assert (await _row(f, old)).status == "open"
    async with f() as session:
        count = len(list(await session.scalars(select(WatchQueueSlot))))
    assert count == 1


@pytest.mark.asyncio
async def test_swap_is_a_409_while_the_queue_lock_is_held(sessionmaker_for_test):
    f = sessionmaker_for_test
    old = await _slot(f, 1, "movie", 120, slots_used=1)
    await _pool(f, [("movie", 121, 9.0, {"runtime_minutes": 50}, ["prime"])])
    queue = QueueDeps()
    async with _client(f, queue=queue) as client:
        async with queue.lock:
            response = await client.post(f"/api/watching/queue/{old}/swap")
        assert response.status_code == 409
        assert response.json()["detail"] == (
            "The queue is being rebuilt or swapped; try again."
        )
        assert (await _row(f, old)).status == "open"
        assert (await client.post(f"/api/watching/queue/{old}/swap")).status_code == 200


@pytest.mark.asyncio
async def test_the_build_job_is_a_409_while_a_swap_holds_the_lock(
    sessionmaker_for_test,
):
    queue = QueueDeps()
    async with _client(sessionmaker_for_test, queue=queue) as client, queue.lock:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 409
    assert response.json()["detail"] == "A queue build or swap is already running"


@pytest.mark.asyncio
async def test_two_concurrent_swaps_never_pick_the_same_title(sessionmaker_for_test):
    f = sessionmaker_for_test
    first = await _slot(f, 1, "movie", 130, slots_used=1)
    second = await _slot(f, 2, "movie", 131, slots_used=1)
    await _pool(f, [("movie", 132, 9.0, {"runtime_minutes": 50}, ["prime"])])
    async with _client(f) as client:
        responses = await asyncio.gather(
            client.post(f"/api/watching/queue/{first}/swap"),
            client.post(f"/api/watching/queue/{second}/swap"),
        )
    assert sorted(r.status_code for r in responses) == [200, 409]
    busy = next(r for r in responses if r.status_code == 409)
    assert busy.json()["detail"] == "The queue is being rebuilt or swapped; try again."
    async with f() as session:
        picked = list(
            await session.scalars(
                select(WatchQueueSlot).where(WatchQueueSlot.tmdb_id == 132)
            )
        )
    assert len(picked) == 1


# --- reason after a re-check ------------------------------------------------------


@pytest.mark.asyncio
async def test_recheck_rebuilds_a_new_picks_reason_and_leaves_carries(
    sessionmaker_for_test, monkeypatch
):
    f = sessionmaker_for_test
    now_gone = await _slot(
        f, 1, "movie", 140, services=["hbo_max"], reason="On hbo max; 90 minutes"
    )
    now_on = await _slot(
        f, 2, "tv", 12, services=[], reason="In the pool; starts at S1E1"
    )
    carry = await _slot(
        f,
        3,
        "movie",
        141,
        kind="carry",
        reason="Stopped 30 minutes in; 90 minutes in all",
    )
    source = _tmdb(
        monkeypatch,
        _providers_handler(
            {
                140: {"id": 140, "results": {"US": {"rent": []}}},
                12: _recorded("providers_the_boys"),
                141: {"id": 141, "results": {"US": {"rent": []}}},
            }
        ),
    )
    async with _client(f, source) as client:
        await client.post("/api/watching/queue/recheck")
    assert (await _row(f, now_gone)).reason == ("Not on your services now; 90 minutes")
    assert (await _row(f, now_on)).reason == "On prime; starts at S1E1"
    assert (await _row(f, carry)).reason == "Stopped 30 minutes in; 90 minutes in all"


# --- episodes logged since the build ----------------------------------------------


async def _show_pool_and_slot(f, tmdb_id, episodes=3):
    await _pool(
        f,
        [
            (
                "tv",
                tmdb_id,
                7.0,
                {"seasons": [{"season_number": 1, "episode_count": 5}]},
                ["prime"],
            )
        ],
    )
    return await _slot(
        f,
        1,
        "tv",
        tmdb_id,
        season=1,
        episode=1,
        episodes=episodes,
        snapshot={"title": "Show"},
    )


async def _log_episodes(f, tmdb_id, pairs):
    async with f() as session:
        title = WatchTitle(media_type="tv", tmdb_id=tmdb_id, title="Show")
        session.add(title)
        await session.flush()
        for season, episode in pairs:
            session.add(
                Watch(
                    title_id=title.id,
                    watched_on=date(2026, 12, 1),
                    season=season,
                    episode=episode,
                )
            )
        await session.commit()


@pytest.mark.asyncio
async def test_watched_skips_episodes_already_logged_since_the_build(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    slot = await _show_pool_and_slot(f, 150)
    await _log_episodes(f, 150, [(1, 1), (1, 3)])
    async with _client(f) as client:
        response = await client.post(
            f"/api/watching/queue/{slot}/watched", json={"watched_on": "2026-12-02"}
        )
    assert response.status_code == 200
    _, watches = await _logged(f, "tv", 150)
    assert sorted((w.season, w.episode) for w in watches) == [(1, 1), (1, 2), (1, 3)]
    assert (await _row(f, slot)).status == "watched"


@pytest.mark.asyncio
async def test_watched_with_every_episode_already_logged_logs_nothing_and_closes(
    sessionmaker_for_test,
):
    f = sessionmaker_for_test
    slot = await _show_pool_and_slot(f, 151, episodes=2)
    await _log_episodes(f, 151, [(1, 1), (1, 2)])
    async with _client(f) as client:
        response = await client.post(
            f"/api/watching/queue/{slot}/watched",
            json={"watched_on": "2026-12-02", "note": "Late"},
        )
    assert response.status_code == 200
    _, watches = await _logged(f, "tv", 151)
    assert len(watches) == 2 and all(w.note is None for w in watches)
    assert (await _row(f, slot)).status == "watched"


# --- title_id and title_public ----------------------------------------------------


@pytest.mark.asyncio
async def test_entries_carry_the_log_titles_id_and_visibility(sessionmaker_for_test):
    f = sessionmaker_for_test
    none = await _slot(f, 1, "movie", 160)
    private = await _slot(f, 2, "movie", 161)
    public = await _slot(f, 3, "movie", 162)
    async with f() as session:
        a = WatchTitle(media_type="movie", tmdb_id=161, title="P", is_public=False)
        b = WatchTitle(media_type="movie", tmdb_id=162, title="Q", is_public=True)
        session.add_all([a, b])
        await session.commit()
        ids = {161: a.id, 162: b.id}
    async with _client(f) as client:
        entries = {
            e["id"]: e
            for e in (await client.get("/api/watching/queue")).json()["entries"]
        }
        skipped = await client.post(f"/api/watching/queue/{public}/skip")
    assert (entries[str(none)]["title_id"], entries[str(none)]["title_public"]) == (
        None,
        None,
    )
    assert (
        entries[str(private)]["title_id"],
        entries[str(private)]["title_public"],
    ) == (
        str(ids[161]),
        False,
    )
    assert (entries[str(public)]["title_id"], entries[str(public)]["title_public"]) == (
        str(ids[162]),
        True,
    )
    assert skipped.json()["title_public"] is True


@pytest.mark.asyncio
async def test_a_watched_entry_reports_its_new_private_title(sessionmaker_for_test):
    f = sessionmaker_for_test
    slot = await _slot(f, 1, "movie", 170)
    async with _client(f) as client:
        body = (
            await client.post(
                f"/api/watching/queue/{slot}/watched", json={"watched_on": "2026-12-01"}
            )
        ).json()
    title, _ = await _logged(f, "movie", 170)
    assert (body["title_id"], body["title_public"]) == (str(title.id), False)


@pytest.mark.asyncio
async def test_a_swap_works_right_after_a_nothing_fits_409(sessionmaker_for_test):
    f = sessionmaker_for_test
    old = await _slot(f, 1, "movie", 180, slots_used=1)
    await _pool(f, [("movie", 181, 9.0, {"runtime_minutes": 170}, ["prime"])])
    async with _client(f) as client:
        assert (await client.post(f"/api/watching/queue/{old}/swap")).status_code == 409
        await _pool(f, [("movie", 182, 8.0, {"runtime_minutes": 50}, ["prime"])])
        response = await client.post(f"/api/watching/queue/{old}/swap")
    assert response.status_code == 200
    assert response.json()["tmdb_id"] == 182
