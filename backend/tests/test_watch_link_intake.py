"""A disc created through the shared commit path links to the watch log (#1065)."""

from datetime import date

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event, select

import watch_log as wl
from models import Item, ItemStatus, ItemType, OwnedFormat, Watch, WatchTitle
from shelf.commit import RowRefused, commit_items
from shelf.schemas import ItemIn
from tests.public_support import install_public
from tests.test_intake_add import client_for as intake_client
from tests.test_items_bulk import _item
from tests.test_items_bulk import client_for as bulk_client
from tests.test_watch_log_routes import client_for as items_client

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 14)
D1 = date(2026, 11, 1)


async def _titles(factory) -> list[WatchTitle]:
    async with factory() as session:
        return list((await session.scalars(select(WatchTitle))).all())


async def _bulk(factory, *rows):
    async with bulk_client(factory) as client:
        response = await client.post("/api/items/bulk", json={"items": list(rows)})
    assert response.status_code == 201, response.text
    return response.json()


async def test_a_disc_added_through_intake_links_to_a_new_title(sessionmaker_for_test):
    async with intake_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/intake/add",
            json={
                "kind": "movie",
                "chosen": {
                    "external_source": "tmdb",
                    "external_id": "438631",
                    "title": "Dune",
                    "year": 2021,
                    "thumbnail_url": "https://example.com/dune.jpg",
                },
                "payload": {"status": "backlog"},
            },
        )
    assert response.status_code == 201, response.text
    (title,) = await _titles(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        (item,) = (await session.scalars(select(Item))).all()
    assert (title.media_type, title.tmdb_id) == ("movie", 438631)
    assert (title.title, title.year) == ("Dune", 2021)
    assert title.poster_url == "https://example.com/dune.jpg"
    assert title.item_id == item.id


async def test_a_disc_imported_in_bulk_links(sessionmaker_for_test):
    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert str(title.item_id) == body["ids"][0]
    assert title.tmdb_id == 438631


async def test_an_existing_title_is_reconciled_onto_the_new_disc(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(media_type="movie", tmdb_id=438631, title="Dune")
        session.add(title)
        await session.flush()
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.set_rating(session, title, 9)
        await session.commit()
        title_id = title.id

    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )

    async with sessionmaker_for_test() as session:
        (item,) = (await session.scalars(select(Item))).all()
        title = await session.get(WatchTitle, title_id)
        watch = (await session.scalars(select(Watch))).one()
    assert title.item_id == item.id
    assert item.rating == 9
    assert item.times_completed == 1
    assert watch.playthrough_id is not None


async def test_a_hand_entered_movie_stays_unlinked(sessionmaker_for_test):
    await _bulk(sessionmaker_for_test, _item("Heat"))
    assert await _titles(sessionmaker_for_test) == []


async def test_a_non_movie_with_a_tmdb_source_is_not_linked(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item("Severance", type="game", external_source="tmdb", external_id="95396"),
    )
    assert await _titles(sessionmaker_for_test) == []


async def test_a_non_tmdb_movie_is_not_linked(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="other", external_id="438631"),
    )
    assert await _titles(sessionmaker_for_test) == []


