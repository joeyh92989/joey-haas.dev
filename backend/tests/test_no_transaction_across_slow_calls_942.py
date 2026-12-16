"""Routes that held a transaction (or a row lock) across a slow call (#942).

Same probe as `test_no_transaction_across_slow_calls.py`: the session factory
is wrapped, and the fake outside service (HTTP, model, decode) asserts that no
session the route opened is `in_transaction()` while it runs. A row lock only
exists inside a transaction, so the same check covers the Comic Vine
`FOR UPDATE` case. Race tests change the row during the wait: the write after
it must not trust what was read before.
"""

import uuid

import pytest
from sqlalchemy import select, text

import intake.routes as intake_routes
from closet.wardrobe import photos as wardrobe_photos
from intake import seed_import
from models import IntakeSitting, Item, ItemStatus, ItemType
from sources.base import SourceDetail, SourceError
from tests import test_closet_review as review
from tests import test_comics_routes as comics
from tests import test_intake_add as intake_add
from tests import test_intake_routes as intake_photos
from tests import test_intake_seed_routes as seed_routes
from tests import test_items_bulk as items_bulk
from tests import test_items_refresh_bulk as items_refresh
from tests.physical_support import FakeIgdb, client_for, serve_fixtures
from tests.test_closet_routes import _garment, _photo, jpeg
from tests.test_closet_routes import client_for as closet_client
from tests.test_intake_kinds import client_for as intake_client
from tests.test_no_transaction_across_slow_calls import Recorder

pytestmark = pytest.mark.asyncio


async def _fail_fast(session) -> None:
    """The racing writer gives up after 3 s instead of queueing behind a row
    lock the route still holds: on the old code a regression is a test
    failure (lock timeout), not a hang."""
    await session.execute(text("SET LOCAL lock_timeout = '3s'"))


# --- Comic Vine refresh: a row lock was held across two requests -------------


class ProbedComicVine(comics.FakeComicVine):
    def __init__(self, rec, issues=None, during=None):
        super().__init__(issues)
        self.rec = rec
        self.during = during

    async def fetch(self, external_id):
        self.rec.check()
        if self.during is not None:
            await self.during()
        return await super().fetch(external_id)

    async def fetch_issues(self, external_id):
        self.rec.check()
        return await super().fetch_issues(external_id)

    async def fetch_issue_page(self, volume_id, offset):
        self.rec.check()  # the first issue sync, in a session of its own
        raise SourceError("comicvine", "no pages in tests")


async def test_comic_refresh_holds_no_lock_through_comic_vine(sessionmaker_for_test):
    item_id = await comics._seed(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)
    source = ProbedComicVine(rec, {comics.VOLUME: comics.SAGA_ISSUES})
    async with comics.client_for(rec, source) as client:
        response = await client.post(f"/api/comics/{item_id}/refresh")
    assert response.status_code == 200, response.text
    rec.assert_released()
    # fetch, fetch_issues, then the issue sync's first page
    assert len(rec.held_during_calls) >= 3


