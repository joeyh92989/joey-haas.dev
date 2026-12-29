"""The weekly Watching queue (watching_queue.py, #1069): the pure packer and
scoring, the one-transaction swap, and `POST /api/watching/jobs/queue`.

No network and no model call: the build reads Postgres only.
"""

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

import watching_queue
from models import (
    Item,
    ItemStatus,
    ItemType,
    StreamingPool,
    Watch,
    WatchQueueSlot,
    WatchTitle,
)
from shelf.picker import build_taste
from watching_queue import (
    Entry,
    LogTitle,
    LogWatch,
    PoolTitle,
    candidate_entries,
    classify,
    film_slots,
    pack,
    plan_episodes,
    workout_fit,
)
from watching_queue_routes import QueueDeps, install

NOW = datetime(2026, 12, 21, 12, tzinfo=UTC)
TODAY = date(2026, 12, 21)
EMPTY_TASTE = build_taste([], TODAY)


def _entry(tmdb_id, slots, kind="new", media="movie", score=50.0) -> Entry:
    return Entry(
        kind=kind,
        media_type=media,
        tmdb_id=tmdb_id,
        title_id=None,
        slots_used=slots,
        minutes=slots * 60,
        score=score,
        reason="r",
        services=("prime",),
        snapshot={"title": f"T{tmdb_id}"},
    )


def _log(media="movie", tmdb_id=1, watches=(), snapshot=None, **fields) -> LogTitle:
    base = {
        "id": uuid.uuid4(),
        "media_type": media,
        "tmdb_id": tmdb_id,
        "title": f"Log {tmdb_id}",
        "year": 2020,
        "poster_url": None,
        "snapshot": snapshot or {},
        "state": None,
        "seen_before": False,
        "item_id": None,
        "watches": tuple(watches),
    }
    return LogTitle(**{**base, **fields})


def _stopped(minutes, day=date(2026, 12, 1)):
    return LogWatch(day, minutes, None, None)


def _ep(season, episode, day=date(2026, 12, 1)):
    return LogWatch(day, None, season, episode)


def _pool(media, tmdb_id, **snapshot) -> PoolTitle:
    base = {"title": f"P{tmdb_id}", "vote_average": 7.0, "vote_count": 100}
    return PoolTitle(media, tmdb_id, {**base, **snapshot}, ("prime",))


# --- slots and episodes ---------------------------------------------------------


@pytest.mark.parametrize(
    ("runtime", "minutes_in", "slots"),
    [(90, 0, 2), (60, 0, 1), (61, 0, 2), (200, 0, 3), (10, 0, 1), (120, 70, 1)],
)
def test_film_slots_follow_runtime_and_cap_at_three(runtime, minutes_in, slots):
    assert film_slots(runtime, minutes_in) == slots


def test_episodes_fill_one_slot_by_runtime_and_roll_into_the_next_season():
    counts = {1: 3, 2: 5}
    assert plan_episodes((1, 2), counts, 25) == [(1, 2), (1, 3)]
    assert plan_episodes((1, 3), counts, 25) == [(1, 3), (2, 1)]
    assert plan_episodes((1, 1), {1: 10}, 30) == [(1, 1), (1, 2)]


def test_a_long_episode_still_takes_at_least_one_and_the_end_gives_none():
    assert plan_episodes((1, 1), {1: 5}, 90) == [(1, 1)]
    assert plan_episodes((2, 5), {1: 3, 2: 5}, 25) == [(2, 5)]
    assert plan_episodes(None, {1: 3}, 25) == []


# --- carry-overs ----------------------------------------------------------------


def test_carry_overs_are_films_first_then_shows_and_a_finished_title_is_excluded():
    counts = {"seasons": [{"season_number": 1, "episode_count": 8}]}
    titles = [
        _log(
            "tv",
            20,
            [_ep(1, 2)],
            {**counts, "episode_runtime_minutes": 25},
            state="watching",
        ),
        _log("movie", 10, [_stopped(30)], {"runtime_minutes": 150}),
        _log("movie", 11, [LogWatch(date(2026, 1, 1), None, None, None)]),
        _log("tv", 21, [_ep(1, 1)], state="dropped"),
        _log("movie", 12, seen_before=True),
        _log("movie", 13, item_id=uuid.uuid4()),
    ]
    carries, excluded = classify(titles, {("movie", 10): ("hbo_max",)})
    assert [(c.media_type, c.tmdb_id) for c in carries] == [("movie", 10), ("tv", 20)]
    film, show = carries
    assert (film.slots_used, film.kind, film.services) == (2, "carry", ("hbo_max",))
    assert (show.season, show.episode, show.episodes, show.slots_used) == (1, 3, 2, 1)
    assert excluded == {
        ("movie", 10),
        ("tv", 20),
        ("movie", 11),
        ("tv", 21),
        ("movie", 12),
        ("movie", 13),
    }