async def test_a_title_linked_to_another_disc_is_left_alone(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        other = Item(type=ItemType.MOVIE, title="Dune (4K)", status=ItemStatus.BACKLOG)
        session.add(other)
        await session.flush()
        session.add(
            WatchTitle(
                media_type="movie", tmdb_id=438631, title="Dune", item_id=other.id
            )
        )
        await session.commit()
        other_id = other.id

    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    assert body["created"] == 1
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id == other_id


async def test_a_future_dated_watch_refuses_the_row(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(media_type="movie", tmdb_id=438631, title="Dune")
        session.add(title)
        await session.flush()
        session.add(Watch(title_id=title.id, watched_on=date(2026, 12, 20)))
        await session.commit()

    row = ItemIn(
        type=ItemType.MOVIE,
        title="Dune",
        status=ItemStatus.BACKLOG,
        owned_format=OwnedFormat.PHYSICAL,
        external_source="tmdb",
        external_id="438631",
    )
    async with sessionmaker_for_test() as session:
        with pytest.raises(RowRefused) as refused:
            await commit_items(session, [row], today=TODAY)
    assert refused.value.index == 0


async def _public_title(factory, tmdb_id, name="Dune", **extra):
    async with factory() as session:
        session.add(
            WatchTitle(
                media_type="movie",
                tmdb_id=tmdb_id,
                title=name,
                is_public=True,
                **extra,
            )
        )
        await session.commit()


async def _items(factory) -> dict[str, Item]:
    async with factory() as session:
        return {i.title: i for i in (await session.scalars(select(Item))).all()}


async def test_a_bulk_disc_inherits_a_public_title_visibility(sessionmaker_for_test):
    await _public_title(sessionmaker_for_test, 438631)
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    items = await _items(sessionmaker_for_test)
    assert title.item_id == items["Dune"].id
    assert title.is_public is True
    assert items["Dune"].is_public is True


async def test_an_intake_disc_inherits_a_public_title_visibility(
    sessionmaker_for_test,
):
    await _public_title(sessionmaker_for_test, 438631)
    async with intake_client(sessionmaker_for_test) as client:
        response = await client.post(
            "/api/intake/add",
            json={
                "kind": "movie",
                "chosen": {
                    "external_source": "tmdb",
                    "external_id": "438631",
                    "title": "Dune",
                    "year": 2021,
                },
                "payload": {"status": "backlog"},
            },
        )
    assert response.status_code == 201, response.text
    (title,) = await _titles(sessionmaker_for_test)
    items = await _items(sessionmaker_for_test)
    assert title.item_id == items["Dune"].id
    assert title.is_public is True
    assert items["Dune"].is_public is True


async def test_only_the_public_title_disc_is_made_public_in_a_bulk(
    sessionmaker_for_test,
):
    await _public_title(sessionmaker_for_test, 1, "Public")
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=2, title="Private"))
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Public", external_source="tmdb", external_id="1"),
        _item("Private", external_source="tmdb", external_id="2"),
        _item("Fresh", external_source="tmdb", external_id="3"),
    )
    titles = {t.tmdb_id: t for t in await _titles(sessionmaker_for_test)}
    items = await _items(sessionmaker_for_test)
    assert {k: v.is_public for k, v in titles.items()} == {1: True, 2: False, 3: False}
    assert {k: v.is_public for k, v in items.items()} == {
        "Public": True,
        "Private": False,
        "Fresh": False,
    }
    assert all(t.item_id is not None for t in titles.values())


async def test_a_public_disc_does_not_make_a_private_title_public(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=438631, title="Dune"))
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631", is_public=True),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id is not None
    assert title.is_public is False
    assert (await _items(sessionmaker_for_test))["Dune"].is_public is True


async def test_a_private_title_stays_private_with_a_private_disc(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=438631, title="Dune"))
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id is not None
    assert title.is_public is False
    assert (await _items(sessionmaker_for_test))["Dune"].is_public is False


async def test_manual_link_of_a_private_item_still_makes_the_title_private(
    sessionmaker_for_test,
):
    await _public_title(sessionmaker_for_test, 438631)
    async with sessionmaker_for_test() as session:
        item = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.flush()
        title = (await session.scalars(select(WatchTitle))).one()
        await wl.link(session, title, item, today=TODAY)
        await session.commit()
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id is not None
    assert title.is_public is False


async def test_a_public_title_with_history_reconciles_and_stays_public(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(
            media_type="movie", tmdb_id=438631, title="Dune", is_public=True
        )
        session.add(title)
        await session.flush()
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.set_rating(session, title, 9)
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    item = (await _items(sessionmaker_for_test))["Dune"]
    assert title.is_public is True
    assert item.is_public is True
    assert title.item_id == item.id
    assert item.rating == 9
    assert item.times_completed == 1


async def test_a_new_title_for_a_private_item_is_private(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert title.is_public is False


async def test_a_stopped_watch_is_left_open(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(media_type="movie", tmdb_id=438631, title="Dune")
        session.add(title)
        await session.flush()
        session.add(Watch(title_id=title.id, watched_on=D1, minutes_in=40))
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
    )
    async with sessionmaker_for_test() as session:
        watch = (await session.scalars(select(Watch))).one()
        (item,) = (await session.scalars(select(Item))).all()
    assert watch.playthrough_id is None
    assert watch.minutes_in == 40
    assert item.times_completed == 0


async def test_two_movies_in_one_bulk_both_link(sessionmaker_for_test):
    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
        _item("Arrival", external_source="tmdb", external_id="329865"),
    )
    titles = await _titles(sessionmaker_for_test)
    assert {t.tmdb_id for t in titles} == {438631, 329865}
    assert {str(t.item_id) for t in titles} == set(body["ids"])


async def test_the_item_rating_goes_to_a_title_without_one(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=438631, title="Dune"))
        await session.commit()
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631", rating=7),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert title.rating == 7