async def test_a_comic_relinked_during_refresh_is_409_and_untouched(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    item_id = await comics._seed(factory)

    async def relink():
        async with factory() as other:
            await _fail_fast(other)
            row = await other.get(Item, item_id)
            row.external_id = "9999"
            await other.commit()

    source = ProbedComicVine(Recorder(factory), during=relink)
    async with comics.client_for(factory, source) as client:
        response = await client.post(f"/api/comics/{item_id}/refresh")
    assert response.status_code == 409
    row = await comics._row(factory, item_id)
    assert row.external_id == "9999"
    assert not row.source_metadata


# --- Item metadata refresh and enrichment -------------------------------------


class ProbedIgdb(items_refresh.StubIgdb):
    def __init__(self, rec, details, during=None):
        super().__init__(details)
        self.rec = rec
        self.during = during

    async def fetch(self, external_id):
        self.rec.check()
        if self.during is not None:
            await self.during()
        return await super().fetch(external_id)

    async def fetch_many(self, external_ids):
        self.rec.check()
        if self.during is not None:
            await self.during()
        return await super().fetch_many(external_ids)


async def _game_id(factory) -> uuid.UUID:
    async with factory() as session:
        return (await session.scalars(select(Item.id))).first()


async def test_single_refresh_holds_no_transaction_through_the_source(
    sessionmaker_for_test,
):
    await items_refresh._seed(sessionmaker_for_test, items_refresh._linked("One", "1"))
    item_id = await _game_id(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)
    adapter = ProbedIgdb(rec, {"1": items_refresh._detail("1", [508], None)})
    async with items_refresh.client_for(rec, {ItemType.GAME: adapter}) as client:
        response = await client.post(f"/api/items/{item_id}/refresh-metadata")
    assert response.status_code == 200, response.text
    assert response.json()["creator"] == "Studio 1"
    rec.assert_released()


async def test_an_item_relinked_during_single_refresh_is_409(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await items_refresh._seed(factory, items_refresh._linked("One", "1"))
    item_id = await _game_id(factory)

    async def relink():
        async with factory() as other:
            await _fail_fast(other)
            row = await other.get(Item, item_id)
            row.external_id = "2"
            await other.commit()

    adapter = ProbedIgdb(
        Recorder(factory), {"1": items_refresh._detail("1", [508], None)}, relink
    )
    async with items_refresh.client_for(factory, {ItemType.GAME: adapter}) as client:
        response = await client.post(f"/api/items/{item_id}/refresh-metadata")
    assert response.status_code == 409
    row = (await items_refresh._rows(factory))["One"]
    assert row.creator is None


@pytest.mark.parametrize("change", ["external_source", "type"])
async def test_single_refresh_aborts_when_source_or_type_changes_meanwhile(
    sessionmaker_for_test, change
):
    """#1033: external_id alone is not the link; a changed source or type
    during the unlocked fetch means the fetched record is not this row's."""
    factory = sessionmaker_for_test
    await items_refresh._seed(factory, items_refresh._linked("One", "1"))
    item_id = await _game_id(factory)

    async def change_link():
        async with factory() as other:
            await _fail_fast(other)
            row = await other.get(Item, item_id)
            if change == "type":
                row.type = ItemType.MOVIE
            else:
                row.external_source = "tmdb"
            await other.commit()

    adapter = ProbedIgdb(
        Recorder(factory), {"1": items_refresh._detail("1", [508], None)}, change_link
    )
    async with items_refresh.client_for(factory, {ItemType.GAME: adapter}) as client:
        response = await client.post(f"/api/items/{item_id}/refresh-metadata")
    assert response.status_code == 409
    assert (await items_refresh._rows(factory))["One"].creator is None


async def test_a_row_whose_source_changed_during_bulk_refresh_is_skipped(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await items_refresh._seed(factory, items_refresh._linked("One", "1"))
    item_id = await _game_id(factory)

    async def change_source():
        async with factory() as other:
            await _fail_fast(other)
            row = await other.get(Item, item_id)
            row.external_source = "tmdb"
            await other.commit()

    adapter = ProbedIgdb(
        Recorder(factory), {"1": items_refresh._detail("1", [508], None)}, change_source
    )
    async with items_refresh.client_for(factory, {ItemType.GAME: adapter}) as client:
        response = await client.post("/api/items/refresh-metadata/bulk?type=game")
    assert response.json() == {"updated": 0, "skipped": 1, "failed": 0}
    assert (await items_refresh._rows(factory))["One"].creator is None


async def test_bulk_refresh_holds_no_transaction_through_igdb(sessionmaker_for_test):
    await items_refresh._seed(
        sessionmaker_for_test,
        items_refresh._linked("One", "1"),
        items_refresh._linked("Two", "2"),
    )
    rec = Recorder(sessionmaker_for_test)
    adapter = ProbedIgdb(
        rec,
        {
            "1": items_refresh._detail("1", [508], None),
            "2": items_refresh._detail("2", [508], None),
        },
    )
    async with items_refresh.client_for(rec, {ItemType.GAME: adapter}) as client:
        response = await client.post("/api/items/refresh-metadata/bulk?type=game")
    assert response.json() == {"updated": 2, "skipped": 0, "failed": 0}
    rec.assert_released()


async def test_bulk_refresh_of_comics_holds_no_transaction_per_fetch(
    sessionmaker_for_test,
):
    await items_refresh._seed(
        sessionmaker_for_test,
        {
            "title": "Saga",
            "type": ItemType.COMIC,
            "external_source": "comicvine",
            "external_id": "cv-1",
        },
    )
    rec = Recorder(sessionmaker_for_test)
    adapter = ProbedIgdb(rec, {"cv-1": items_refresh._detail("cv-1", [], None)})
    async with items_refresh.client_for(rec, {ItemType.COMIC: adapter}) as client:
        response = await client.post("/api/items/refresh-metadata/bulk?type=comic")
    assert response.json() == {"updated": 1, "skipped": 0, "failed": 0}
    rec.assert_released()


async def test_a_row_relinked_during_bulk_refresh_is_skipped(sessionmaker_for_test):
    factory = sessionmaker_for_test
    await items_refresh._seed(factory, items_refresh._linked("One", "1"))
    item_id = await _game_id(factory)

    async def relink():
        async with factory() as other:
            await _fail_fast(other)
            row = await other.get(Item, item_id)
            row.external_id = "2"
            await other.commit()

    adapter = ProbedIgdb(
        Recorder(factory), {"1": items_refresh._detail("1", [508], None)}, relink
    )
    async with items_refresh.client_for(factory, {ItemType.GAME: adapter}) as client:
        response = await client.post("/api/items/refresh-metadata/bulk?type=game")
    assert response.json() == {"updated": 0, "skipped": 1, "failed": 0}
    assert (await items_refresh._rows(factory))["One"].creator is None


class ProbedTmdb(items_bulk.StubSource):
    def __init__(self, rec):
        super().__init__()
        self.rec = rec

    async def fetch(self, external_id):
        self.rec.check()
        return await super().fetch(external_id)


async def test_bulk_create_enrichment_holds_no_transaction(sessionmaker_for_test):
    rec = Recorder(sessionmaker_for_test)
    async with items_bulk.client_for(
        rec, registry={ItemType.MOVIE: ProbedTmdb(rec)}
    ) as client:
        response = await client.post(
            "/api/items/bulk",
            json={
                "items": [
                    items_bulk._item("Dune", external_source="tmdb", external_id="1")
                ]
            },
        )
    assert response.status_code == 201, response.text
    assert response.json()["enriched"] == 1
    rec.assert_released()


async def test_intake_add_enrichment_holds_no_transaction(sessionmaker_for_test):
    rec = Recorder(sessionmaker_for_test)

    class Probed(intake_add.Stub):
        async def fetch(self, external_id):
            rec.check()
            return SourceDetail(external_id=external_id, title="Saga", year=2012)

    registry = intake_add._registry(
        **{ItemType.COMIC: Probed("comicvine", ItemType.COMIC)}
    )
    async with intake_add.client_for(rec, registry) as client:
        response = await client.post(
            "/api/intake/add",
            json={
                "kind": "comic",
                "chosen": {
                    "external_source": "comicvine",
                    "external_id": "cv-1",
                    "title": "Saga",
                    "year": 2012,
                },
                "payload": {"issues_owned": "1-6", "status": "backlog"},
            },
        )
    assert response.status_code == 201, response.text
    rec.assert_released()
    assert rec.held_during_calls


# --- The closet: the Sunday opinion and photo uploads -----------------------------


async def test_the_opinion_job_holds_no_transaction_through_the_model(
    sessionmaker_for_test,
):
    await review.seed(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)

    class Probe(review.FakeProvider):
        async def complete_json(self, prompt, schema, images=None, trace=None):
            rec.check()
            return await super().complete_json(prompt, schema, images, trace)

    provider = Probe(review.opinion_for(("never worn", "Too loud.")))
    async with review.client_for(rec, provider) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
    assert run["state"] == "ok"
    rec.assert_released()


async def test_a_garment_photo_holds_no_transaction_through_the_decode(
    sessionmaker_for_test, monkeypatch
):
    row = await _garment(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)
    real = wardrobe_photos.make_garment_image

    def probed(data):
        rec.check()
        return real(data)

    monkeypatch.setattr(wardrobe_photos, "make_garment_image", probed)
    async with closet_client(rec) as client:
        response = await _photo(client, row.id)
    assert response.status_code == 200, response.text
    rec.assert_released()


async def test_a_sitting_photo_holds_no_transaction_through_the_decode(
    sessionmaker_for_test, monkeypatch
):
    rec = Recorder(sessionmaker_for_test)
    real = intake_routes.make_reading_copy

    def probed(data):
        rec.check()
        return real(data)

    monkeypatch.setattr(intake_routes, "make_reading_copy", probed)
    async with intake_client(rec) as client:
        sitting = await intake_photos._sitting(client)
        response = await client.post(
            f"/api/intake/sittings/{sitting['id']}/photos",
            files=intake_photos._photo(),
        )
    assert response.status_code == 201, response.text
    rec.assert_released()


async def test_a_sitting_removed_during_the_decode_is_404_not_a_500(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    real = intake_routes.convert_upload

    async def removed(upload, *converters):
        done = await real(upload, *converters)
        async with factory() as other:
            await _fail_fast(other)
            for sitting in await other.scalars(select(IntakeSitting)):
                await other.delete(sitting)
            await other.commit()
        return done

    monkeypatch.setattr(intake_routes, "convert_upload", removed)
    async with intake_client(factory) as client:
        sitting = await intake_photos._sitting(client)
        response = await client.post(
            f"/api/intake/sittings/{sitting['id']}/photos",
            files=intake_photos._photo(),
        )
    assert response.status_code == 404


async def test_seed_images_hold_no_transaction_through_the_downloads(
    sessionmaker_for_test, monkeypatch
):
    rec = Recorder(sessionmaker_for_test)

    async def fake(url, **_):
        rec.check()
        return jpeg(1600, 1200)

    monkeypatch.setattr(seed_import, "fetch_image", fake)
    async with intake_client(rec) as client:
        sitting_id = await seed_routes.start(client)
        uploaded = await seed_routes.upload(client, sitting_id)
        assert uploaded.status_code == 201, uploaded.text
        body = await seed_routes.fetch_all(client, sitting_id)
    assert body["pending"] == 0
    rec.assert_released()
    assert rec.held_during_calls


# --- The physical catalogue ------------------------------------------------------


class ProbedIgdbCatalogue(FakeIgdb):
    def __init__(self, rec, **kwargs):
        super().__init__(**kwargs)
        self.rec = rec

    async def search(self, query, year=None, platform=None):
        self.rec.check()
        return await super().search(query, year, platform)

    async def fetch_many(self, ids):
        self.rec.check()
        return await super().fetch_many(ids)


def _probed_http(rec):
    inner = serve_fixtures()

    async def handler(request):
        rec.check()
        return await inner(request)

    return handler


async def test_a_store_refresh_holds_no_transaction_through_http_or_igdb(
    sessionmaker_for_test,
):
    rec = Recorder(sessionmaker_for_test)
    igdb = ProbedIgdbCatalogue(rec)
    async with client_for(rec, handler=_probed_http(rec), igdb=igdb) as client:
        response = await client.post(
            "/api/physical/refresh", json={"stores": ["super_rare"]}
        )
    assert response.status_code == 200, response.text
    assert igdb.searches, "the resolve step never searched"
    rec.assert_released()


async def test_a_registry_refresh_holds_no_transaction_through_the_sheet(
    sessionmaker_for_test,
):
    rec = Recorder(sessionmaker_for_test)
    async with client_for(
        rec, handler=_probed_http(rec), igdb=ProbedIgdbCatalogue(rec)
    ) as client:
        response = await client.post("/api/physical/refresh-registry")
    assert response.status_code == 200, response.text
    rec.assert_released()


async def test_the_switch_1_refresh_holds_no_transaction_through_igdb(
    sessionmaker_for_test,
):
    rec = Recorder(sessionmaker_for_test)
    igdb = ProbedIgdbCatalogue(rec)
    async with client_for(rec, handler=_probed_http(rec), igdb=igdb) as client:
        response = await client.post("/api/physical/refresh-switch1")
    assert response.status_code == 200, response.text
    assert igdb.fetched, "no game was fetched, so the write phase was never probed"
    rec.assert_released()


_ = ItemStatus  # re-exported for readers of the seed helpers above


async def test_the_photo_sitting_lock_is_for_no_key_update(sessionmaker_for_test):
    """A photo or entry insert on the sitting takes FOR KEY SHARE through its
    foreign key; a plain FOR UPDATE on the sitting would block it."""
    from sqlalchemy import event

    factory = sessionmaker_for_test
    statements: list[str] = []
    engine = factory.kw["bind"].sync_engine

    def record(conn, cursor, statement, *args):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        async with intake_client(factory) as client:
            sitting = await intake_photos._sitting(client)
            response = await client.post(
                f"/api/intake/sittings/{sitting['id']}/photos",
                files=intake_photos._photo(),
            )
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert response.status_code == 201, response.text
    locks = [s for s in statements if "intake_sittings" in s and "FOR " in s]
    assert locks, "the sitting was never locked"
    assert all("FOR NO KEY UPDATE" in s for s in locks), locks
