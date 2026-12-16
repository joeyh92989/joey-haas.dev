"""The public router. The leak tests here are the point of the module."""

import typing
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public
from pydantic import BaseModel

from analytics_routes import AnalyticsDeps, site_stats_router
from analytics_routes import install as install_analytics
from continuing import ContinuingCard
from core.clocks import OWNER_TZ
from models import (
    CatalogueGame,
    Item,
    ItemStatus,
    ItemType,
    MovieDiscFormat,
    OwnedFormat,
    PhysicalEdition,
    PhysicalFormat,
    PickAction,
    PickEvent,
    ReasonSource,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
    StoreListing,
)
from public.comics import PublicComicsOut, PublicTag
from public.issues import (
    PublicComicIndex,
    PublicIssuePage,
    PublicVolumePage,
    PublicWall,
)
from public.outputs import PublicNextOut, PublicStatusOut
from public.schemas import (
    PublicDiaryEntry,
    PublicItemDetailOut,
    PublicItemOut,
    PublicStatsOut,
)
from shelf import playthroughs as playthroughs

pytestmark = pytest.mark.asyncio


@asynccontextmanager
async def client_for(factory):
    app = FastAPI()
    install_public(app, factory)
    # The site-stats read is public too, mounted from analytics_routes.
    app.state.session_factory = factory
    install_analytics(app, AnalyticsDeps(secret="test"))
    app.include_router(site_stats_router)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


async def _seed(factory) -> None:
    async with factory() as session:
        rows = [
            Item(
                type=ItemType.MOVIE,
                title="Public Film",
                status=ItemStatus.FINISHED,
                rating=9,
                favorite=True,
                is_public=True,
                year=2021,
                creator="Denis Villeneuve",
                cover_url="https://image.tmdb.org/t/p/w342/a.jpg",
                finished_at=date(2026, 3, 14),
                notes="a private thought",
                owned_format=OwnedFormat.PHYSICAL,
                disc_format=MovieDiscFormat.UHD,
                source_metadata={
                    "genres": ["Science Fiction"],
                    "community_score": 7.8,
                    "description": "not published",
                },
            ),
            Item(
                type=ItemType.GAME,
                title="Public Game",
                status=ItemStatus.BACKLOG,
                is_public=True,
                finished_at=None,
                owned_format=OwnedFormat.NONE,
            ),
            Item(
                type=ItemType.COMIC,
                title="Private Thing",
                status=ItemStatus.ACTIVE,
                rating=4,
                is_public=False,
                notes="secret",
                finished_at=date(2026, 3, 20),
            ),
        ]
        session.add_all(rows)
        await session.flush()
        for item in rows:
            await playthroughs.seed_rows(session, item, date(2026, 3, 20))
        await session.commit()


async def test_private_fields_are_absent_from_the_response(sessionmaker_for_test):
    # The whole reason the response model is written by hand. Serializing the
    # ORM object would publish any column added later, silently.
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    assert body
    for row in body:
        assert "notes" not in row
        assert "owned_format" not in row
        assert "is_public" not in row
        assert "source_metadata" not in row


