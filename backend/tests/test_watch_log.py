"""The watch log's one writer (#1061): its pure rules, and how it keeps a
linked disc's playthroughs and rating in step."""

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

import shelf.playthroughs as pt
import watch_log as wl
from models import (
    Item,
    ItemStatus,
    ItemType,
    Playthrough,
    StreamingPool,
    Watch,
    WatchTitle,
)
from tests.test_watch_log_routes import client_for as items_client
from tests.test_watch_routes import client_for as log_client

FIXTURES = Path(__file__).parent / "fixtures" / "watching"
TODAY = date(2026, 12, 14)
D1 = date(2026, 11, 1)
D2 = date(2026, 12, 1)
D3 = date(2026, 12, 10)


# --- Pure rules. -----------------------------------------------------------


def test_a_first_finish_moves_the_status_and_a_rewatch_adds_a_past_run():
    assert wl.finish_move("backlog") == "apply_status"
    assert wl.finish_move("active") == "apply_status"
    assert wl.finish_move("abandoned") == "apply_status"
    assert wl.finish_move("finished") == "add_past"


def test_pushing_watches_onto_an_item_finishes_the_latest_last():
    watches = [(D3, "c"), (D1, "a"), (D2, "b")]
    assert wl.push_order(watches, "backlog") == [
        ("a", "add_past"),
        ("b", "add_past"),
        ("c", "apply_status"),
    ]
    assert wl.push_order(watches, "finished") == [
        ("a", "add_past"),
        ("b", "add_past"),
        ("c", "add_past"),
    ]
    assert wl.push_order([], "backlog") == []


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"watched_on": date(2026, 12, 16)}, "has not happened yet"),
        ({"minutes_in": 0}, "minutes"),
        ({"season": 1, "episode": 2}, "film"),
        ({"media_type": "tv", "minutes_in": 30}, "show"),
        ({"media_type": "tv", "season": 0, "episode": 1}, "starts at 1"),
        ({"media_type": "tv", "season": 1, "episode": 0}, "starts at 1"),
        ({"media_type": "tv", "episode": 4}, "needs its season"),
    ],
)
def test_check_watch_refuses_what_a_watch_cannot_be(kwargs, message):
    args = {"media_type": "movie", "watched_on": D2, "today": TODAY} | kwargs
    with pytest.raises(wl.WatchLogError, match=message):
        wl.check_watch(**args)


def test_check_watch_takes_a_film_stop_and_a_show_episode():
    wl.check_watch(media_type="movie", watched_on=D2, today=TODAY, minutes_in=40)
    wl.check_watch(media_type="tv", watched_on=TODAY, today=TODAY, season=1, episode=3)


@pytest.mark.parametrize("rating", [0, 11])
def test_a_rating_outside_one_to_ten_is_refused(rating):
    with pytest.raises(wl.WatchLogError):
        wl.check_rating(rating)


# --- Database side. --------------------------------------------------------


async def _title(session, tmdb_id=438631) -> WatchTitle:
    title = WatchTitle(media_type="movie", tmdb_id=tmdb_id, title="Dune")
    session.add(title)
    await session.flush()
    return title


async def _film(
    session, *, status=ItemStatus.BACKLOG, tmdb_id=438631
) -> tuple[WatchTitle, Item]:
    """A film title linked to its disc item."""
    item = Item(type=ItemType.MOVIE, title="Dune", status=status)
    session.add(item)
    await session.flush()
    title = await _title(session, tmdb_id)
    title.item_id = item.id
    await session.flush()
    return title, item


async def _watches(session, title) -> list[Watch]:
    rows = await session.execute(
        select(Watch).where(Watch.title_id == title.id).order_by(Watch.watched_on)
    )
    return list(rows.scalars())


async def _runs(session, item) -> list[pt.Run]:
    return [pt._as_run(row) for row in await pt.load_rows(session, item.id)]


