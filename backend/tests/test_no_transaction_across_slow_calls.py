"""No route holds a database transaction across a slow external call (#645).

Neon pins a backend connection for every open transaction, so a route that
reads, then waits seconds on HTTP or a model, must end the read first. Each
test wraps the session factory, and the fake outside service asserts that no
session the route opened is `in_transaction()` while it is being called. The
second kind of test changes the database during that wait and checks that the
write afterwards still treats the change correctly.
"""

import uuid
from contextlib import asynccontextmanager

import pytest
from sqlalchemy import select

from db import release_transaction
from intake import link_import
from models import (
    IntakeEntry,
    IntakeEntryState,
    IntakeSitting,
    Item,
    ItemStatus,
    ItemType,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
)
from sources import openlibrary
from sources.base import SourceError
from tests import test_closet_fitcheck as fitcheck
from tests import test_closet_today as closet_today
from tests import test_comics_routes as comics
from tests import test_discover_routes as discover
from tests import test_intake_link_routes as links
from tests import test_recommendations_routes as radar
from tests.test_intake_kinds import client_for as intake_client

pytestmark = pytest.mark.asyncio


class Recorder:
    """A session factory that remembers the sessions it hands out."""

    def __init__(self, factory):
        self._factory = factory
        self.made = []
        self.held_during_calls: list[int] = []

    def __call__(self):
        session = self._factory()
        self.made.append(session)
        return session

    def check(self) -> None:
        """Called from inside the fake service: notes open transactions."""
        self.held_during_calls.append(sum(s.in_transaction() for s in self.made))

    def assert_released(self) -> None:
        assert self.held_during_calls, "the external call was never made"
        assert self.held_during_calls == [0] * len(self.held_during_calls)


async def test_radar_holds_no_transaction_through_igdb(sessionmaker_for_test):
    await radar._seed(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)

    class Probe(radar.FakeUpcoming):
        async def upcoming(self, platforms, now):
            rec.check()
            return await super().upcoming(platforms, now)

    async with radar.radar_client(rec, igdb=Probe([radar._upcoming(40)])) as client:
        response = await client.post(
            "/api/recommendations/generate", json={"kind": "radar"}
        )
    assert response.status_code == 200
    rec.assert_released()


async def test_discover_holds_no_transaction_through_the_model(sessionmaker_for_test):
    await discover._seed(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)

    class Probe(discover.FakeProvider):
        async def complete_json(self, prompt, schema, images=None):
            rec.check()
            return await super().complete_json(prompt, schema, images)

    async with discover.discover_client(rec, Probe(payload={"picks": []})) as client:
        response = await client.post(
            "/api/recommendations/generate", json={"kind": "discover"}
        )
    assert response.status_code == 200
    rec.assert_released()


