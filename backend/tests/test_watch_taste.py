"""Log titles in the admin taste profile (#1067, story 8 of the watching spike).

The builder is pure over WatchTitle and Watch rows; the loader and the Play Next
route run against a real Postgres. The public set must not move.
"""

import uuid
from datetime import date

import pytest
from sqlalchemy import func, select

import watch_log
import watching_queue
from models import (
    PUBLIC_REVISION_TABLES,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PickEvent,
    StreamingPool,
    Watch,
    WatchTitle,
)
from shelf import picker
from shelf.picker import PickerItem, build_taste
from shelf.picker_routes import load_log_items, to_log_picker_item
from taste import BASE_WEIGHTS, FINISHED_FLOOR, engagement, is_reference, taste_weights
from watching_queue import candidate_entries

D1, D2, D3 = date(2026, 1, 5), date(2026, 2, 5), date(2026, 3, 5)
TODAY = date(2026, 11, 9)

SEASONS = [
    {"season_number": 0, "episode_count": 3},
    {"season_number": 1, "episode_count": 8},
    {"season_number": 2, "episode_count": 10},
]
TV_SNAPSHOT = {
    "genres": ["Drama"],
    "keywords": ["dystopia"],
    "community_score": 8.1,
    "community_votes": 900,
    "episode_runtime_minutes": 50,
    "seasons": SEASONS[1:],
    "number_of_episodes": 18,
}
FILM_SNAPSHOT = {
    "genres": ["Science Fiction"],
    "keywords": ["desert"],
    "runtime_minutes": 155,
    "community_score": 7.8,
    "community_votes": 5000,
}


def _title(media_type="movie", **fields) -> WatchTitle:
    base = {
        "id": uuid.uuid4(),
        "media_type": media_type,
        "tmdb_id": 1,
        "title": "Dune",
        "year": 2021,
        "snapshot": FILM_SNAPSHOT if media_type == "movie" else TV_SNAPSHOT,
        "rating": None,
        "seen_before": False,
        "state": None,
        "item_id": None,
    }
    return WatchTitle(**{**base, **fields})


def _watch(on=D1, minutes_in=None, season=None, episode=None) -> Watch:
    return Watch(
        title_id=uuid.uuid4(),
        watched_on=on,
        minutes_in=minutes_in,
        season=season,
        episode=episode,
    )


# --- The builder (pure) ------------------------------------------------------


def test_a_watched_film_is_a_finished_movie_item_with_tmdb_facets():
    built = to_log_picker_item(_title(rating=9), [_watch(D1), _watch(D3)])
    assert (built.type, built.status, built.owned) == ("movie", "finished", False)
    assert built.finished_at == D3 and built.started_at == D1
    assert built.source == "tmdb" and built.external_id is None
    assert built.tags == (("genres", "Science Fiction"), ("keywords", "desert"))
    assert built.runtime_minutes == 155.0
    assert built.community_score == 78.0
    assert built.rating == 9 and built.favorite is False and built.pinned is False


def test_a_seen_before_title_counts_as_finished_and_weighs():
    built = to_log_picker_item(_title(rating=7, seen_before=True), [])
    assert built.status == "finished" and built.finished_at is None
    weights = taste_weights([built], TODAY)
    assert weights[built.id] >= FINISHED_FLOOR
    assert is_reference(built)


def test_a_film_stopped_part_way_is_paused_and_a_bare_title_is_backlog():
    stopped = to_log_picker_item(_title(), [_watch(minutes_in=40)])
    assert stopped.status == "paused" and stopped.finished_at is None
    bare = to_log_picker_item(_title(), [])
    assert bare.status == "backlog" and not is_reference(bare)


def test_a_show_maps_state_and_counts_episodes_without_specials():
    watches = [_watch(D1, season=1, episode=3), _watch(D2, season=2, episode=2)]
    watches.append(_watch(D3, season=0, episode=2))
    show = to_log_picker_item(_title("tv", state="watching"), watches)
    assert (show.type, show.status) == ("tv", "active")
    assert (show.episodes_watched, show.episodes_total) == (10, 18)
    assert show.runtime_minutes == 50.0
    dropped = to_log_picker_item(_title("tv", state="dropped"), watches)
    assert dropped.status == "abandoned"
    done = to_log_picker_item(_title("tv", state="finished"), watches)
    assert done.status == "finished" and done.finished_at == D3


def test_a_show_with_no_state_is_active_once_watched_else_backlog():
    assert to_log_picker_item(_title("tv"), [_watch(season=1, episode=1)]).status == (
        "active"
    )
    assert to_log_picker_item(_title("tv"), []).status == "backlog"
    seen = to_log_picker_item(_title("tv", seen_before=True, rating=8), [])
    assert seen.status == "finished"


# --- taste and picker --------------------------------------------------------


def _tv(**fields) -> PickerItem:
    built = to_log_picker_item(_title("tv", state="watching"), [])
    return PickerItem(**{**built.__dict__, **fields})