@pytest.mark.asyncio
async def test_a_first_finish_of_a_linked_film_finishes_the_item(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        watch = await wl.log_watch(session, title, D2, where="prime", today=TODAY)
        assert item.status == ItemStatus.FINISHED
        runs = await _runs(session, item)
        assert [(r.outcome, r.finished_on) for r in runs] == [("finished", D2)]
        assert item.times_completed == 1
        run_row = (await pt.load_rows(session, item.id))[0]
        assert watch.playthrough_id == run_row.id
        assert watch.minutes_in is None
        assert watch.where_watched == "prime"


@pytest.mark.asyncio
async def test_a_rewatch_adds_a_past_run_and_counts(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.log_watch(session, title, D2, today=TODAY)
        assert item.status == ItemStatus.FINISHED
        assert item.times_completed == 2
        assert item.finished_at == D2
        watches = await _watches(session, title)
        assert len(watches) == 2
        assert all(w.playthrough_id is not None for w in watches)
        assert len({w.playthrough_id for w in watches}) == 2


@pytest.mark.asyncio
async def test_a_same_day_replay_finish_is_never_a_misclick(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.log_watch(session, title, D1, today=TODAY)
        # The status control opens a replay today; the log then finishes it.
        await pt.apply_status(session, item, ItemStatus.ACTIVE, TODAY)
        await wl.log_watch(session, title, TODAY, today=TODAY)
        assert item.times_completed == 2
        assert item.status == ItemStatus.FINISHED


@pytest.mark.asyncio
async def test_finishing_a_stopped_film_closes_that_row(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        stopped = await wl.log_watch(session, title, D1, minutes_in=45, today=TODAY)
        # A stop leaves the item alone.
        assert item.status == ItemStatus.BACKLOG
        assert await _runs(session, item) == []
        # A second stop moves the same row on.
        again = await wl.log_watch(session, title, D2, minutes_in=70, today=TODAY)
        assert again.id == stopped.id
        assert again.minutes_in == 70
        finished = await wl.log_watch(session, title, D3, today=TODAY)
        assert finished.id == stopped.id
        assert finished.minutes_in is None
        assert finished.watched_on == D3
        assert len(await _watches(session, title)) == 1
        assert item.times_completed == 1


@pytest.mark.asyncio
async def test_an_unlinked_film_logs_without_an_item(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        watch = await wl.log_watch(session, title, D2, note="Loud.", today=TODAY)
        assert watch.playthrough_id is None
        assert watch.note == "Loud."
        assert (await session.scalar(select(Playthrough.id))) is None


@pytest.mark.asyncio
async def test_set_rating_writes_both_copies(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.set_rating(session, title, 9)
        assert (title.rating, item.rating) == (9, 9)
        await wl.set_rating(session, title, None)
        assert (title.rating, item.rating) == (None, None)
        unlinked = await _title(session, 1)
        await wl.set_rating(session, unlinked, 7)
        assert unlinked.rating == 7


@pytest.mark.asyncio
async def test_linking_pushes_the_rating_and_watches_onto_the_item(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.log_watch(session, title, D2, today=TODAY)
        await wl.set_rating(session, title, 8)
        # A stopped watch is not a finish and is not pushed.
        await wl.log_watch(session, title, D3, minutes_in=20, today=TODAY)
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.flush()

        await wl.link(session, title, item, today=TODAY)

        assert title.item_id == item.id
        assert item.rating == 8
        assert item.status == ItemStatus.FINISHED
        assert item.times_completed == 2
        assert item.finished_at == D2
        watches = await _watches(session, title)
        finished = [w for w in watches if w.minutes_in is None]
        assert all(w.playthrough_id is not None for w in finished)


@pytest.mark.asyncio
async def test_linking_an_already_finished_disc_adds_past_runs(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        await wl.log_watch(session, title, D2, today=TODAY)
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.FINISHED)
        session.add(item)
        await session.flush()
        await pt.apply_status(session, item, ItemStatus.ACTIVE, D1)
        await pt.apply_status(session, item, ItemStatus.FINISHED, D1)
        await wl.link(session, title, item, today=TODAY)
        assert item.times_completed == 2


@pytest.mark.asyncio
async def test_a_link_is_refused_where_it_cannot_hold(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        other = await _title(session, 2)
        # The item already has a title.
        with pytest.raises(wl.WatchLogError):
            await wl.link(session, other, item, today=TODAY)
        # The title already has an item.
        spare = Item(type=ItemType.MOVIE, title="Spare", status=ItemStatus.BACKLOG)
        game = Item(type=ItemType.GAME, title="Hades", status=ItemStatus.BACKLOG)
        session.add_all([spare, game])
        await session.flush()
        with pytest.raises(wl.WatchLogError):
            await wl.link(session, title, spare, today=TODAY)
        # Only a film links to a film item.
        with pytest.raises(wl.WatchLogError):
            await wl.link(session, other, game, today=TODAY)
        show = WatchTitle(media_type="tv", tmdb_id=3, title="Show")
        session.add(show)
        await session.flush()
        with pytest.raises(wl.WatchLogError):
            await wl.link(session, show, spare, today=TODAY)


@pytest.mark.asyncio
async def test_the_item_status_control_adds_a_linked_disc_watch(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.item_status(session, item, title, ItemStatus.ACTIVE, TODAY)
        assert await _watches(session, title) == []
        await wl.item_status(
            session, item, title, ItemStatus.FINISHED, TODAY, note="Again."
        )
        [watch] = await _watches(session, title)
        assert (watch.watched_on, watch.where_watched) == (TODAY, "disc")
        assert watch.playthrough_id is not None
        assert watch.note == "Again."


@pytest.mark.asyncio
async def test_the_item_status_control_closes_a_stopped_watch(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        stopped = await wl.log_watch(
            session, title, D1, minutes_in=30, where="hbo_max", today=TODAY
        )
        await wl.item_status(session, item, title, ItemStatus.FINISHED, TODAY)
        [watch] = await _watches(session, title)
        assert watch.id == stopped.id
        assert watch.minutes_in is None
        assert watch.watched_on == TODAY
        assert watch.where_watched == "hbo_max"


@pytest.mark.asyncio
async def test_item_run_edits_keep_the_watch_in_step(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.item_add_past(session, item, title, D1, D2)
        [watch] = await _watches(session, title)
        assert watch.watched_on == D2
        # An undated past run has no day to log.
        await wl.item_add_past(session, item, title, None, None)
        assert len(await _watches(session, title)) == 1
        assert item.times_completed == 2

        number = next(
            r.number for r in await _runs(session, item) if r.finished_on == D2
        )
        await wl.item_edit_dates(session, item, title, number, {"finished_on": D3})
        await session.refresh(watch)
        assert watch.watched_on == D3
        await wl.item_edit_dates(session, item, title, number, {"finished_on": None})
        assert await _watches(session, title) == []

        await wl.item_add_past(session, item, title, None, D1)
        number = next(
            r.number for r in await _runs(session, item) if r.finished_on == D1
        )
        assert len(await _watches(session, title)) == 1
        await wl.item_delete_run(session, item, number)
        left = await session.scalar(
            select(func.count()).select_from(Watch).where(Watch.title_id == title.id)
        )
        assert left == 0


@pytest.mark.asyncio
async def test_a_past_run_leaves_a_stopped_watch_open(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        stopped = await wl.log_watch(
            session, title, D3, minutes_in=40, where="prime", today=TODAY
        )
        await wl.item_add_past(session, item, title, D1, D1)
        watches = await _watches(session, title)
        assert len(watches) == 2
        await session.refresh(stopped)
        assert stopped.minutes_in == 40
        assert stopped.playthrough_id is None
        old = next(w for w in watches if w.id != stopped.id)
        assert (old.watched_on, old.where_watched) == (D1, "disc")


@pytest.mark.asyncio
async def test_an_undated_run_given_a_finish_becomes_a_watch(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.item_add_past(session, item, title, None, None)
        assert await _watches(session, title) == []
        [run] = await _runs(session, item)
        await wl.item_edit_dates(session, item, title, run.number, {"finished_on": D2})
        [watch] = await _watches(session, title)
        assert watch.watched_on == D2
        assert watch.playthrough_id is not None


@pytest.mark.asyncio
async def test_linking_a_rated_disc_rates_an_unrated_title(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = Item(
            type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG, rating=8
        )
        session.add(item)
        title = await _title(session)
        await wl.link(session, title, item, today=TODAY)
        assert (title.rating, item.rating) == (8, 8)


@pytest.mark.asyncio
async def test_a_finish_dated_before_a_stop_leaves_the_stop(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        stopped = await wl.log_watch(
            session, title, D3, minutes_in=40, where="prime", today=TODAY
        )
        await wl.item_status(session, item, title, ItemStatus.FINISHED, TODAY, on=D2)
        assert len(await _watches(session, title)) == 2
        await session.refresh(stopped)
        assert stopped.minutes_in == 40


@pytest.mark.asyncio
async def test_log_watch_finish_dated_before_a_stop_leaves_the_stop(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title, _ = await _film(session)
        stopped = await wl.log_watch(
            session, title, D3, minutes_in=40, where="prime", today=TODAY
        )
        await wl.log_watch(session, title, D2, today=TODAY)
        assert len(await _watches(session, title)) == 2
        await session.refresh(stopped)
        assert stopped.minutes_in == 40
        assert stopped.watched_on == D3


@pytest.mark.asyncio
async def test_linking_a_disc_in_progress_keeps_its_open_run(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        await wl.log_watch(session, title, D1, where="prime", today=TODAY)
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.flush()
        await pt.apply_status(session, item, ItemStatus.ACTIVE, TODAY)
        await wl.link(session, title, item, today=TODAY)
        assert item.status == ItemStatus.ACTIVE
        assert item.times_completed == 1


# --- Linking a disc that already has finished runs (#1062). -----------------


async def _shelf_film(session, *finished_on: date) -> Item:
    """An unlinked disc item with one finished run per day."""
    item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
    session.add(item)
    await session.flush()
    for day in finished_on:
        await pt.add_past(session, item, None, day)
    return item


@pytest.mark.asyncio
async def test_linking_makes_a_disc_watch_for_each_finished_run(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        item = await _shelf_film(session, D1, D3)
        await wl.link(session, title, item, today=TODAY)
        watches = await _watches(session, title)
        assert [(w.watched_on, w.where_watched) for w in watches] == [
            (D1, "disc"),
            (D3, "disc"),
        ]
        runs = {row.id for row in await pt.load_rows(session, item.id)}
        assert {w.playthrough_id for w in watches} == runs
        assert item.times_completed == 2


@pytest.mark.asyncio
async def test_linking_counts_a_same_day_finish_once(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        await wl.log_watch(session, title, D2, where="prime", today=TODAY)
        item = await _shelf_film(session, D2)
        assert item.times_completed == 1
        await wl.link(session, title, item, today=TODAY)
        [watch] = await _watches(session, title)
        assert watch.where_watched == "prime"
        [run] = await pt.load_rows(session, item.id)
        assert watch.playthrough_id == run.id
        assert item.times_completed == 1


@pytest.mark.asyncio
async def test_linking_a_mix_matches_adds_and_pushes(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        await wl.log_watch(session, title, D2, today=TODAY)  # matches a run
        await wl.log_watch(session, title, D3, today=TODAY)  # no run: pushed
        item = await _shelf_film(session, D1, D2)  # D1 has no watch
        await wl.link(session, title, item, today=TODAY)
        watches = await _watches(session, title)
        assert [w.watched_on for w in watches] == [D1, D2, D3]
        assert [w.where_watched for w in watches] == ["disc", None, None]
        assert all(w.playthrough_id is not None for w in watches)
        assert len({w.playthrough_id for w in watches}) == 3
        assert item.times_completed == 3


@pytest.mark.asyncio
async def test_lock_title_gets_or_creates_one_row(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        made = await wl.lock_title(
            session, "movie", 438631, title="Dune", year=2021, poster_url="u"
        )
        assert (made.title, made.year, made.poster_url) == ("Dune", 2021, "u")
        again = await wl.lock_title(session, "movie", 438631, title="Other")
        assert again.id == made.id
        assert again.title == "Dune"
        count = await session.scalar(select(func.count()).select_from(WatchTitle))
        assert count == 1


@pytest.mark.asyncio
async def test_seen_before_rates_the_title_and_writes_no_watch(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title, item = await _film(session)
        await wl.mark_seen_before(session, title, 8)
        assert (title.seen_before, title.rating, item.rating) == (True, 8, 8)
        assert await _watches(session, title) == []
        with pytest.raises(wl.WatchLogError):
            await wl.mark_seen_before(session, title, None)


@pytest.mark.asyncio
async def test_a_watch_with_no_run_is_deleted_and_one_with_a_run_is_refused(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        plain = await wl.log_watch(session, title, D1, today=TODAY)
        await wl.delete_watch(session, plain)
        assert await _watches(session, title) == []
        linked_title, _ = await _film(session, tmdb_id=9)
        run_watch = await wl.log_watch(session, linked_title, D1, today=TODAY)
        with pytest.raises(wl.WatchLogError, match="run"):
            await wl.delete_watch(session, run_watch)
        assert len(await _watches(session, linked_title)) == 1


# --- #1153: privacy follows the link. -----------------------------------------


async def _linkable(session, *, title_public, item_public):
    title = await _title(session)
    title.is_public = title_public
    item = Item(
        type=ItemType.MOVIE,
        title="Dune",
        status=ItemStatus.BACKLOG,
        is_public=item_public,
    )
    session.add(item)
    await session.flush()
    return title, item


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("title_public", "item_public", "expected"),
    [
        (True, False, False),
        (True, True, True),
        (False, True, False),
        (False, False, False),
    ],
)
async def test_linking_never_widens_a_titles_visibility(
    sessionmaker_for_test, title_public, item_public, expected
):
    async with sessionmaker_for_test() as session:
        title, item = await _linkable(
            session, title_public=title_public, item_public=item_public
        )
        await wl.link(session, title, item, today=TODAY)
        assert title.is_public is expected


@pytest.mark.asyncio
@pytest.mark.parametrize("data", ["rating", "finished", "stopped"])
async def test_link_refuses_private_data_onto_a_public_item(
    sessionmaker_for_test, data
):
    async with sessionmaker_for_test() as session:
        title, item = await _linkable(session, title_public=False, item_public=True)
        if data == "rating":
            title.rating = 3
        else:
            minutes_in = 40 if data == "stopped" else None
            session.add(
                Watch(title_id=title.id, watched_on=TODAY, minutes_in=minutes_in)
            )
        await session.flush()
        rating = title.rating
        with pytest.raises(wl.WatchLogError, match="private"):
            await wl.link(session, title, item, today=TODAY)
        assert title.item_id is None
        assert (title.rating, item.rating, item.times_completed) == (rating, None, 0)


@pytest.mark.asyncio
async def test_a_new_title_is_private_by_default(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        assert title.is_public is False


@pytest.mark.asyncio
@pytest.mark.parametrize(("item_public", "expected"), [(False, False), (True, True)])
async def test_unlinking_a_private_item_makes_its_title_private(
    sessionmaker_for_test, item_public, expected
):
    async with sessionmaker_for_test() as session:
        title, item = await _linkable(
            session, title_public=True, item_public=item_public
        )
        await wl.link(session, title, item, today=TODAY)
        await wl.unlink_item(session, item)
        assert title.item_id is None
        assert title.is_public is expected


# --- TV progress (#1064). ---------------------------------------------------

COUNTS = {1: 3, 2: 2}


def test_next_episode_follows_the_highest_logged_not_the_latest():
    logged = [(1, 1), (1, 2), (2, 1), (1, 1)]  # a rewatch of 1x1 is last
    assert wl.next_episode(logged) == (2, 2)


def test_next_episode_starts_at_the_first_and_skips_specials():
    assert wl.next_episode([]) == (1, 1)
    assert wl.next_episode([(0, 5)]) == (1, 1)
    assert wl.next_episode([(0, 5), (1, 1)]) == (1, 2)


def test_next_episode_rolls_to_the_next_season_and_ends():
    assert wl.next_episode([(1, 3)], COUNTS) == (2, 1)
    assert wl.next_episode([(2, 2)], COUNTS) is None


def test_an_empty_trailing_season_is_not_a_next_season():
    raw = json.loads((FIXTURES / "detail_tv_severance.json").read_text())
    counts = {
        s["season_number"]: s["episode_count"]
        for s in raw["seasons"]
        if s["season_number"] > 0
    }
    assert counts[3] == 0
    assert wl.next_episode([(2, 10)], counts) is None


def test_progress_count_is_the_position_of_the_highest_episode():
    assert wl.progress_count([], COUNTS) == 0
    assert wl.progress_count([(0, 9), (1, 2)], COUNTS) == 2
    assert wl.progress_count([(2, 1), (1, 1)], COUNTS) == 4


NOW = datetime(2026, 12, 17, tzinfo=UTC)


def test_snapshot_refreshes_at_the_cached_episode_count():
    fresh = NOW - timedelta(days=1)
    assert not wl.snapshot_refresh_due(4, 5, fresh, NOW)
    assert wl.snapshot_refresh_due(5, 5, fresh, NOW)
    assert wl.snapshot_refresh_due(6, 5, fresh, NOW)


def test_snapshot_refreshes_after_thirty_days_or_when_never_fetched():
    assert not wl.snapshot_refresh_due(0, 5, NOW - timedelta(days=30), NOW)
    assert wl.snapshot_refresh_due(0, 5, NOW - timedelta(days=31), NOW)
    assert wl.snapshot_refresh_due(0, 5, None, NOW)
    assert wl.snapshot_refresh_due(0, None, NOW, NOW)


def test_a_show_state_is_watching_finished_or_dropped():
    for state in ("watching", "finished", "dropped", None):
        wl.check_state("tv", state)
    with pytest.raises(wl.WatchLogError):
        wl.check_state("tv", "paused")
    with pytest.raises(wl.WatchLogError):
        wl.check_state("movie", "watching")


@pytest.mark.asyncio
async def test_set_state_writes_a_show_and_refuses_a_film(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        show = await wl.lock_title(session, "tv", 100088, title="The Last of Us")
        await wl.set_state(session, show, "dropped")
        assert show.state == "dropped"
        film = await wl.lock_title(session, "movie", 603, title="The Matrix")
        with pytest.raises(wl.WatchLogError):
            await wl.set_state(session, film, "watching")


# --- The title's snapshot (#1283). -----------------------------------------

DISC_META = {"genres": ["Science Fiction"], "runtime_minutes": 155}
POOL_META = {"keywords": ["desert"], "runtime_minutes": 156}
DUNE_LOG = {"tmdb_id": 438631, "title": "Dune"}


async def _pool_row(factory, snapshot=POOL_META, media="movie", tmdb_id=438631):
    async with factory() as session:
        session.add(
            StreamingPool(
                media_type=media,
                tmdb_id=tmdb_id,
                snapshot=snapshot,
                services=["prime"],
            )
        )
        await session.commit()


async def _disc(
    factory,
    *,
    source="tmdb",
    linked=True,
    snapshot=None,
    external_id="438631",
    meta=DISC_META,
) -> str:
    """A disc item with TMDB metadata, and its title when `linked`."""
    async with factory() as session:
        item = Item(
            type=ItemType.MOVIE,
            title="Dune",
            status=ItemStatus.BACKLOG,
            external_source=source,
            external_id=external_id,
            source_metadata=meta,
        )
        session.add(item)
        await session.flush()
        if linked:
            session.add(
                WatchTitle(
                    media_type="movie",
                    tmdb_id=438631,
                    title="Dune",
                    item_id=item.id,
                    snapshot=snapshot or {},
                )
            )
        await session.commit()
        return str(item.id)


async def _snapshot(factory) -> dict:
    async with factory() as session:
        return (await session.scalars(select(WatchTitle.snapshot))).one()


@pytest.mark.asyncio
async def test_logging_a_film_fills_its_snapshot_from_the_pool(sessionmaker_for_test):
    await _pool_row(sessionmaker_for_test)
    async with log_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE_LOG, "mode": "watched"}
        )
    assert response.status_code == 200, response.text
    assert await _snapshot(sessionmaker_for_test) == POOL_META


@pytest.mark.asyncio
async def test_logging_a_disc_film_merges_the_pool_over_the_disc_over_the_title(
    sessionmaker_for_test,
):
    await _disc(sessionmaker_for_test, snapshot={"kept": 1, "runtime_minutes": 1})
    await _pool_row(sessionmaker_for_test)
    async with log_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE_LOG, "mode": "stopped", "minutes_in": 9}
        )
    assert response.status_code == 200, response.text
    assert await _snapshot(sessionmaker_for_test) == {
        "kept": 1,
        "genres": ["Science Fiction"],
        "keywords": ["desert"],
        "runtime_minutes": 156,
    }


@pytest.mark.asyncio
async def test_a_disc_that_is_not_from_tmdb_gives_no_snapshot(sessionmaker_for_test):
    await _disc(sessionmaker_for_test, source="manual")
    async with log_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE_LOG, "mode": "watched"}
        )
    assert response.status_code == 200, response.text
    assert await _snapshot(sessionmaker_for_test) == {}


@pytest.mark.asyncio
async def test_rating_a_film_seen_before_fills_its_snapshot(sessionmaker_for_test):
    await _pool_row(sessionmaker_for_test)
    async with log_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/watch/log", json={**DUNE_LOG, "mode": "seen_before", "rating": 7}
        )
    assert response.status_code == 200, response.text
    assert await _snapshot(sessionmaker_for_test) == POOL_META


@pytest.mark.asyncio
async def test_rating_a_linked_disc_fills_its_title_snapshot(sessionmaker_for_test):
    item_id = await _disc(sessionmaker_for_test)
    async with items_client(sessionmaker_for_test) as client:
        response = await client.patch(f"/api/items/{item_id}", json={"rating": 8})
    assert response.status_code == 200, response.text
    assert await _snapshot(sessionmaker_for_test) == DISC_META


@pytest.mark.asyncio
async def test_linking_a_disc_fills_the_title_snapshot(sessionmaker_for_test):
    item_id = await _disc(sessionmaker_for_test, linked=False)
    await _pool_row(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        title = await _title(session)
        item = await session.get(Item, uuid.UUID(item_id))
        assert item is not None
        await wl.link(session, title, item, today=TODAY)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == {**DISC_META, **POOL_META}


@pytest.mark.asyncio
@pytest.mark.parametrize("existing", [False, True])
async def test_bulk_linking_a_new_disc_fills_the_title_snapshot(
    sessionmaker_for_test, existing
):
    item_id = await _disc(sessionmaker_for_test, linked=False)
    async with sessionmaker_for_test() as session:
        if existing:
            await _title(session)
        item = await session.get(Item, uuid.UUID(item_id))
        assert item is not None
        await wl.link_new_items(session, [item], today=TODAY)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == DISC_META


@pytest.mark.asyncio
async def test_empty_values_never_overwrite_the_snapshot(sessionmaker_for_test):
    held = {"genres": ["Drama"], "overview": "Sand.", "runtime_minutes": 1}
    await _disc(
        sessionmaker_for_test,
        snapshot=held,
        meta={"genres": [], "overview": "", "runtime_minutes": 155},
    )
    await _pool_row(sessionmaker_for_test, {"runtime_minutes": None, "genres": []})
    async with sessionmaker_for_test() as session:
        await wl.fill_snapshots(session)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == {**held, "runtime_minutes": 155}


@pytest.mark.asyncio
@pytest.mark.parametrize("batch", [False, True])
async def test_a_disc_relinked_to_another_film_gives_no_snapshot(
    sessionmaker_for_test, batch
):
    await _disc(sessionmaker_for_test, external_id="999")
    async with sessionmaker_for_test() as session:
        title = (await session.scalars(select(WatchTitle))).one()
        if batch:
            await wl.fill_snapshots(session)
        else:
            await wl.fill_snapshot(session, title)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == {}


@pytest.mark.asyncio
async def test_a_stale_title_does_not_overwrite_a_newer_snapshot(
    sessionmaker_for_test,
):
    await _pool_row(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        await _title(session)
        await session.commit()
    async with sessionmaker_for_test() as session:
        stale = (await session.scalars(select(WatchTitle))).one()
        await session.commit()
        async with sessionmaker_for_test() as other:
            newer = (await other.scalars(select(WatchTitle))).one()
            newer.snapshot = {"newer": 1}
            await other.commit()
        await wl.fill_snapshot(session, stale)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == {"newer": 1, **POOL_META}


@pytest.mark.asyncio
async def test_bulk_linking_fills_a_new_title_from_the_pool(sessionmaker_for_test):
    item_id = await _disc(sessionmaker_for_test, linked=False, meta={})
    await _pool_row(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, uuid.UUID(item_id))
        assert item is not None
        await wl.link_new_items(session, [item], today=TODAY)
        await session.commit()
    assert await _snapshot(sessionmaker_for_test) == POOL_META


@pytest.mark.parametrize("key", ["runtime_minutes", "episode_runtime_minutes"])
def test_a_zero_runtime_is_empty(key):
    assert wl.stored_values({key: 0, "vote_count": 0}) == {"vote_count": 0}