def test_progress_is_the_highest_episode_not_the_latest_row():
    show = _log(
        "tv",
        5,
        [_ep(2, 4, date(2026, 11, 1)), _ep(1, 1, date(2026, 12, 1)), _ep(0, 9)],
        {
            "seasons": [{"season_number": 2, "episode_count": 9}],
            "episode_runtime_minutes": 50,
        },
        state="watching",
    )
    (carry,), _ = classify([show], {})
    assert (carry.season, carry.episode) == (2, 5)


def test_a_show_past_its_last_episode_is_skipped_but_never_picked_again():
    done = _log(
        "tv",
        6,
        [_ep(1, 3)],
        {"seasons": [{"season_number": 1, "episode_count": 3}]},
        state="watching",
    )
    carries, excluded = classify([done], {})
    assert carries == [] and ("tv", 6) in excluded


# --- scoring --------------------------------------------------------------------


def test_with_an_empty_profile_titles_rank_on_community_score_alone():
    pool = [
        _pool("movie", 1, vote_average=6.0),
        _pool("movie", 2, vote_average=9.0),
        _pool("tv", 3, vote_average=7.5),
        _pool("movie", 4, vote_average=0.0, vote_count=0),
    ]
    entries = candidate_entries(pool, EMPTY_TASTE, TODAY, set())
    assert [e.tmdb_id for e in entries[:3]] == [2, 3, 1]
    assert entries[0].score == 90.0
    # Nobody voted: neutral 50, not the worst.
    assert next(e for e in entries if e.tmdb_id == 4).score == 50.0


def test_workout_fit_marks_down_but_never_excludes():
    assert workout_fit("movie", 150, "en") == 1.0
    assert workout_fit("movie", 151, "en") < 1.0
    assert workout_fit("tv", 76, "en") < 1.0
    assert workout_fit("movie", 100, "ko") < 1.0
    pool = [
        _pool(
            "movie", 1, vote_average=8.0, runtime_minutes=100, original_language="en"
        ),
        _pool(
            "movie", 2, vote_average=8.0, runtime_minutes=190, original_language="en"
        ),
        _pool(
            "movie", 3, vote_average=8.0, runtime_minutes=100, original_language="ja"
        ),
    ]
    entries = candidate_entries(pool, EMPTY_TASTE, TODAY, set())
    assert entries[0].tmdb_id == 1
    assert {e.tmdb_id for e in entries} == {1, 2, 3}
    assert all(e.score < 80.0 for e in entries if e.tmdb_id != 1)


def test_excluded_titles_are_not_candidates_and_a_show_starts_at_episode_one():
    pool = [
        _pool("movie", 1, runtime_minutes=170),
        _pool(
            "tv",
            2,
            episode_runtime_minutes=25,
            seasons=[{"season_number": 1, "episode_count": 10}],
        ),
    ]
    entries = candidate_entries(pool, EMPTY_TASTE, TODAY, {("movie", 1)})
    assert [(e.media_type, e.tmdb_id) for e in entries] == [("tv", 2)]
    assert (entries[0].season, entries[0].episode, entries[0].episodes) == (1, 1, 2)
    assert entries[0].slots_used == 1 and entries[0].title_id is None


# --- packing --------------------------------------------------------------------


def test_carry_overs_come_first_and_the_slots_cap_at_three():
    carries = [_entry(1, 2, "carry")]
    candidates = [_entry(2, 2), _entry(3, 1), _entry(4, 1)]
    chosen = pack(carries, candidates)
    assert [e.tmdb_id for e in chosen] == [1, 3]
    assert sum(e.slots_used for e in chosen) == 3


def test_a_candidate_that_does_not_fit_is_skipped_for_a_smaller_one():
    chosen = pack([], [_entry(1, 2), _entry(2, 2), _entry(3, 1)])
    assert [e.tmdb_id for e in chosen] == [1, 3]


def test_carry_overs_beyond_capacity_wait_and_no_new_pick_is_added():
    carries = [_entry(1, 3, "carry"), _entry(2, 1, "carry")]
    chosen = pack(carries, [_entry(3, 1)])
    assert [e.tmdb_id for e in chosen] == [1]


def test_the_same_title_is_packed_once():
    chosen = pack([_entry(1, 1, "carry")], [_entry(1, 1)])
    assert len(chosen) == 1


# --- the writer and the route ---------------------------------------------------