def test_engagement_has_a_tv_branch():
    assert engagement(_tv(episodes_watched=9, episodes_total=18)) == 0.5
    assert engagement(_tv(episodes_watched=40, episodes_total=18)) == 1.5
    assert engagement(_tv(episodes_watched=None, episodes_total=18)) is None
    assert engagement(_tv(episodes_watched=3, episodes_total=None)) is None
    assert engagement(
        _tv(status="finished", episodes_watched=2, episodes_total=18)
    ) == (1.0)


def test_an_engaged_show_in_progress_is_a_reference_and_a_barely_started_one_is_not():
    assert is_reference(_tv(episodes_watched=12, episodes_total=18))
    assert not is_reference(_tv(episodes_watched=2, episodes_total=18))


def test_a_dropped_show_weighs_as_abandoned():
    dropped = _tv(status="dropped")
    abandoned = _tv(id="other", status="abandoned")
    weights = taste_weights([dropped, abandoned], TODAY)
    assert weights[dropped.id] == weights[abandoned.id] == BASE_WEIGHTS["abandoned"]


def test_a_tv_reference_is_named_the_show():
    assert picker.TYPE_SUFFIX["tv"] == "the show"


def test_tv_stays_out_of_the_strategies():
    from strategies import STRATEGIES

    assert "tv" not in STRATEGIES


# --- The loader and the route (real Postgres) ---------------------------------


async def _seed(factory):
    async with factory() as session:
        disc = Item(
            type=ItemType.MOVIE,
            title="Dune",
            status=ItemStatus.FINISHED,
            owned_format=OwnedFormat.PHYSICAL,
            rating=9,
            is_public=True,
            external_source="tmdb",
            external_id="438631",
            source_metadata=FILM_SNAPSHOT,
        )
        session.add(disc)
        await session.flush()
        linked = WatchTitle(
            media_type="movie",
            tmdb_id=438631,
            title="Dune",
            rating=9,
            snapshot=FILM_SNAPSHOT,
            item_id=disc.id,
        )
        streamed = WatchTitle(
            media_type="movie",
            tmdb_id=2,
            title="Alien",
            rating=8,
            snapshot=FILM_SNAPSHOT,
        )
        show = WatchTitle(
            media_type="tv",
            tmdb_id=438631,
            title="Severance",
            snapshot=TV_SNAPSHOT,
            state="watching",
        )
        session.add_all([linked, streamed, show])
        await session.flush()
        session.add_all(
            [
                Watch(title_id=linked.id, watched_on=D1),
                Watch(title_id=streamed.id, watched_on=D2),
                Watch(title_id=show.id, watched_on=D2, season=1, episode=4),
                Watch(title_id=show.id, watched_on=D3, season=1, episode=5),
            ]
        )
        await session.commit()
        return {"disc": str(disc.id), "linked": linked.id}


@pytest.mark.asyncio
async def test_a_linked_film_is_read_once_through_its_item(sessionmaker_for_test):
    ids = await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        loaded = await load_log_items(session)
    assert sorted(item.title for item in loaded) == ["Alien", "Severance"]
    assert str(ids["linked"]) not in {item.id for item in loaded}
    assert ids["disc"] not in {item.id for item in loaded}
    show = next(item for item in loaded if item.type == "tv")
    assert (show.episodes_watched, show.episodes_total) == (5, 18)


@pytest.mark.asyncio
async def test_an_unlinked_title_after_its_disc_is_deleted_is_read_again(
    sessionmaker_for_test,
):
    # ON DELETE SET NULL clears item_id: the title is the only record left.
    ids = await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        disc = await session.get(Item, uuid.UUID(ids["disc"]))
        assert disc is not None
        await session.delete(disc)
        await session.commit()
        loaded = await load_log_items(session)
    assert sorted(item.title for item in loaded) == ["Alien", "Dune", "Severance"]


@pytest.mark.asyncio
async def test_play_next_reads_log_titles_but_never_picks_them(
    sessionmaker_for_test,
):
    from tests.test_picker_routes import client_for

    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            Item(
                type=ItemType.MOVIE,
                title="Backlog Film",
                status=ItemStatus.BACKLOG,
                owned_format=OwnedFormat.PHYSICAL,
                external_source="tmdb",
                source_metadata=FILM_SNAPSHOT,
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.post("/api/picker/next", json={"type": "movie"})).json()
    assert [pick["item"]["title"] for pick in body["picks"]] == ["Backlog Film"]
    # Alien (rated, watched) and Dune (the disc) both count toward the profile.
    assert body["profile_size"] == 2
    async with sessionmaker_for_test() as session:
        shown = await session.scalar(select(func.count()).select_from(PickEvent))
    assert shown == 1


async def _taste_and_order(factory):
    async with factory() as session:
        taste = build_taste(await load_log_items(session), TODAY)
        entries = candidate_entries(
            await watching_queue.load_pool(session), taste, TODAY, set()
        )
    return taste, [entry.tmdb_id for entry in entries]