async def test_a_mixed_batch_links_and_reconciles_in_one_bulk(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        title = WatchTitle(media_type="movie", tmdb_id=2, title="Arrival")
        session.add(title)
        await session.flush()
        await wl.log_watch(session, title, D1, today=TODAY)
        await wl.set_rating(session, title, 8)
        await session.commit()
        old_id = title.id

    body = await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="3", rating=6),
        _item("Arrival", external_source="tmdb", external_id="2"),
        _item("Heat"),
        _item("Alien", external_source="other", external_id="9"),
        _item("Tenet", external_source="tmdb", external_id="1"),
    )
    ids = body["ids"]
    titles = {t.tmdb_id: t for t in await _titles(sessionmaker_for_test)}
    assert set(titles) == {1, 2, 3}
    assert str(titles[3].item_id) == ids[0]
    assert str(titles[2].item_id) == ids[1]
    assert titles[2].id == old_id
    assert str(titles[1].item_id) == ids[4]
    assert titles[3].rating == 6
    assert titles[1].rating is None
    assert not any(t.is_public for t in titles.values())
    async with sessionmaker_for_test() as session:
        arrival = await session.get(Item, titles[2].item_id)
        watch = (await session.scalars(select(Watch))).one()
    assert arrival.rating == 8
    assert arrival.times_completed == 1
    assert watch.playthrough_id is not None


async def test_titles_in_opposite_orders_both_link(sessionmaker_for_test):
    first = await _bulk(
        sessionmaker_for_test,
        _item("B", external_source="tmdb", external_id="20"),
        _item("A", external_source="tmdb", external_id="10"),
    )
    second = await _bulk(
        sessionmaker_for_test,
        _item("C", external_source="tmdb", external_id="30"),
        _item("D", external_source="tmdb", external_id="40"),
    )
    by_tmdb = {t.tmdb_id: str(t.item_id) for t in await _titles(sessionmaker_for_test)}
    assert by_tmdb == {
        20: first["ids"][0],
        10: first["ids"][1],
        30: second["ids"][0],
        40: second["ids"][1],
    }


async def test_a_finished_new_disc_gets_its_disc_watch(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item(
            "Dune",
            external_source="tmdb",
            external_id="438631",
            status="finished",
            finished_at="2026-11-02",
        ),
        _item("Arrival", external_source="tmdb", external_id="329865"),
    )
    titles = {t.tmdb_id: t for t in await _titles(sessionmaker_for_test)}
    async with sessionmaker_for_test() as session:
        watch = (await session.scalars(select(Watch))).one()
    assert watch.title_id == titles[438631].id
    assert watch.where_watched == "disc"
    assert watch.playthrough_id is not None
    assert titles[329865].item_id is not None


async def test_a_title_not_created_by_this_call_never_takes_the_fast_path(
    sessionmaker_for_test, monkeypatch
):
    # A title that already exists (or that a racing writer made first) is not
    # in the insert's RETURNING, so it must go through the full `link`.
    async with sessionmaker_for_test() as session:
        session.add(WatchTitle(media_type="movie", tmdb_id=438631, title="Dune"))
        await session.commit()
    linked: list[int] = []
    real_link = wl.link

    async def spy(session, title, item, **kwargs):
        linked.append(title.tmdb_id)
        return await real_link(session, title, item, **kwargs)

    monkeypatch.setattr(wl, "link", spy)
    await _bulk(
        sessionmaker_for_test,
        _item("Dune", external_source="tmdb", external_id="438631"),
        _item("Arrival", external_source="tmdb", external_id="329865"),
    )
    assert linked == [438631]
    titles = {t.tmdb_id: t for t in await _titles(sessionmaker_for_test)}
    assert titles[438631].item_id is not None
    assert titles[329865].item_id is not None