async def _queue(factory) -> list[WatchQueueSlot]:
    async with factory() as session:
        return list(
            await session.scalars(
                select(WatchQueueSlot).order_by(WatchQueueSlot.position)
            )
        )


@pytest.mark.asyncio
async def test_replace_queue_swaps_in_one_transaction(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await watching_queue.replace_queue(session, [_entry(1, 1)], NOW)
    async with sessionmaker_for_test() as session:
        await watching_queue.replace_queue(
            session, [_entry(2, 2, "carry"), _entry(3, 1)], NOW
        )
    rows = await _queue(sessionmaker_for_test)
    assert [(r.position, r.tmdb_id, r.kind, r.status) for r in rows] == [
        (1, 2, "carry", "open"),
        (2, 3, "new", "open"),
    ]
    assert rows[0].services == ["prime"] and rows[0].built_at == NOW


@pytest.mark.asyncio
async def test_a_failing_write_keeps_the_old_queue(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await watching_queue.replace_queue(session, [_entry(1, 1)], NOW)
    # slots_used 4 breaks the CHECK after the DELETE ran.
    async with sessionmaker_for_test() as session:
        with pytest.raises(Exception):  # noqa: B017 - any DB error
            await watching_queue.replace_queue(session, [_entry(9, 4)], NOW)
    assert [r.tmdb_id for r in await _queue(sessionmaker_for_test)] == [1]


@asynccontextmanager
async def _client(factory, lock=None, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    install(app, QueueDeps(lock=lock or asyncio.Lock()))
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


async def _seed(factory):
    async with factory() as session:
        stopped = WatchTitle(
            media_type="movie",
            tmdb_id=100,
            title="Half Seen",
            snapshot={"runtime_minutes": 100},
        )
        show = WatchTitle(
            media_type="tv",
            tmdb_id=200,
            title="Ongoing",
            state="watching",
            snapshot={
                "episode_runtime_minutes": 25,
                "seasons": [{"season_number": 1, "episode_count": 8}],
            },
        )
        done = WatchTitle(media_type="movie", tmdb_id=300, title="Done", snapshot={})
        session.add_all([stopped, show, done])
        await session.flush()
        session.add_all(
            [
                Watch(
                    title_id=stopped.id, watched_on=date(2026, 12, 10), minutes_in=40
                ),
                Watch(
                    title_id=show.id, watched_on=date(2026, 12, 11), season=1, episode=3
                ),
                Watch(title_id=done.id, watched_on=date(2026, 12, 12)),
            ]
        )
        for media, tmdb_id, vote, extra in (
            ("movie", 100, 9.0, {}),
            ("movie", 300, 9.5, {"runtime_minutes": 90}),
            ("movie", 400, 8.0, {"runtime_minutes": 50}),
            ("movie", 500, 7.0, {"runtime_minutes": 50}),
            ("tv", 600, 6.0, {"episode_runtime_minutes": 45}),
        ):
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
                    services=["prime"],
                )
            )
        await session.commit()
    return stopped.id


@pytest.mark.asyncio
async def test_the_job_builds_the_queue_from_the_log_and_the_pool(
    sessionmaker_for_test,
):
    title_id = await _seed(sessionmaker_for_test)
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 200, response.text
    assert response.json() == {
        "ok": True,
        "entries": 3,
        "slots_used": 3,
        "carried": 2,
        "new": 1,
    }
    rows = await _queue(sessionmaker_for_test)
    # Stopped film (100 - 40 = 60 minutes left: 1 slot), then the show (1 slot);
    # then the best new pick that fits. The finished film and the carried film
    # are not new picks.
    assert [(r.kind, r.tmdb_id, r.slots_used) for r in rows] == [
        ("carry", 100, 1),
        ("carry", 200, 1),
        ("new", 400, 1),
    ]
    assert rows[0].title_id == title_id
    assert rows[1].season == 1 and rows[1].episode == 4 and rows[1].episodes == 2
    assert 300 not in {r.tmdb_id for r in rows}


@pytest.mark.asyncio
async def test_an_empty_pool_is_a_skip_and_keeps_the_queue(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        await watching_queue.replace_queue(session, [_entry(1, 1)], NOW)
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "skipped": "pool empty"}
    assert [r.tmdb_id for r in await _queue(sessionmaker_for_test)] == [1]


@pytest.mark.asyncio
async def test_a_second_call_while_one_runs_is_a_409(sessionmaker_for_test):
    lock = asyncio.Lock()
    async with _client(sessionmaker_for_test, lock) as client, lock:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 409


@pytest.mark.asyncio
async def test_the_job_requires_a_session(sessionmaker_for_test):
    async with _client(sessionmaker_for_test, signed_in=False) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_a_failed_build_is_a_502_and_keeps_last_weeks_queue(
    sessionmaker_for_test, monkeypatch
):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        await watching_queue.replace_queue(session, [_entry(1, 1)], NOW)

    def broken(*_args, **_kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(watching_queue, "plan", broken)
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 502
    assert [r.tmdb_id for r in await _queue(sessionmaker_for_test)] == [1]


# --- the title's snapshot and the pool's (#1283) --------------------------------


def test_a_stopped_film_takes_its_runtime_from_the_pool_snapshot():
    film = _log("movie", 10, [_stopped(30)])
    (carry,), _ = classify([film], {}, {("movie", 10): {"runtime_minutes": 180}})
    assert (carry.minutes, carry.slots_used) == (150, 3)


def test_the_pools_snapshot_wins_over_the_titles_own():
    film = _log("movie", 10, [_stopped(30)], {"runtime_minutes": 90})
    (carry,), _ = classify([film], {}, {("movie", 10): {"runtime_minutes": 180}})
    assert carry.minutes == 150


def test_an_empty_pool_value_does_not_hide_the_titles_own():
    film = _log("movie", 10, [_stopped(30)], {"runtime_minutes": 90})
    (carry,), _ = classify([film], {}, {("movie", 10): {"runtime_minutes": None}})
    assert carry.minutes == 60


def test_a_show_rolls_into_the_next_season_on_the_pools_counts():
    show = _log("tv", 20, [_ep(1, 3)], state="watching")
    pooled = {
        "episode_runtime_minutes": 50,
        "seasons": [
            {"season_number": 1, "episode_count": 3},
            {"season_number": 2, "episode_count": 6},
        ],
    }
    (carry,), _ = classify([show], {}, {("tv", 20): pooled})
    assert (carry.season, carry.episode, carry.minutes) == (2, 1, 50)


def test_plan_hands_classify_the_pool_snapshots():
    film = _log("movie", 10, [_stopped(30)])
    pool = [_pool("movie", 10, runtime_minutes=180)]
    built = watching_queue.plan([film], pool, EMPTY_TASTE, TODAY)
    assert [(e.kind, e.minutes) for e in built.entries] == [("carry", 150)]


async def _logged_without_snapshot(factory):
    """Titles logged before #1283: a pool film, a disc film and one in neither."""
    async with factory() as session:
        item = Item(
            type=ItemType.MOVIE,
            title="On Disc",
            status=ItemStatus.BACKLOG,
            external_source="tmdb",
            external_id="2",
            source_metadata={"runtime_minutes": 111},
        )
        session.add(item)
        await session.flush()
        session.add_all(
            [
                WatchTitle(media_type="movie", tmdb_id=1, title="Streamed"),
                WatchTitle(
                    media_type="movie", tmdb_id=2, title="On Disc", item_id=item.id
                ),
                WatchTitle(media_type="movie", tmdb_id=3, title="Nowhere"),
            ]
        )
        await session.commit()


async def _snapshots(factory) -> dict[int, dict]:
    async with factory() as session:
        return {
            row.tmdb_id: row.snapshot
            for row in await session.scalars(select(WatchTitle))
        }


@pytest.mark.asyncio
async def test_the_job_fills_the_snapshots_of_titles_logged_earlier(
    sessionmaker_for_test,
):
    await _logged_without_snapshot(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            StreamingPool(
                media_type="movie",
                tmdb_id=1,
                snapshot={"genres": ["Drama"]},
                services=["prime"],
            )
        )
        await session.commit()
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 200, response.text
    assert await _snapshots(sessionmaker_for_test) == {
        1: {"genres": ["Drama"]},
        2: {"runtime_minutes": 111},
        3: {},
    }


@pytest.mark.asyncio
async def test_an_empty_pool_still_fills_from_the_discs(sessionmaker_for_test):
    await _logged_without_snapshot(sessionmaker_for_test)
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.json() == {"ok": True, "skipped": "pool empty"}
    assert (await _snapshots(sessionmaker_for_test))[2] == {"runtime_minutes": 111}


@pytest.mark.asyncio
async def test_a_failed_build_keeps_the_filled_snapshots(
    sessionmaker_for_test, monkeypatch
):
    await _logged_without_snapshot(sessionmaker_for_test)

    async def broken(*_args, **_kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(watching_queue, "build", broken)
    async with _client(sessionmaker_for_test) as client:
        response = await client.post("/api/watching/jobs/queue")
    assert response.status_code == 502
    assert (await _snapshots(sessionmaker_for_test))[2] == {"runtime_minutes": 111}