async def test_non_public_rows_are_never_returned(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    assert {row["title"] for row in body} == {"Public Film", "Public Game"}


async def test_the_public_routes_need_no_session(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.get("/api/public/items")).status_code == 200
        assert (await client.get("/api/public/stats")).status_code == 200


async def test_a_movies_disc_format_is_public(sessionmaker_for_test):
    """Intake spec D1: a movie's best disc is public, like a comic's shelf format."""
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        listed = (await client.get("/api/public/items")).json()
        by_title = {row["title"]: row for row in listed}
        film = by_title["Public Film"]
        detail = (await client.get(f"/api/public/items/{film['id']}")).json()
    assert film["disc_format"] == "uhd"
    assert detail["disc_format"] == "uhd"
    assert by_title["Public Game"]["disc_format"] is None


async def test_display_fields_survive_the_mapping(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    film = next(row for row in body if row["title"] == "Public Film")
    assert film["year"] == 2021
    assert film["creator"] == "Denis Villeneuve"
    assert film["cover_url"].startswith("https://image.tmdb.org/")
    assert film["favorite"] is True
    assert film["finished_at"] == "2026-03-14"
    # Lifted out of the snapshot rather than publishing the snapshot itself.
    assert film["genres"] == ["Science Fiction"]
    assert film["community_score"] == 7.8


async def test_an_item_with_no_snapshot_still_renders(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    game = next(row for row in body if row["title"] == "Public Game")
    assert game["genres"] == []
    assert game["community_score"] is None


async def test_stats_count_only_public_rows(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        stats = (await client.get("/api/public/stats")).json()

    assert stats["total"] == 2
    assert stats["by_type"] == {"movie": 1, "game": 1}
    assert stats["by_status"] == {"finished": 1, "backlog": 1}
    # The private row is rated 4 and finished in March; neither may appear.
    assert stats["rating_histogram"] == {"9": 1}
    assert stats["finishes_by_month"] == {"2026-03": 1}


async def test_stats_on_an_empty_collection_are_zeroes_not_an_error(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/public/stats")

    assert response.status_code == 200
    assert response.json() == {
        "total": 0,
        "by_type": {},
        "by_status": {},
        "rating_histogram": {},
        "finishes_by_month": {},
        "owned": 0,
        "finished_owned": 0,
        "finished_this_year": 0,
        # Null rather than 0: an empty collection has no average, and 0 would
        # render as the lowest possible score.
        "average_rating": None,
        "by_platform": {},
        "by_format": {},
    }


async def test_items_are_ordered_by_most_recently_finished(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    # The finished film first; the unfinished game sorts after it rather than
    # ahead of everything on a NULL date.
    assert body[0]["title"] == "Public Film"


# --- The shelf: new list fields, the item page, and the richer stats. -------

# Every field the public may see, named by hand. Adding one means editing
# these sets -- that is the review signal the allowlist exists to produce.
LIST_FIELDS = {
    "id",
    "slug",
    "type",
    "title",
    "year",
    "creator",
    "cover_url",
    "status",
    "rating",
    "favorite",
    "finished_at",
    "genres",
    "tags",
    "community_score",
    "platforms",
    "created_at",
    "wanted",
    "release_date",
    "platform",
    "physical_format",
    "disc_format",
    "completeness",
    "time_to_beat_hours",
    "pinned",
    "playing_since",
    "paused_on",
    "finishes",
    "times_completed",
    "last_played_on",
    "take",
}
DETAIL_FIELDS = LIST_FIELDS | {
    "description",
    "community_votes",
    "started_at",
    "similar_in_collection",
    "themes",
    "time_to_beat",
    "comic",
    "shelf_number",
    "play_days",
    "lists",
}
NEVER_PUBLIC = {
    "notes",
    "owned_format",
    "source_metadata",
    "similar_games",
    "external_source",
    "external_id",
    "is_public",
    "cart_id",
    "format_source",
    "region",
    "acquired_at",
    "pinned_at",
    "issues_skipped",
    "tags_edited",
    "tag_attempts",
}


async def test_the_list_model_publishes_exactly_these_fields():
    assert set(PublicItemOut.model_fields) == LIST_FIELDS


async def test_a_tag_publishes_a_group_and_a_word_and_nothing_else():
    assert set(PublicTag.model_fields) == {"group", "tag"}


async def test_the_list_and_the_detail_carry_tags_and_never_whether_they_were_edited(
    sessionmaker_for_test,
):
    stored = [
        {"group": "play_style", "tag": "puzzle"},
        {"group": "tone", "tag": "comedy"},
    ]
    async with sessionmaker_for_test() as session:
        game = _game("Tagged")
        game.tags, game.tags_edited = stored, True
        game.id = uuid.uuid4()
        session.add_all([game, _game("Plain")])
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        rows = {r["title"]: r for r in (await client.get("/api/public/items")).json()}
        detail = (await client.get(f"/api/public/items/{game.id}")).json()

    assert rows["Tagged"]["tags"] == stored
    assert rows["Plain"]["tags"] == []
    assert detail["tags"] == stored
    for body in (*rows.values(), detail):
        assert "tags_edited" not in body


async def test_the_detail_model_publishes_exactly_these_fields():
    assert set(PublicItemDetailOut.model_fields) == DETAIL_FIELDS


def _game(title: str, **fields) -> Item:
    return Item(
        type=fields.pop("type", ItemType.GAME),
        title=title,
        status=fields.pop("status", ItemStatus.BACKLOG),
        is_public=fields.pop("is_public", True),
        **fields,
    )


async def _seed_shelf(factory) -> dict[str, uuid.UUID]:
    """A small shelf around one IGDB game, returning ids by title.

    Hades links Dead Cells and a private row through similar_games; Slay the
    Spire links back to Hades; Gungeon shares two genres and Celeste one. A
    film carries the same external_id as Dead Cells to prove the link is
    matched per source, not on the bare id.
    """
    rows = [
        _game(
            "Hades",
            status=ItemStatus.FINISHED,
            rating=10,
            external_source="igdb",
            external_id="1000",
            started_at=date(2026, 1, 2),
            finished_at=date(2026, 2, 3),
            times_completed=2,
            owned_format=OwnedFormat.PHYSICAL,
            notes="private",
            source_metadata={
                "genres": ["Roguelike", "Action", "Indie"],
                "platforms": ["PC", "Nintendo Switch"],
                "description": "Defy the god of the dead.",
                "community_score": 93.1,
                "community_votes": 512,
                # Ints in the snapshot; external_id is a string column.
                "similar_games": [2000, 9999],
            },
        ),
        _game(
            "Dead Cells",
            rating=7,
            external_source="igdb",
            external_id="2000",
            source_metadata={"genres": ["Platformer"]},
        ),
        _game(
            "Slay the Spire",
            rating=8,
            external_source="igdb",
            external_id="3000",
            source_metadata={"genres": ["Card"], "similar_games": [1000]},
        ),
        _game(
            "Enter the Gungeon",
            rating=8,
            source_metadata={"genres": ["Roguelike", "Action"]},
        ),
        _game("Celeste", rating=9, source_metadata={"genres": ["Indie"]}),
        _game(
            "Same Id Film",
            type=ItemType.MOVIE,
            external_source="tmdb",
            external_id="2000",
        ),
        _game("Wanted Game", owned_format=OwnedFormat.NONE),
        _game(
            "Private Link",
            is_public=False,
            external_source="igdb",
            external_id="9999",
            source_metadata={"genres": ["Roguelike", "Action"]},
        ),
    ]
    async with factory() as session:
        session.add_all(rows)
        await session.commit()
    return {row.title: row.id for row in rows}


async def test_the_list_carries_the_new_fields_and_none_of_the_private_ones(
    sessionmaker_for_test,
):
    await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/public/items")).json()

    for row in body:
        assert set(row) == LIST_FIELDS
        assert not NEVER_PUBLIC & set(row)
        assert "description" not in row
    hades = next(row for row in body if row["title"] == "Hades")
    assert hades["platforms"] == ["PC", "Nintendo Switch"]
    assert hades["created_at"]
    # Snapshots from TMDB and Comic Vine have no platforms at all.
    celeste = next(row for row in body if row["title"] == "Celeste")
    assert celeste["platforms"] == []


async def test_wanted_is_derived_from_owned_format(sessionmaker_for_test):
    await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = {
            row["title"]: row for row in (await client.get("/api/public/items")).json()
        }

    assert body["Wanted Game"]["wanted"] is True
    # Physical is owned, and so is NULL: an unset format is not a want.
    assert body["Hades"]["wanted"] is False
    assert body["Celeste"]["wanted"] is False


async def test_the_detail_page_carries_the_extra_fields(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/public/items/{ids['Hades']}")

    assert response.status_code == 200
    body = response.json()
    assert set(body) == DETAIL_FIELDS
    assert not NEVER_PUBLIC & set(body)
    assert body["description"] == "Defy the god of the dead."
    assert body["community_votes"] == 512
    assert body["times_completed"] == 2
    assert body["started_at"] == "2026-01-02"
    for card in body["similar_in_collection"]:
        assert set(card) == {"id", "slug", "type", "title", "cover_url"}


async def test_an_unknown_item_is_a_404(sessionmaker_for_test):
    await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/public/items/{uuid.uuid4()}")

    assert response.status_code == 404


async def test_a_private_item_is_a_404_not_a_403(sessionmaker_for_test):
    # A 403 would confirm that a private row exists at that id.
    ids = await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/public/items/{ids['Private Link']}")

    assert response.status_code == 404


async def test_stats_still_answers_beside_the_uuid_route(sessionmaker_for_test):
    # /items/{item_id} is declared after the literal routes; this proves
    # neither /items nor /stats is swallowed by it.
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.get("/api/public/stats")).status_code == 200
        assert (await client.get("/api/public/items")).status_code == 200


async def _similar_titles(factory, ids, title) -> list[str]:
    async with client_for(factory) as client:
        body = (await client.get(f"/api/public/items/{ids[title]}")).json()
    return [card["title"] for card in body["similar_in_collection"]]


async def test_similar_items_follow_links_both_ways_and_two_shared_genres(
    sessionmaker_for_test,
):
    ids = await _seed_shelf(sessionmaker_for_test)
    titles = await _similar_titles(sessionmaker_for_test, ids, "Hades")

    # Dead Cells by Hades' link, Slay the Spire by its link back, Gungeon by
    # two genres. Rating descending, then title.
    assert titles == ["Enter the Gungeon", "Slay the Spire", "Dead Cells"]


async def test_one_shared_genre_is_not_enough(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    assert "Celeste" not in await _similar_titles(sessionmaker_for_test, ids, "Hades")


async def test_a_link_is_matched_per_source_not_on_the_bare_id(
    sessionmaker_for_test,
):
    ids = await _seed_shelf(sessionmaker_for_test)
    titles = await _similar_titles(sessionmaker_for_test, ids, "Hades")
    assert "Same Id Film" not in titles
    # Linked by similar_games and sharing two genres, but private.
    assert "Private Link" not in titles


async def test_the_reverse_link_works_from_the_other_side(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    titles = await _similar_titles(sessionmaker_for_test, ids, "Dead Cells")
    assert titles == ["Hades"]


async def test_an_item_is_never_similar_to_itself(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    assert "Hades" not in await _similar_titles(sessionmaker_for_test, ids, "Hades")


async def test_similar_items_are_capped_at_eight(sessionmaker_for_test):
    base = _game("Base", source_metadata={"genres": ["A", "B"]})
    others = [
        _game(f"Match {n:02d}", rating=n, source_metadata={"genres": ["A", "B"]})
        for n in range(1, 11)
    ]
    async with sessionmaker_for_test() as session:
        session.add_all([base, *others])
        await session.commit()

    titles = await _similar_titles(sessionmaker_for_test, {"Base": base.id}, "Base")
    assert titles == [f"Match {n:02d}" for n in range(10, 2, -1)]


async def test_stats_add_owned_this_years_finishes_and_the_average(
    sessionmaker_for_test,
):
    today = datetime.now(OWNER_TZ).date()
    finished = ItemStatus.FINISHED
    async with sessionmaker_for_test() as session:
        rows = [
            _game("This Year", status=finished, rating=8, finished_at=today),
            _game(
                "Last Year",
                status=finished,
                rating=5,
                finished_at=date(today.year - 1, 12, 31),
                owned_format=OwnedFormat.PHYSICAL,
            ),
            _game("Unrated Want", owned_format=OwnedFormat.NONE, rating=6),
            _game(
                "Private", status=finished, is_public=False, rating=1, finished_at=today
            ),
        ]
        session.add_all(rows)
        await session.flush()
        for row in rows:
            await playthroughs.seed_rows(session, row, today)
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        stats = (await client.get("/api/public/stats")).json()

    # NULL and physical are owned; the want is not; the private row is absent.
    assert stats["owned"] == 2
    assert stats["finished_this_year"] == 1
    # (8 + 5 + 6) / 3, to one decimal.
    assert stats["average_rating"] == 6.3


async def test_a_replay_counts_once_in_each_year_it_was_finished(
    sessionmaker_for_test,
):
    today = datetime.now(OWNER_TZ).date()
    last_year = date(today.year - 1, 6, 1)
    async with sessionmaker_for_test() as session:
        item = _game("Replayed")
        session.add(item)
        await session.flush()
        # Two past runs rather than Playing then Finished today: a run started
        # and finished on one day with nothing logged is a misclick, deleted.
        await playthroughs.add_past(session, item, None, last_year)
        await playthroughs.add_past(session, item, None, today)
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        stats = (await client.get("/api/public/stats")).json()
        [listed] = (await client.get("/api/public/items")).json()
        detail = (await client.get(f"/api/public/items/{listed['id']}")).json()

    assert stats["finished_this_year"] == 1
    assert stats["finishes_by_month"] == {
        f"{last_year:%Y-%m}": 1,
        f"{today:%Y-%m}": 1,
    }
    assert listed["finishes"] == [last_year.isoformat(), today.isoformat()]
    assert detail["finishes"] == listed["finishes"]
    # The list carries the count too: the shelf's ×n mark reads it there.
    assert listed["times_completed"] == 2
    assert detail["times_completed"] == 2


async def test_a_paused_game_publishes_its_pause_date(sessionmaker_for_test):
    today = datetime.now(UTC).date()
    async with sessionmaker_for_test() as session:
        item = _game("Set Aside")
        session.add(item)
        await session.flush()
        await playthroughs.apply_status(session, item, ItemStatus.ACTIVE, today)
        await playthroughs.apply_status(session, item, ItemStatus.PAUSED, today)
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        stats = (await client.get("/api/public/stats")).json()
        [listed] = (await client.get("/api/public/items")).json()

    assert listed["status"] == "paused"
    assert listed["paused_on"] == today.isoformat()
    assert listed["finishes"] == []
    assert stats["by_status"] == {"paused": 1}


async def test_a_replay_is_not_shown_as_the_first_start(sessionmaker_for_test):
    """Run 1 undated: the item's earliest start is the replay's, not the first."""
    today = datetime.now(UTC).date()
    async with sessionmaker_for_test() as session:
        item = _game(
            "Again",
            status=ItemStatus.FINISHED,
            finished_at=date(2024, 3, 1),
            times_completed=1,
        )
        session.add(item)
        await session.flush()
        await playthroughs.seed_rows(session, item, today)
        await playthroughs.apply_status(session, item, ItemStatus.ACTIVE, today)
        await session.commit()
        item_id = item.id
        assert item.started_at == today

    async with client_for(sessionmaker_for_test) as client:
        detail = (await client.get(f"/api/public/items/{item_id}")).json()

    assert detail["started_at"] is None
    assert detail["playing_since"] == today.isoformat()


async def test_playing_since_is_null_once_the_run_closes(sessionmaker_for_test):
    today = datetime.now(UTC).date()
    async with sessionmaker_for_test() as session:
        item = _game("Done")
        session.add(item)
        await session.flush()
        await playthroughs.apply_status(session, item, ItemStatus.ACTIVE, today)
        await playthroughs.apply_status(session, item, ItemStatus.FINISHED, today)
        await session.commit()
        item_id = item.id

    async with client_for(sessionmaker_for_test) as client:
        detail = (await client.get(f"/api/public/items/{item_id}")).json()

    assert detail["started_at"] == today.isoformat()
    assert detail["playing_since"] is None


async def test_the_list_carries_playing_since_for_the_open_run(sessionmaker_for_test):
    """The shelf's Now playing band reads the start from the list body."""
    today = datetime.now(UTC).date()
    async with sessionmaker_for_test() as session:
        playing = _game("Playing")
        done = _game("Done")
        session.add_all([playing, done])
        await session.flush()
        await playthroughs.apply_status(session, playing, ItemStatus.ACTIVE, today)
        await playthroughs.apply_status(session, done, ItemStatus.ACTIVE, today)
        await playthroughs.apply_status(session, done, ItemStatus.FINISHED, today)
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        rows = (await client.get("/api/public/items")).json()

    by_title = {row["title"]: row for row in rows}
    assert by_title["Playing"]["playing_since"] == today.isoformat()
    assert by_title["Done"]["playing_since"] is None


# --- E7b: the copy on the shelf. -------------------------------------------


async def test_the_copy_fields_are_published_and_the_private_ones_are_not(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        item = _game(
            "Copy",
            platform_id=508,
            platform="Nintendo Switch 2",
            physical_format="game_key_card",
            format_source="cart_id",
            cart_id="LP-AAC4B-USA-0",
            region="USA",
            completeness="cib",
            acquired_at=date(2026, 1, 1),
            pinned_at=datetime(2026, 9, 1, tzinfo=UTC),
            release_date=date(2027, 3, 1),
            source_metadata={
                "themes": ["Fantasy"],
                "time_to_beat": {"normally": 11.6, "completely": 18.2, "count": 9},
            },
        )
        session.add(item)
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        listed = (await client.get("/api/public/items")).json()[0]
        detail = (await client.get(f"/api/public/items/{item.id}")).json()

    for body in (listed, detail):
        assert not NEVER_PUBLIC & set(body)
        assert body["platform"] == "Nintendo Switch 2"
        assert body["physical_format"] == "game_key_card"
        assert body["completeness"] == "cib"
        assert body["release_date"] == "2027-03-01"
        # The normally figure, to the nearest hour.
        assert body["time_to_beat_hours"] == 12
    assert "time_to_beat" not in listed
    assert detail["themes"] == ["Fantasy"]
    assert detail["time_to_beat"] == {
        "hastily": None,
        "normally": 11.6,
        "completely": 18.2,
        "count": 9,
    }


async def test_no_time_to_beat_is_null_not_zero(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        detail = (await client.get(f"/api/public/items/{ids['Celeste']}")).json()

    assert detail["time_to_beat_hours"] is None
    assert detail["time_to_beat"] is None
    assert detail["themes"] == []


async def test_stats_count_platforms_and_switch_2_formats(sessionmaker_for_test):
    switch_2 = {"platform_id": 508, "platform": "Nintendo Switch 2"}
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                _game("Card A", physical_format="game_card", **switch_2),
                _game("Card B", physical_format="game_card", **switch_2),
                _game("Key", physical_format="game_key_card", **switch_2),
                _game("Unknown", **switch_2),
                # A want is not on the shelf, so it is not counted as a copy.
                _game("Want", owned_format=OwnedFormat.NONE, **switch_2),
                _game(
                    "Private", is_public=False, physical_format="game_card", **switch_2
                ),
                _game(
                    "Switch 1",
                    platform_id=130,
                    platform="Nintendo Switch",
                    physical_format="game_card",
                ),
            ]
        )
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        stats = (await client.get("/api/public/stats")).json()

    assert stats["by_platform"] == {"Nintendo Switch 2": 5, "Nintendo Switch": 1}
    # Only key-card platforms, over owned public games; unknowns kept apart.
    assert stats["by_format"] == {
        "508": {
            "game_card": 2,
            "game_key_card": 1,
            "code_in_box": 0,
            "unknown": 1,
            "total": 4,
        }
    }


# --- E8a: Up next. -------------------------------------------------------------


async def test_the_pinned_game_is_published_as_a_flag_not_a_date(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                _game("Up Next", pinned_at=datetime(2026, 9, 23, tzinfo=UTC)),
                _game("Waiting"),
            ]
        )
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        body = {
            row["title"]: row for row in (await client.get("/api/public/items")).json()
        }

    assert body["Up Next"]["pinned"] is True
    assert body["Waiting"]["pinned"] is False
    assert "pinned_at" not in body["Up Next"]


# --- The physical catalogue stays private (E7c). -------------------------------
#
# Nothing from the catalogue -- editions, listings, prices, IGDB snapshots,
# the collapse's routing -- is public. These pins exist before any catalogue
# route does, so a later change that reaches for a catalogue field in a public
# model or response fails here first.

CATALOGUE_NAMES = (
    "store_listings",
    "physical_editions",
    "catalogue_",
    "price",
    "snapshot",
    "format_route",
    "listing_ids",
)


def _field_names(model, seen=None) -> set[str]:
    """Every field name in a response model, nested models included."""
    seen = seen if seen is not None else set()
    if model in seen:
        return set()
    seen.add(model)
    names = set(model.model_fields)
    for field in model.model_fields.values():
        for kind in (field.annotation, *typing.get_args(field.annotation)):
            for inner in (kind, *typing.get_args(kind)):
                if isinstance(inner, type) and issubclass(inner, BaseModel):
                    names |= _field_names(inner, seen)
    return names


# Every public response model. A new one goes here, so the name checks below
# cover it.
PUBLIC_MODELS = (
    PublicItemOut,
    PublicItemDetailOut,
    PublicTag,
    PublicStatsOut,
    PublicNextOut,
    ContinuingCard,
    PublicDiaryEntry,
    PublicStatusOut,
    PublicComicsOut,
    PublicWall,
    PublicIssuePage,
    PublicComicIndex,
    PublicVolumePage,
)


async def test_no_public_model_names_a_catalogue_field():
    names = set()
    for model in PUBLIC_MODELS:
        names |= _field_names(model)
    leaked = sorted(n for n in names for bad in CATALOGUE_NAMES if bad in n)
    assert leaked == []


# E8c and E8b: suggestions, their reasons and the data behind them are never
# public; only an item the owner wanted is, through its `wanted` flag.
RECOMMENDATION_NAMES = (
    "recommendation",
    "batch_id",
    "based_on",
    "reason",
    "preorder",
    "store_line",
    "hypes",
    "lane",
    "ranked_by",
    "model_note",
    "based_on_titles",
    "buyable",
)


# What's next carries the owner's reasons (rebuilt in the first person from
# public rows) and a pre-orders section of public, registry-dated cartridges;
# those two names are allowed on that one model, and no other model may carry
# a recommendation name.
ALLOWED_RECOMMENDATION_NAMES = {
    ("PublicNextOut", "reasons"),
    ("PublicNextOut", "preorders"),
}


def _named_fields(model) -> set[tuple[str, str]]:
    """(top-level model name, field name) for every field, nested included."""
    return {(model.__name__, name) for name in _field_names(model)}


async def test_no_public_model_names_a_recommendation_field():
    names = set()
    for model in PUBLIC_MODELS:
        names |= _named_fields(model)
    leaked = sorted(
        f"{model}.{field}"
        for model, field in names - ALLOWED_RECOMMENDATION_NAMES
        for bad in RECOMMENDATION_NAMES
        if bad in field
    )
    assert leaked == []


def _keys(value) -> set[str]:
    """Every key anywhere in a JSON value."""
    if isinstance(value, dict):
        return set(value) | set().union(*(_keys(v) for v in value.values()))
    if isinstance(value, list):
        return set().union(*(_keys(v) for v in value))
    return set()


async def test_no_public_response_carries_a_catalogue_key(sessionmaker_for_test):
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        # A public game linked to the catalogue's game, so a join that
        # reached for catalogue rows would have something to publish.
        session.add(
            Item(
                type=ItemType.GAME,
                title="Linked Game",
                status=ItemStatus.BACKLOG,
                is_public=True,
                external_source="igdb",
                external_id="1",
                platform_id=508,
            )
        )
        session.add(CatalogueGame(igdb_id=1, title="Radar Game", snapshot={"x": 1}))
        session.add(
            PhysicalEdition(
                source="nscollectors",
                source_ref="radar game|USA||game card",
                title="Radar Game",
                title_normalized="radar game",
                platform_id=508,
                platform="Nintendo Switch 2",
                region="USA",
                cart_id="LP-AAAAA-USA-0",
                igdb_id=1,
            )
        )
        session.add(
            StoreListing(
                store="super_rare",
                store_product_id="1",
                variant_id="1",
                handle="radar-game",
                url="https://example.test/radar-game",
                region="EUR",
                title="Radar Game",
                title_normalized="radar game",
                is_game=True,
                currency="GBP",
                availability="preorder",
                price=44.99,
                igdb_id=1,
            )
        )
        # A pending, registry-dated Radar row carrying the store's data, so
        # /api/public/next has the catalogue's values to leak.
        session.add(
            Recommendation(
                kind=RecommendationKind.RADAR,
                type=ItemType.GAME,
                title="Coming Cart",
                external_source="igdb",
                external_id="1",
                release_date=date.today() + timedelta(days=60),
                reason="Pre-orders close Nov 8 at Super Rare Games",
                reason_source=ReasonSource.TEMPLATE,
                based_on=["someone"],
                score=60,
                batch_id=uuid.uuid4(),
                status=RecommendationStatus.PENDING,
                platform_id=508,
                physical_format=PhysicalFormat.GAME_CARD,
                source_metadata={
                    "lane": "preorder",
                    "release_precision": "day",
                    "release_source": "registry",
                    "store_lines": [
                        {"store": "super_rare", "price": "44.99", "currency": "GBP"}
                    ],
                },
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        items = await client.get("/api/public/items")
        stats = await client.get("/api/public/stats")
        linked = next(i for i in items.json() if i["title"] == "Linked Game")
        detail = await client.get(f"/api/public/items/{linked['id']}")
        upcoming = await client.get("/api/public/next")
        site_stats = await client.get("/api/public/site-stats")
    # The pending row is published by What's next, so it is a positive control:
    # the walk below reads a body that really carries a Radar row.
    assert [row["title"] for row in upcoming.json()["preorders"]] == ["Coming Cart"]
    for response in (items, stats, detail, upcoming, site_stats):
        assert response.status_code == 200
        leaked = sorted(
            key
            for key in _keys(response.json())
            for bad in CATALOGUE_NAMES
            if bad in key
        )
        assert leaked == [], response.text
        assert "Radar Game" not in response.text
        assert "LP-AAAAA-USA-0" not in response.text
        assert "super_rare" not in response.text
        assert "Super Rare" not in response.text
        assert "44.99" not in response.text
        assert "GBP" not in response.text


async def test_no_public_response_carries_a_recommendation(sessionmaker_for_test):
    """A watched game is public as an item; its suggestion never is."""
    await _seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            Item(
                type=ItemType.GAME,
                title="Watched Game",
                status=ItemStatus.BACKLOG,
                is_public=True,
                external_source="igdb",
                external_id="77",
                owned_format=OwnedFormat.NONE,
                platform_id=508,
            )
        )
        session.add(
            Recommendation(
                kind=RecommendationKind.RADAR,
                type=ItemType.GAME,
                title="Watched Game",
                external_source="igdb",
                external_id="77",
                reason="Pre-orders close Nov 8 at Limited Run · $59.99",
                reason_source=ReasonSource.TEMPLATE,
                based_on=["someone"],
                score=80,
                batch_id=uuid.uuid4(),
                status=RecommendationStatus.WANTED,
                platform_id=508,
                source_metadata={
                    "lane": "preorder",
                    "hypes": 12,
                    "store_lines": [{"store": "Limited Run Games", "price": "59.99"}],
                },
            )
        )
        session.add(
            Item(
                type=ItemType.GAME,
                title="Discovered Game",
                status=ItemStatus.BACKLOG,
                is_public=True,
                external_source="igdb",
                external_id="78",
                owned_format=OwnedFormat.NONE,
                platform_id=130,
            )
        )
        session.add(
            Recommendation(
                kind=RecommendationKind.DISCOVER,
                type=ItemType.GAME,
                title="Discovered Game",
                external_source="igdb",
                external_id="78",
                reason="Like Hades, a roguelike you would finish twice",
                reason_source=ReasonSource.MODEL,
                based_on=["someone"],
                score=70,
                batch_id=uuid.uuid4(),
                status=RecommendationStatus.WANTED,
                platform_id=130,
                source_metadata={
                    "ranked_by": "model",
                    "model_note": None,
                    "based_on_titles": ["Hades"],
                    "buyable": True,
                },
            )
        )
        # A pending, registry-dated cartridge and a game Play Next showed: the
        # item routes never name either, and What's next publishes both.
        session.add(
            Recommendation(
                kind=RecommendationKind.RADAR,
                type=ItemType.GAME,
                title="Coming Game",
                external_source="igdb",
                external_id="79",
                release_date=date.today() + timedelta(days=60),
                reason="Pre-orders close Nov 8 at Limited Run · $59.99",
                reason_source=ReasonSource.TEMPLATE,
                based_on=["someone"],
                score=60,
                batch_id=uuid.uuid4(),
                status=RecommendationStatus.PENDING,
                platform_id=508,
                physical_format=PhysicalFormat.GAME_CARD,
                source_metadata={
                    "lane": "preorder",
                    "hypes": 12,
                    "release_precision": "day",
                    "release_source": "registry",
                    "store_lines": [{"store": "Limited Run Games", "price": "59.99"}],
                },
            )
        )
        picked = Item(
            id=uuid.uuid4(),
            type=ItemType.GAME,
            title="Picked Game",
            status=ItemStatus.BACKLOG,
            is_public=True,
            owned_format=OwnedFormat.PHYSICAL,
        )
        session.add(picked)
        await session.flush()
        session.add(
            PickEvent(
                item_id=picked.id,
                action=PickAction.SHOWN,
                created_at=datetime.now(UTC) - timedelta(days=2),
            )
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        items = await client.get("/api/public/items")
        stats = await client.get("/api/public/stats")
        watched = next(i for i in items.json() if i["title"] == "Watched Game")
        discovered = next(i for i in items.json() if i["title"] == "Discovered Game")
        detail = await client.get(f"/api/public/items/{watched['id']}")
        upcoming = await client.get("/api/public/next")
    assert watched["wanted"] is True
    assert discovered["wanted"] is True
    assert [row["title"] for row in upcoming.json()["preorders"]] == ["Coming Game"]
    # Positive control: the walk reads a body that really carries a pick.
    picks = upcoming.json()["tonight"]["picks"]
    assert [pick["title"] for pick in picks] == ["Picked Game"]
    for response in (items, stats, detail, upcoming):
        assert response.status_code == 200
        # What's next's reasons and pre-orders section are the allowed names
        # (ALLOWED_RECOMMENDATION_NAMES).
        allowed = {"reasons", "preorders"} if response is upcoming else set()
        leaked = sorted(
            key
            for key in _keys(response.json()) - allowed
            for bad in RECOMMENDATION_NAMES
            if bad in key
        )
        assert leaked == []
        assert "Pre-orders close" not in response.text
        assert "Limited Run Games" not in response.text
        assert "Like Hades" not in response.text
        if response is not upcoming:
            assert "Coming Game" not in response.text


# --- The play journal's public diary (migration 0007). --------------------

DIARY_FIELDS = {
    "item_id",
    "item_slug",
    "title",
    "cover_url",
    "platform",
    "played_on",
    "minutes",
}


async def test_the_diary_model_publishes_exactly_these_fields():
    assert set(PublicDiaryEntry.model_fields) == DIARY_FIELDS


async def test_the_list_carries_the_latest_journal_day_only(
    sessionmaker_for_test,
):
    from models import PlaySession

    async with sessionmaker_for_test() as session:
        played = Item(
            type=ItemType.GAME, title="Played", status="active", is_public=True
        )
        quiet = Item(
            type=ItemType.GAME, title="Quiet", status="backlog", is_public=True
        )
        session.add_all([played, quiet])
        await session.flush()
        session.add_all(
            [
                PlaySession(item_id=played.id, played_on=date(2026, 10, 1), minutes=45),
                PlaySession(item_id=played.id, played_on=date(2026, 10, 3), note="x"),
                PlaySession(item_id=played.id, played_on=date(2025, 12, 31)),
            ]
        )
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/public/items")

    assert response.status_code == 200
    by_title = {row["title"]: row for row in response.json()}
    assert by_title["Played"]["last_played_on"] == "2026-10-03"
    assert by_title["Quiet"]["last_played_on"] is None
    assert "minutes" not in response.text and '"note"' not in response.text

    # The item page says the same as the list, not a silent null.
    async with client_for(sessionmaker_for_test) as client:
        detail = await client.get(f"/api/public/items/{by_title['Played']['id']}")
    assert detail.status_code == 200
    assert detail.json()["last_played_on"] == "2026-10-03"


async def test_the_diary_is_public_games_only_and_never_the_note(
    sessionmaker_for_test,
):
    from models import PlaySession

    async with sessionmaker_for_test() as session:
        shown = Item(type=ItemType.GAME, title="Shown", status="active", is_public=True)
        hidden = Item(
            type=ItemType.GAME, title="Hidden", status="active", is_public=False
        )
        session.add_all([shown, hidden])
        await session.flush()
        session.add_all(
            [
                PlaySession(
                    item_id=shown.id,
                    played_on=date(2026, 10, 1),
                    minutes=45,
                    note="private thoughts",
                ),
                PlaySession(item_id=shown.id, played_on=date(2026, 10, 3)),
                PlaySession(item_id=shown.id, played_on=date(2025, 12, 31)),
                PlaySession(item_id=hidden.id, played_on=date(2026, 10, 2)),
            ]
        )
        await session.commit()

    async with client_for(sessionmaker_for_test) as client:
        response = await client.get("/api/public/diary", params={"year": 2026})
        bad = await client.get("/api/public/diary", params={"year": 1066})

    assert response.status_code == 200
    body = response.json()
    assert [(row["title"], row["played_on"]) for row in body] == [
        ("Shown", "2026-10-03"),
        ("Shown", "2026-10-01"),
    ]
    assert set(body[0]) == DIARY_FIELDS
    assert "private thoughts" not in response.text
    assert bad.status_code == 422


def _dated_game(title, created_at, **fields):
    return Item(
        type=ItemType.GAME,
        title=title,
        status=fields.pop("status", ItemStatus.BACKLOG),
        is_public=fields.pop("is_public", True),
        owned_format=fields.pop("owned_format", OwnedFormat.PHYSICAL),
        created_at=created_at,
        **fields,
    )


async def test_finished_owned_leaves_out_wanted_and_private_rows(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                _dated_game("Owned done", None, status=ItemStatus.FINISHED),
                _dated_game(
                    "Sold done",
                    None,
                    status=ItemStatus.FINISHED,
                    owned_format=OwnedFormat.NONE,
                ),
                _dated_game("Owned backlog", None),
                _dated_game(
                    "Private done", None, status=ItemStatus.FINISHED, is_public=False
                ),
                Item(
                    type=ItemType.MOVIE,
                    title="Film",
                    status=ItemStatus.FINISHED,
                    is_public=True,
                    owned_format=OwnedFormat.PHYSICAL,
                ),
            ]
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        everything = (await client.get("/api/public/stats")).json()
        games = (await client.get("/api/public/stats?type=game")).json()

    assert games["finished_owned"] == 1
    assert games["by_status"]["finished"] == 2
    assert everything["finished_owned"] == 2


async def test_shelf_number_follows_the_catalogue_rule(sessionmaker_for_test):
    t = datetime(2026, 1, 1, tzinfo=UTC)
    low, high = (
        uuid.UUID("00000000-0000-4000-8000-000000000001"),
        uuid.UUID("ffffffff-0000-4000-8000-000000000001"),
    )
    rows = [
        _dated_game("Newest", t + timedelta(days=5)),
        _dated_game("Tie high", t, id=high),
        _dated_game("Tie low", t, id=low),
        _dated_game("Oldest", t - timedelta(days=5)),
        _dated_game("Hidden older", t - timedelta(days=9), is_public=False),
        Item(
            type=ItemType.MOVIE,
            title="Older film",
            status=ItemStatus.BACKLOG,
            is_public=True,
            created_at=t - timedelta(days=20),
        ),
    ]
    async with sessionmaker_for_test() as session:
        session.add_all(rows)
        await session.commit()
        ids = {row.title: row.id for row in rows}
    async with client_for(sessionmaker_for_test) as client:
        numbers = {}
        for title in ("Oldest", "Tie low", "Tie high", "Newest", "Older film"):
            body = (await client.get(f"/api/public/items/{ids[title]}")).json()
            numbers[title] = body["shelf_number"]
        hidden = await client.get(f"/api/public/items/{ids['Hidden older']}")

    assert numbers == {
        "Oldest": 1,
        "Tie low": 2,
        "Tie high": 3,
        "Newest": 4,
        "Older film": 1,
    }
    assert hidden.status_code == 404


# --- play_days on the item detail (shelf cards wave B1). -------------------


async def _seed_play_days(factory):
    from models import PlaySession

    async with factory() as session:
        shown = Item(type=ItemType.GAME, title="Shown", status="active", is_public=True)
        other = Item(type=ItemType.GAME, title="Other", status="active", is_public=True)
        hidden = Item(
            type=ItemType.GAME, title="Hidden", status="active", is_public=False
        )
        session.add_all([shown, other, hidden])
        await session.flush()
        session.add_all(
            [
                PlaySession(
                    item_id=shown.id,
                    played_on=date(2026, 10, 3),
                    minutes=45,
                    note="private thoughts",
                ),
                PlaySession(item_id=shown.id, played_on=date(2026, 10, 3), minutes=20),
                PlaySession(item_id=shown.id, played_on=date(2026, 10, 1)),
                PlaySession(item_id=shown.id, played_on=date(2025, 12, 31)),
                PlaySession(item_id=other.id, played_on=date(2026, 10, 2)),
                PlaySession(item_id=hidden.id, played_on=date(2026, 10, 4)),
            ]
        )
        await session.commit()
        return shown.id, other.id, hidden.id


async def test_play_days_are_sorted_distinct_and_this_items_only(
    sessionmaker_for_test,
):
    shown, other, _ = await _seed_play_days(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/public/items/{shown}")
        other_body = (await client.get(f"/api/public/items/{other}")).json()

    assert response.json()["play_days"] == ["2025-12-31", "2026-10-01", "2026-10-03"]
    assert other_body["play_days"] == ["2026-10-02"]


async def test_play_days_leak_no_minutes_or_notes(sessionmaker_for_test):
    shown, _, _ = await _seed_play_days(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        text = (await client.get(f"/api/public/items/{shown}")).text

    assert "private thoughts" not in text
    assert '"minutes"' not in text
    assert '"note"' not in text


async def test_play_days_is_empty_without_sessions(sessionmaker_for_test):
    ids = await _seed_shelf(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get(f"/api/public/items/{ids['Hades']}")).json()

    assert body["play_days"] == []


async def test_play_days_stay_empty_for_an_item_that_is_not_a_game(
    sessionmaker_for_test,
):
    from models import PlaySession

    async with sessionmaker_for_test() as session:
        movie = Item(
            type=ItemType.MOVIE, title="Dune", status="finished", is_public=True
        )
        session.add(movie)
        await session.flush()
        session.add(PlaySession(item_id=movie.id, played_on=date(2026, 10, 2)))
        await session.commit()
        movie_id = movie.id
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get(f"/api/public/items/{movie_id}")).json()

    assert body["play_days"] == []


async def test_a_private_item_with_sessions_still_404s(sessionmaker_for_test):
    _, _, hidden = await _seed_play_days(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(f"/api/public/items/{hidden}")

    assert response.status_code == 404