async def test_one_tmdb_id_under_two_external_ids_links_the_first_disc_only(
    sessionmaker_for_test,
):
    body = await _bulk(
        sessionmaker_for_test,
        _item("Heat", external_source="tmdb", external_id="3"),
        _item("Heat again", external_source="tmdb", external_id="03"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert str(title.item_id) == body["ids"][0]
    assert title.tmdb_id == 3
    async with sessionmaker_for_test() as session:
        assert len((await session.scalars(select(Item))).all()) == 2


async def test_a_want_list_movie_is_not_linked_to_a_public_title(
    sessionmaker_for_test,
):
    await _public_title(sessionmaker_for_test, 438631)
    await _bulk(
        sessionmaker_for_test,
        _item(
            "Dune",
            external_source="tmdb",
            external_id="438631",
            owned_format="none",
        ),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id is None
    assert title.is_public is True
    assert (await _items(sessionmaker_for_test))["Dune"].is_public is False


async def test_a_want_list_movie_creates_no_title(sessionmaker_for_test):
    await _bulk(
        sessionmaker_for_test,
        _item(
            "Dune",
            external_source="tmdb",
            external_id="438631",
            owned_format="none",
        ),
    )
    assert await _titles(sessionmaker_for_test) == []


async def test_a_movie_with_no_owned_format_still_links(sessionmaker_for_test):
    body = await _bulk(
        sessionmaker_for_test,
        _item(
            "Dune",
            external_source="tmdb",
            external_id="438631",
            owned_format=None,
        ),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert str(title.item_id) == body["ids"][0]


# --- PATCH keeps the link in step with owned_format (#1277). ----------------


async def _owned_row(
    factory,
    *,
    owned_format=OwnedFormat.NONE,
    public=False,
    title_public: bool | None = None,
    linked=False,
    item_type=ItemType.MOVIE,
    source="tmdb",
    rating=None,
    title_rating=None,
):
    """A film row, and a title for it unless `title_public` is None."""
    async with factory() as session:
        item = Item(
            type=item_type,
            title="Dune",
            status=ItemStatus.BACKLOG,
            owned_format=owned_format,
            external_source=source,
            external_id="438631",
            is_public=public,
            rating=rating,
        )
        session.add(item)
        await session.flush()
        if title_public is not None:
            session.add(
                WatchTitle(
                    media_type="movie",
                    tmdb_id=438631,
                    title="Dune",
                    is_public=title_public,
                    item_id=item.id if linked else None,
                    rating=title_rating,
                )
            )
        await session.commit()
        return item.id


async def _patch(factory, item_id, **body):
    async with items_client(factory) as client:
        return await client.patch(f"/api/items/{item_id}", json=body)


@pytest.mark.parametrize("current", [OwnedFormat.PHYSICAL, OwnedFormat.NONE])
@pytest.mark.parametrize("public", [False, True])
async def test_patching_a_linked_film_to_want_unlinks_it(
    sessionmaker_for_test, current, public
):
    item_id = await _owned_row(
        sessionmaker_for_test,
        owned_format=current,
        public=public,
        title_public=True,
        linked=True,
    )
    response = await _patch(sessionmaker_for_test, item_id, owned_format="none")
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (None, public)


async def test_want_and_private_in_one_patch_makes_the_title_private(
    sessionmaker_for_test,
):
    item_id = await _owned_row(
        sessionmaker_for_test,
        owned_format=OwnedFormat.PHYSICAL,
        public=True,
        title_public=True,
        linked=True,
    )
    response = await _patch(
        sessionmaker_for_test, item_id, owned_format="none", is_public=False
    )
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (None, False)


@pytest.mark.parametrize("owned_format", ["physical", None])
async def test_a_want_row_that_becomes_owned_links_to_a_new_private_title(
    sessionmaker_for_test, owned_format
):
    item_id = await _owned_row(sessionmaker_for_test, public=True)
    response = await _patch(sessionmaker_for_test, item_id, owned_format=owned_format)
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (item_id, False)


async def test_a_private_title_stays_private_when_its_disc_arrives(
    sessionmaker_for_test,
):
    item_id = await _owned_row(sessionmaker_for_test, public=True, title_public=False)
    await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (item_id, False)


@pytest.mark.parametrize(
    ("public", "patched", "linked"),
    [(False, {}, False), (True, {"is_public": False}, False),
     (False, {"is_public": True}, True), (True, {}, True)],
)  # fmt: skip
async def test_linking_on_patch_never_changes_what_is_public(
    sessionmaker_for_test, public, patched, linked
):
    item_id = await _owned_row(sessionmaker_for_test, public=public, title_public=True)
    response = await _patch(
        sessionmaker_for_test, item_id, owned_format="physical", **patched
    )
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (item_id if linked else None, True)


async def test_patching_to_owned_leaves_a_title_with_a_disc_alone(
    sessionmaker_for_test,
):
    other = await _owned_row(
        sessionmaker_for_test,
        owned_format=OwnedFormat.PHYSICAL,
        source="other",
        title_public=False,
        linked=True,
    )
    item_id = await _owned_row(sessionmaker_for_test)
    response = await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id == other


async def test_retype_and_owned_in_one_patch_links(sessionmaker_for_test):
    item_id = await _owned_row(sessionmaker_for_test, item_type=ItemType.GAME)
    response = await _patch(
        sessionmaker_for_test, item_id, type="movie", owned_format="physical"
    )
    assert response.status_code == 200, response.text
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id == item_id


async def test_a_patched_rating_wins_over_the_titles_when_linking(
    sessionmaker_for_test,
):
    item_id = await _owned_row(
        sessionmaker_for_test, title_public=False, title_rating=4
    )
    response = await _patch(
        sessionmaker_for_test, item_id, owned_format="physical", rating=9
    )
    assert response.status_code == 200, response.text
    assert response.json()["rating"] == 9
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.rating) == (item_id, 9)


async def test_a_refused_link_on_patch_is_a_422_and_writes_nothing(
    sessionmaker_for_test, monkeypatch
):
    item_id = await _owned_row(sessionmaker_for_test)

    async def refuse(*_args, **_kwargs):
        raise wl.WatchLogError("No.")

    monkeypatch.setattr(wl, "link", refuse)
    response = await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    assert (response.status_code, response.json()["detail"]) == (422, "No.")
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, item_id)
        assert item is not None and item.owned_format == OwnedFormat.NONE
    assert await _titles(sessionmaker_for_test) == []


async def test_link_refuses_a_want_row(sessionmaker_for_test):
    item_id = await _owned_row(sessionmaker_for_test, title_public=False)
    async with sessionmaker_for_test() as session:
        title = (await session.scalars(select(WatchTitle))).one()
        item = await session.get(Item, item_id)
        assert item is not None
        with pytest.raises(wl.WatchLogError):
            await wl.link(session, title, item, today=TODAY)


# --- A link must not copy private data onto a public item (#1277). ---------

_WATCHED = {
    "finished": {"watched_on": D1},
    "stopped": {"watched_on": D1, "minutes_in": 20},
}


async def _add_watch(factory, kind):
    async with factory() as session:
        title = (await session.scalars(select(WatchTitle))).one()
        session.add(Watch(title_id=title.id, **_WATCHED[kind]))
        await session.commit()


async def _assert_skipped(factory, item_id):
    """The item took nothing from the title, and the title holds no disc."""
    async with factory() as session:
        item = await session.get(Item, item_id)
        title = (await session.scalars(select(WatchTitle))).one()
    assert item is not None
    assert (item.rating, item.status) == (None, ItemStatus.BACKLOG)
    assert (item.finished_at, item.times_completed) == (None, 0)
    assert (title.item_id, title.is_public) == (None, False)


@pytest.mark.parametrize(
    ("rating", "watches"),
    [(8, ["finished"]), (8, []), (None, ["finished"]), (None, ["stopped"])],
)
async def test_a_public_disc_takes_nothing_from_a_private_title_with_data(
    sessionmaker_for_test, rating, watches
):
    item_id = await _owned_row(
        sessionmaker_for_test, public=True, title_public=False, title_rating=rating
    )
    for kind in watches:
        await _add_watch(sessionmaker_for_test, kind)
    response = await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    assert response.status_code == 200, response.text
    await _assert_skipped(sessionmaker_for_test, item_id)


@pytest.mark.parametrize(
    ("public", "title_public"), [(False, False), (True, True)]
)  # fmt: skip
async def test_a_title_with_data_links_when_visibility_matches(
    sessionmaker_for_test, public, title_public
):
    item_id = await _owned_row(
        sessionmaker_for_test,
        public=public,
        title_public=title_public,
        title_rating=8,
    )
    await _add_watch(sessionmaker_for_test, "finished")
    response = await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    assert response.status_code == 200, response.text
    assert (response.json()["rating"], response.json()["times_completed"]) == (8, 1)
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (item_id, title_public)


async def test_want_then_owned_retries_a_skipped_link(sessionmaker_for_test):
    item_id = await _owned_row(
        sessionmaker_for_test, public=True, title_public=False, title_rating=8
    )
    await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    await _assert_skipped(sessionmaker_for_test, item_id)

    # Matching visibility alone retries nothing.
    await _patch(sessionmaker_for_test, item_id, is_public=False)
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id is None

    await _patch(sessionmaker_for_test, item_id, owned_format="none")
    response = await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    assert response.status_code == 200, response.text
    assert response.json()["rating"] == 8
    (title,) = await _titles(sessionmaker_for_test)
    assert title.item_id == item_id


async def test_a_public_disc_on_a_private_title_ends_unlinked_after_a_round_trip(
    sessionmaker_for_test,
):
    """Intended: want and back to owned does not restore a link across
    visibility. The disc keeps what it had, and nothing turns public."""
    item_id = await _owned_row(
        sessionmaker_for_test, title_public=False, title_rating=8
    )
    await _add_watch(sessionmaker_for_test, "finished")
    await _patch(sessionmaker_for_test, item_id, owned_format="physical")
    await _patch(sessionmaker_for_test, item_id, is_public=True)
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (item_id, False)

    for owned_format in ("none", "physical"):
        response = await _patch(
            sessionmaker_for_test, item_id, owned_format=owned_format
        )
        assert response.status_code == 200, response.text

    body = response.json()
    assert (body["rating"], body["times_completed"]) == (8, 1)
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public, title.rating) == (None, False, 8)


@pytest.mark.parametrize(
    ("current", "target"),
    [(OwnedFormat.NONE, "physical"), (OwnedFormat.PHYSICAL, "none")],
)
async def test_an_owned_format_patch_locks_the_item_before_it_writes(
    sessionmaker_for_test, current, target
):
    """The item's lock comes first: its first read is FOR UPDATE, so the choice
    to link or unlink is made on a row no other writer can move."""
    item_id = await _owned_row(
        sessionmaker_for_test,
        owned_format=current,
        title_public=False,
        linked=current != OwnedFormat.NONE,
    )
    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append(" ".join(statement.split()))

    engine = sessionmaker_for_test.kw["bind"].sync_engine
    event.listen(engine, "before_cursor_execute", record)
    try:
        response = await _patch(sessionmaker_for_test, item_id, owned_format=target)
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert response.status_code == 200, response.text
    reads = [s for s in statements if s.startswith("SELECT") and "FROM items" in s]
    assert reads[0].endswith("FOR UPDATE"), reads[0]


# --- #1318: a link never puts a private title's data on a public item. -------

PRIVATE_DATA = ["rating", "finished", "stopped"]


async def seed_private_title(factory, data, tmdb_id=900001):
    """A private film title holding one kind of private data (None: empty)."""
    async with factory() as session:
        title = WatchTitle(media_type="movie", tmdb_id=tmdb_id, title="Invented Film")
        session.add(title)
        await session.flush()
        if data == "rating":
            title.rating = 3
        elif data is not None:
            minutes_in = 40 if data == "stopped" else None
            session.add(Watch(title_id=title.id, watched_on=D1, minutes_in=minutes_in))
        await session.commit()


async def _title_by_tmdb(session, tmdb_id):
    title = await session.scalar(
        select(WatchTitle).where(WatchTitle.tmdb_id == tmdb_id)
    )
    assert title is not None
    return title


async def _public_row(factory, name="Invented Disc"):
    app = FastAPI()
    install_public(app, factory)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        response = await client.get("/api/public/items")
    assert response.status_code == 200, response.text
    (public,) = [row for row in response.json() if row["title"] == name]
    return public


async def assert_nothing_published(factory, name="Invented Disc", tmdb_id=900001):
    """The public read and the item carry nothing from the title, and the title
    is still unlinked."""
    public = await _public_row(factory, name)
    assert public["finishes"] == []
    assert public["times_completed"] == 0
    assert public["rating"] is None
    assert public["finished_at"] is None
    assert public["status"] == "backlog"
    item = (await _items(factory))[name]
    assert (item.rating, item.times_completed, item.finished_at) == (None, 0, None)
    async with factory() as session:
        title = await _title_by_tmdb(session, tmdb_id)
    assert title.item_id is None
    assert title.is_public is False


async def _title_data(factory, tmdb_id=900001):
    async with factory() as session:
        title = await _title_by_tmdb(session, tmdb_id)
        watches = (
            await session.scalars(select(Watch).where(Watch.title_id == title.id))
        ).all()
    return title.rating, [
        (w.watched_on, w.minutes_in, w.playthrough_id) for w in watches
    ]


@pytest.mark.parametrize("data", PRIVATE_DATA)
async def test_a_public_bulk_disc_does_not_take_private_title_data(
    sessionmaker_for_test, data
):
    await seed_private_title(sessionmaker_for_test, data)
    before = await _title_data(sessionmaker_for_test)
    body = await _bulk(
        sessionmaker_for_test,
        _item(
            "Invented Disc",
            external_source="tmdb",
            external_id="900001",
            is_public=True,
        ),
        _item("Invented Other", external_source="tmdb", external_id="900002"),
    )
    assert body["created"] == 2
    async with sessionmaker_for_test() as session:
        other = await _title_by_tmdb(session, 900002)
        assert other.item_id is not None
    assert await _title_data(sessionmaker_for_test) == before
    await assert_nothing_published(sessionmaker_for_test)


@pytest.mark.parametrize("data", PRIVATE_DATA)
async def test_a_private_bulk_disc_still_takes_private_title_data(
    sessionmaker_for_test, data
):
    await seed_private_title(sessionmaker_for_test, data)
    body = await _bulk(
        sessionmaker_for_test,
        _item("Invented Disc", external_source="tmdb", external_id="900001"),
    )
    (title,) = await _titles(sessionmaker_for_test)
    assert str(title.item_id) == body["ids"][0]
    async with sessionmaker_for_test() as session:
        item = await session.get(Item, title.item_id)
        watches = (await session.scalars(select(Watch))).all()
    assert item is not None
    if data == "rating":
        assert item.rating == 3
    elif data == "finished":
        (watch,) = watches
        assert item.times_completed == 1
        assert watch.playthrough_id is not None
    else:
        (watch,) = watches
        assert (item.times_completed, watch.playthrough_id) == (0, None)


@pytest.mark.parametrize("data", PRIVATE_DATA)
async def test_a_rated_public_bulk_disc_keeps_its_own_rating(
    sessionmaker_for_test, data
):
    await seed_private_title(sessionmaker_for_test, data)
    before = await _title_data(sessionmaker_for_test)
    await _bulk(
        sessionmaker_for_test,
        _item(
            "Invented Disc",
            external_source="tmdb",
            external_id="900001",
            is_public=True,
            rating=9,
        ),
    )
    assert await _title_data(sessionmaker_for_test) == before
    (title,) = await _titles(sessionmaker_for_test)
    assert (title.item_id, title.is_public) == (None, False)
    item = (await _items(sessionmaker_for_test))["Invented Disc"]
    assert (item.rating, item.times_completed) == (9, 0)
    public = await _public_row(sessionmaker_for_test)
    assert (public["rating"], public["finishes"]) == (9, [])