@pytest.mark.asyncio
async def test_filled_snapshots_give_a_profile_that_reranks_the_pool(
    sessionmaker_for_test,
):
    liked = {"genres": ["Science Fiction"], "keywords": ["desert"]}
    other = {"genres": ["Romance"], "keywords": ["wedding"]}
    votes = {"vote_count": 500}
    async with sessionmaker_for_test() as session:
        for tmdb_id, rating in ((11, 10), (12, 9), (13, 9)):
            title = WatchTitle(
                media_type="movie", tmdb_id=tmdb_id, title=f"Seen {tmdb_id}"
            )
            session.add(title)
            await session.flush()
            session.add_all(
                [
                    Watch(title_id=title.id, watched_on=D1),
                    StreamingPool(
                        media_type="movie",
                        tmdb_id=tmdb_id,
                        snapshot=liked,
                        services=["prime"],
                    ),
                ]
            )
            title.rating = rating
        for tmdb_id, facets, vote in ((1, other, 7.4), (2, liked, 7.0)):
            session.add(
                StreamingPool(
                    media_type="movie",
                    tmdb_id=tmdb_id,
                    snapshot={**facets, **votes, "vote_average": vote},
                    services=["prime"],
                )
            )
        await session.commit()
    empty, before = await _taste_and_order(sessionmaker_for_test)
    assert not empty.profile.weights
    assert before.index(1) < before.index(2)

    async with sessionmaker_for_test() as session:
        await watch_log.fill_snapshots(session)
        await session.commit()
    taste, after = await _taste_and_order(sessionmaker_for_test)
    assert taste.profile.weights
    assert after.index(2) < after.index(1)


# --- The public set is unchanged ---------------------------------------------


def test_the_log_tables_are_not_public_revision_tables():
    assert "watch_titles" not in PUBLIC_REVISION_TABLES
    assert "watches" not in PUBLIC_REVISION_TABLES


@pytest.mark.asyncio
async def test_log_titles_never_reach_the_public_inputs(sessionmaker_for_test):
    from datetime import UTC, datetime

    from public.next_inputs import load_public_next_inputs

    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        inputs = await load_public_next_inputs(
            session, datetime(2026, 11, 9, tzinfo=UTC), store=False
        )
    # Only the public disc: no log title (a show, a streamed film) is read.
    assert [item.title for item in inputs.picks.items] == ["Dune"]


# --- A linked seen-before film (review B1) ------------------------------------


async def _linked_film(factory, title, *, seen_before, watched=False):
    async with factory() as session:
        disc = Item(
            type=ItemType.MOVIE,
            title=title,
            status=ItemStatus.BACKLOG,
            owned_format=OwnedFormat.PHYSICAL,
            rating=8,
            external_source="tmdb",
            source_metadata=FILM_SNAPSHOT,
        )
        session.add(disc)
        await session.flush()
        row = WatchTitle(
            media_type="movie",
            tmdb_id=abs(hash(title)) % 100000,
            title=title,
            rating=8,
            seen_before=seen_before,
            snapshot=FILM_SNAPSHOT,
            item_id=disc.id,
        )
        session.add(row)
        await session.flush()
        if watched:
            session.add(Watch(title_id=row.id, watched_on=D1))
        await session.commit()
        return disc.id


@pytest.mark.asyncio
async def test_a_linked_seen_before_film_weighs_and_is_never_picked(
    sessionmaker_for_test,
):
    from shelf.picker_routes import load_seen_before_item_ids

    seen = await _linked_film(sessionmaker_for_test, "Seen", seen_before=True)
    other = await _linked_film(sessionmaker_for_test, "Unseen", seen_before=False)
    async with sessionmaker_for_test() as session:
        assert await load_seen_before_item_ids(session) == {seen}
    from tests.test_picker_routes import client_for

    async with client_for(sessionmaker_for_test) as client:
        body = (await client.post("/api/picker/next", json={"type": "movie"})).json()
    assert [p["item"]["id"] for p in body["picks"]] == [str(other)]


def test_a_seen_before_status_override_gives_the_finished_weight():
    from shelf.picker_routes import to_picker_item

    film = Item(
        type=ItemType.MOVIE,
        title="Seen",
        status=ItemStatus.BACKLOG,
        owned_format=OwnedFormat.PHYSICAL,
        rating=8,
        id=uuid.uuid4(),
        source_metadata={},
    )
    built = to_picker_item(film, seen_before=True)
    assert built.status == "finished"
    assert taste_weights([built], TODAY)[built.id] >= FINISHED_FLOOR
    kept = to_picker_item(
        Item(
            **{
                **{c: getattr(film, c) for c in ("type", "title", "owned_format")},
                "status": ItemStatus.ABANDONED,
                "id": uuid.uuid4(),
            }
        ),
        seen_before=True,
    )
    assert kept.status == "abandoned"


@pytest.mark.asyncio
async def test_a_linked_film_with_a_dated_watch_behaves_as_before(
    sessionmaker_for_test,
):
    from shelf.picker_routes import load_seen_before_item_ids

    await _linked_film(sessionmaker_for_test, "Dated", seen_before=False, watched=True)
    async with sessionmaker_for_test() as session:
        assert await load_seen_before_item_ids(session) == set()