async def test_an_answer_given_during_the_model_call_survives_the_write(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    await discover._seed(factory)
    async with discover.discover_client(factory, discover.FakeProvider()) as client:
        first = await client.post(
            "/api/recommendations/generate", json={"kind": "discover"}
        )
        assert first.status_code == 200
        async with factory() as session:
            rows = list(
                await session.scalars(
                    select(Recommendation).where(
                        Recommendation.kind == RecommendationKind.DISCOVER
                    )
                )
            )
        assert rows
        target = rows[0].id

        class Answering(discover.FakeProvider):
            async def complete_json(self, prompt, schema, images=None):
                # The owner dismisses a pick while the model is thinking.
                async with factory() as other:
                    row = await other.get(Recommendation, target)
                    row.status = RecommendationStatus.DISMISSED
                    await other.commit()
                return None

    async with discover.discover_client(factory, Answering()) as client:
        second = await client.post(
            "/api/recommendations/generate", json={"kind": "discover"}
        )
    assert second.status_code == 200
    async with factory() as session:
        row = await session.get(Recommendation, target)
    assert row.status == RecommendationStatus.DISMISSED


async def test_isbn_lookup_holds_no_transaction_through_open_library(
    sessionmaker_for_test, monkeypatch
):
    rec = Recorder(sessionmaker_for_test)

    async def lookup(isbn):
        rec.check()
        return None

    monkeypatch.setattr(openlibrary, "lookup", lookup)
    async with intake_client(rec) as client:
        response = await client.get("/api/intake/isbn/9781607066019")
    assert response.status_code == 200
    assert response.json()["found"] is False
    rec.assert_released()


def _probe_resolve(monkeypatch, rec, during=None):
    async def fake(url, *, fetcher=None):
        rec.check()
        if during is not None:
            await during(url)
        return link_import.Resolution(
            link_import.normalise(url), code="robots", message="refuses"
        )

    monkeypatch.setattr(link_import, "resolve", fake)


async def test_a_link_paste_holds_no_transaction_through_the_stores(
    sessionmaker_for_test, monkeypatch
):
    rec = Recorder(sessionmaker_for_test)
    _probe_resolve(monkeypatch, rec)
    async with intake_client(rec) as client:
        sitting = await links.start(client)
        response = await links.paste(client, sitting, [links.ML, links.DUER])
    assert response.status_code == 201
    assert response.json()["kept"] == 2
    rec.assert_released()
    assert len(rec.held_during_calls) == 2


async def test_a_link_pasted_twice_at_once_is_written_once(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    rec = Recorder(factory)

    async def landed(url):
        # A second paste of the same link finishes while the stores answer.
        async with factory() as other:
            sitting_id = (await other.scalars(select(IntakeSitting.id))).first()
            payload, _ = link_import.draft(
                link_import.Resolution(url, code="robots", message="x"),
                link_import.datetime.now(link_import.UTC),
            )
            other.add(
                IntakeEntry(
                    sitting_id=sitting_id,
                    kind="garment",
                    state=IntakeEntryState.TYPED,
                    payload=payload,
                )
            )
            await other.commit()

    _probe_resolve(monkeypatch, rec, during=landed)
    async with intake_client(rec) as client:
        sitting = await links.start(client)
        response = await links.paste(client, sitting, [links.ML])
    assert response.status_code == 201
    body = response.json()
    assert (body["duplicates"], body["entries"]) == (1, [])
    async with factory() as session:
        count = len(list(await session.scalars(select(IntakeEntry))))
    assert count == 1


async def test_a_sitting_removed_during_the_paste_is_404(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    rec = Recorder(factory)

    async def removed(url):
        async with factory() as other:
            for sitting in await other.scalars(select(IntakeSitting)):
                await other.delete(sitting)
            await other.commit()

    _probe_resolve(monkeypatch, rec, during=removed)
    async with intake_client(rec) as client:
        sitting = await links.start(client)
        response = await links.paste(client, sitting, [links.ML])
    assert response.status_code == 404


async def test_follow_holds_no_transaction_through_comic_vine(sessionmaker_for_test):
    rec = Recorder(sessionmaker_for_test)

    class Probe(comics.FakeComicVine):
        async def fetch(self, external_id):
            rec.check()
            return await super().fetch(external_id)

        async def fetch_issues(self, external_id):
            rec.check()
            return await super().fetch_issues(external_id)

        async def fetch_issue_page(self, volume_id, offset):
            # The first issue sync, after the follow committed (#942).
            rec.check()
            raise SourceError("comicvine", "no pages in tests")

    async with comics.client_for(rec, Probe({comics.VOLUME: comics.SAGA_ISSUES})) as c:
        response = await c.post(
            "/api/comics/follow", json={"external_id": comics.VOLUME}
        )
    assert response.status_code == 200
    rec.assert_released()
    assert len(rec.held_during_calls) >= 3


async def test_a_series_added_during_follow_is_409_not_a_duplicate(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test

    class Racing(comics.FakeComicVine):
        async def fetch(self, external_id):
            async with factory() as other:
                other.add(
                    Item(
                        type=ItemType.COMIC,
                        title="Saga",
                        status=ItemStatus.BACKLOG,
                        external_source="comicvine",
                        external_id=external_id,
                    )
                )
                await other.commit()
            return await super().fetch(external_id)

    async with comics.client_for(factory, Racing({comics.VOLUME: []})) as c:
        response = await c.post(
            "/api/comics/follow", json={"external_id": comics.VOLUME}
        )
    assert response.status_code == 409
    async with factory() as session:
        rows = list(
            await session.scalars(select(Item).where(Item.external_id == comics.VOLUME))
        )
    assert len(rows) == 1 and uuid.UUID(str(rows[0].id))


async def test_a_link_that_landed_meanwhile_is_not_counted_twice_against_the_cap(
    sessionmaker_for_test, monkeypatch
):
    factory = sessionmaker_for_test
    rec = Recorder(factory)
    monkeypatch.setattr(link_import, "MAX_ENTRIES", 2)

    async def landed(url):
        if link_import.normalise(url) != link_import.normalise(links.ML):
            return
        async with factory() as other:
            sitting_id = (await other.scalars(select(IntakeSitting.id))).first()
            payload, _ = link_import.draft(
                link_import.Resolution(url, code="robots", message="x"),
                link_import.datetime.now(link_import.UTC),
            )
            other.add(
                IntakeEntry(
                    sitting_id=sitting_id,
                    kind="garment",
                    state=IntakeEntryState.TYPED,
                    payload=payload,
                )
            )
            await other.commit()

    _probe_resolve(monkeypatch, rec, during=landed)
    async with intake_client(rec) as client:
        sitting = await links.start(client)
        response = await links.paste(client, sitting, [links.ML, links.DUER])
    assert response.status_code == 201
    assert response.json()["duplicates"] == 1


async def test_match_this_holds_no_transaction_through_the_tag_call(
    sessionmaker_for_test,
):
    await closet_today.seed(sessionmaker_for_test)
    rec = Recorder(sessionmaker_for_test)
    tagged = {
        "items": [
            {
                "index": 0,
                "attributes": {
                    "name": "green overshirt",
                    "category": "top",
                    "primary_hex": "#336633",
                    "warmth": 2,
                    "formality": 3,
                },
            }
        ]
    }

    class Probe(closet_today.FakeProvider):
        async def complete_json(self, prompt, schema, images=None, **kwargs):
            # Both model calls: the tag call (#841's release) and the
            # ranking call (make_plan commits before it).
            rec.check()
            return await super().complete_json(prompt, schema, images, **kwargs)

    provider = Probe(
        tagged,
        closet_today.choose(
            (["wool coat", "grey sweater", "chinos", "brown boots"], "Hm.")
        ),
    )
    async with closet_today.client_for(rec, provider) as client:
        response = await client.post(
            "/api/closet/match",
            files={"photo": ("shirt.webp", closet_today._webp(), "image/webp")},
        )
    assert response.status_code == 200, response.text
    rec.assert_released()


class Opening(Recorder):
    """A recorder whose sessions already hold a transaction when the route
    gets them, as a route that read before its slow call would: only the
    route's own `release_transaction` can end it."""

    def __call__(self):
        factory = self._factory
        made = self.made

        @asynccontextmanager
        async def opened():
            async with factory() as session:
                made.append(session)
                await session.execute(select(1))
                assert session.in_transaction()
                yield session

        return opened()


async def test_fit_check_holds_no_transaction_through_resolve_fetch_or_tag(
    sessionmaker_for_test, monkeypatch
):
    rec = Opening(sessionmaker_for_test)
    fitcheck.install_network(monkeypatch, on_call=rec.check)

    class Probe(closet_today.FakeProvider):
        async def complete_json(self, prompt, schema, images=None, **kwargs):
            rec.check()
            return await super().complete_json(prompt, schema, images, **kwargs)

    async with fitcheck.client_for(rec, Probe(fitcheck.tagged())) as client:
        response = await client.post(
            "/api/closet/fit-check", json={"url": fitcheck.MULTI}
        )
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "read"
    # resolve, the photo fetch and the tag call: a short-circuit cannot pass.
    assert len(rec.held_during_calls) == 3
    rec.assert_released()


async def test_release_transaction_refuses_pending_changes(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(Item(type=ItemType.COMIC, title="x", status=ItemStatus.BACKLOG))
        with pytest.raises(RuntimeError):
            await release_transaction(session)
        await session.rollback()
        await release_transaction(session)
