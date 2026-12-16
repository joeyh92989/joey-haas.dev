"""Shelf lists: the admin routes (shelf_lists.py), the public reads
(public_lists.py) and the item take (migration 0036)."""

import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from public_support import install_public
from sqlalchemy import select
from starlette.middleware.sessions import SessionMiddleware

from models import Item, ItemType, ShelfList, ShelfListEntry
from shelf import items_routes
from shelf import lists as shelf_lists

pytestmark = pytest.mark.asyncio

SMOKE = Path(__file__).resolve().parents[2] / "scripts" / "smoke.sh"


@asynccontextmanager
async def client_for(factory, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    app.include_router(shelf_lists.router)
    install_public(app, factory)
    app.state.session_factory = factory
    items_routes.install(app, items_routes.ItemsDeps())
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


async def _items(factory, *specs):
    """specs: (title, is_public, cover). Returns the ids as strings."""
    ids = []
    async with factory() as session:
        for title, is_public, cover in specs:
            item = Item(
                type=ItemType.GAME,
                title=title,
                status="backlog",
                is_public=is_public,
                cover_url=cover,
                slug=title.lower().replace(" ", "-"),
            )
            session.add(item)
            await session.flush()
            ids.append(str(item.id))
        await session.commit()
    return ids


async def _list(client, ids, notes=None, public=True, title="Best RPGs"):
    made = await client.post("/api/lists", json={"title": title, "is_public": public})
    assert made.status_code == 201, made.text
    list_id = made.json()["id"]
    entries = [
        {"item_id": item_id, "note": (notes or {}).get(item_id)} for item_id in ids
    ]
    put = await client.put(f"/api/lists/{list_id}/entries", json={"entries": entries})
    assert put.status_code == 200, put.text
    return made.json(), put.json()


async def test_admin_routes_require_sign_in(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        some = str(uuid.uuid4())
        assert (await client.get("/api/lists")).status_code == 401
        assert (await client.post("/api/lists", json={"title": "x"})).status_code == 401
        assert (await client.get(f"/api/lists/{some}")).status_code == 401
        assert (await client.patch(f"/api/lists/{some}", json={})).status_code == 401
        assert (await client.delete(f"/api/lists/{some}")).status_code == 401
        put = await client.put(f"/api/lists/{some}/entries", json={"entries": []})
        assert put.status_code == 401


async def test_create_makes_a_slug_and_edits_and_deletes(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        made = (await client.post("/api/lists", json={"title": "Best RPGs"})).json()
        assert made["slug"] == "best-rpgs"
        assert made["is_public"] is False
        again = (await client.post("/api/lists", json={"title": "Best RPGs"})).json()
        assert again["slug"] == "best-rpgs-2"
        clash = await client.patch(
            f"/api/lists/{again['id']}", json={"slug": "best-rpgs"}
        )
        assert clash.status_code == 409
        edited = await client.patch(
            f"/api/lists/{made['id']}",
            json={
                "title": "Top RPGs",
                "description": " Mine ",
                "is_public": True,
                "slug": "top-rpgs",
            },
        )
        body = edited.json()
        assert (body["title"], body["description"], body["slug"]) == (
            "Top RPGs",
            "Mine",
            "top-rpgs",
        )
        assert body["is_public"] is True
        listed = (await client.get("/api/lists")).json()
        assert {row["slug"] for row in listed} == {"top-rpgs", "best-rpgs-2"}
        assert (await client.delete(f"/api/lists/{made['id']}")).status_code == 204
        assert (await client.get(f"/api/lists/{made['id']}")).status_code == 404


async def test_entries_are_replaced_in_order_in_one_call(sessionmaker_for_test):
    a, b, c = await _items(
        sessionmaker_for_test, ("A", True, None), ("B", True, None), ("C", False, None)
    )
    async with client_for(sessionmaker_for_test) as client:
        made, first = await _list(client, [a, b, c], notes={a: "  first  "})
        assert [e["item_id"] for e in first["entries"]] == [a, b, c]
        assert [e["position"] for e in first["entries"]] == [1, 2, 3]
        assert first["entries"][0]["note"] == "first"
        assert first["count"] == 3
        # A full reorder swaps positions, which a row-by-row write would trip on.
        put = await client.put(
            f"/api/lists/{made['id']}/entries",
            json={"entries": [{"item_id": c}, {"item_id": b}, {"item_id": a}]},
        )
        assert [e["item_id"] for e in put.json()["entries"]] == [c, b, a]
        shown = (await client.get(f"/api/lists/{made['id']}")).json()
        assert [e["is_public"] for e in shown["entries"]] == [False, True, True]
        dup = await client.put(
            f"/api/lists/{made['id']}/entries",
            json={"entries": [{"item_id": a}, {"item_id": a}]},
        )
        assert dup.status_code == 422
        unknown = await client.put(
            f"/api/lists/{made['id']}/entries",
            json={"entries": [{"item_id": str(uuid.uuid4())}]},
        )
        assert unknown.status_code == 422
        long = await client.put(
            f"/api/lists/{made['id']}/entries",
            json={"entries": [{"item_id": a, "note": "x" * 201}]},
        )
        assert long.status_code == 422
        # The failed writes left the order alone.
        kept = (await client.get(f"/api/lists/{made['id']}")).json()
        assert [e["item_id"] for e in kept["entries"]] == [c, b, a]
        cleared = await client.put(
            f"/api/lists/{made['id']}/entries", json={"entries": []}
        )
        assert cleared.json()["count"] == 0


async def test_public_lists_skip_private_lists_and_private_items(
    sessionmaker_for_test,
):
    ids = await _items(
        sessionmaker_for_test,
        ("One", True, "http://c/1"),
        ("Hidden", False, "http://c/h"),
        ("Two", True, "http://c/2"),
        ("Three", True, None),
    )
    one, _hidden, two, three = ids
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, ids, notes={two: "the best"}, title="Ranked")
        await _list(client, [one], public=False, title="Secret")
        rows = (await client.get("/api/public/lists")).json()
        assert rows == [
            {
                "slug": "ranked",
                "title": "Ranked",
                "description": None,
                "count": 3,
                "covers": ["http://c/1", "http://c/2"],
            }
        ]
        page = (await client.get("/api/public/lists/ranked")).json()
        assert set(page) == {"slug", "title", "description", "entries"}
        assert [(e["position"], e["item"]["id"]) for e in page["entries"]] == [
            (1, one),
            (2, two),
            (3, three),
        ]
        assert page["entries"][1]["entry_note"] == "the best"
        assert page["entries"][0]["entry_note"] is None
        assert "take" in page["entries"][0]["item"]
        assert (await client.get("/api/public/lists/secret")).status_code == 404
        assert (await client.get("/api/public/lists/nope")).status_code == 404


async def test_public_covers_cap_at_five(sessionmaker_for_test):
    ids = await _items(
        sessionmaker_for_test, *[(f"G{i}", True, f"http://c/{i}") for i in range(7)]
    )
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, ids)
        row = (await client.get("/api/public/lists")).json()[0]
        assert row["count"] == 7
        assert len(row["covers"]) == 5


async def test_item_detail_carries_take_and_renumbered_lists(sessionmaker_for_test):
    one, hidden, two = await _items(
        sessionmaker_for_test,
        ("One", True, None),
        ("Hid", False, None),
        ("Two", True, None),
    )
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, [one, hidden, two], title="Ranked")
        await _list(client, [two], public=False, title="Secret")
        await client.patch(f"/api/items/{two}", json={"take": "  Perfect pacing "})
        detail = (await client.get(f"/api/public/items/{two}")).json()
        assert detail["take"] == "Perfect pacing"
        assert detail["lists"] == [
            {
                "slug": "ranked",
                "title": "Ranked",
                "position": 2,
                "count": 2,
                "entry_note": None,
            }
        ]
        first = (await client.get(f"/api/public/items/{one}")).json()
        assert first["take"] is None
        assert first["lists"][0]["position"] == 1
        listing = (await client.get("/api/public/items")).json()
        assert {row["id"]: row["take"] for row in listing}[two] == "Perfect pacing"


async def test_take_is_trimmed_cleared_and_capped(sessionmaker_for_test):
    (item,) = await _items(sessionmaker_for_test, ("One", True, None))
    async with client_for(sessionmaker_for_test) as client:
        ok = await client.patch(f"/api/items/{item}", json={"take": "x" * 200})
        assert ok.status_code == 200 and len(ok.json()["take"]) == 200
        too_long = await client.patch(f"/api/items/{item}", json={"take": "x" * 201})
        assert too_long.status_code == 422
        padded = await client.patch(
            f"/api/items/{item}", json={"take": " " + "x" * 200 + " "}
        )
        assert padded.status_code == 200
        blank = await client.patch(f"/api/items/{item}", json={"take": "   "})
        assert blank.json()["take"] is None


async def test_entries_go_with_their_list_or_item(sessionmaker_for_test):
    a, b = await _items(sessionmaker_for_test, ("A", True, None), ("B", True, None))
    async with client_for(sessionmaker_for_test) as client:
        made, _ = await _list(client, [a, b])
        await client.delete(f"/api/items/{a}")
        async with sessionmaker_for_test() as session:
            left = list(await session.scalars(select(ShelfListEntry.item_id)))
        assert [str(i) for i in left] == [b]
        await client.delete(f"/api/lists/{made['id']}")
        async with sessionmaker_for_test() as session:
            assert (await session.scalars(select(ShelfListEntry))).first() is None
            assert (await session.scalars(select(ShelfList))).first() is None


async def test_public_payloads_hold_no_smoke_private_key(sessionmaker_for_test):
    keys = re.search(r"PRIVATE_KEYS='([^']*)'", SMOKE.read_text())
    assert keys is not None
    pattern = keys.group(1)
    one, two = await _items(
        sessionmaker_for_test, ("One", True, "c"), ("Two", True, "d")
    )
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, [one, two], notes={one: "secret-ish"})
        for path in (
            "/api/public/lists",
            "/api/public/lists/best-rpgs",
            f"/api/public/items/{one}",
            "/api/public/items",
        ):
            body = (await client.get(path)).text
            assert re.search(pattern, body) is None, path
        assert '"note"' not in (await client.get("/api/public/lists/best-rpgs")).text


async def test_item_detail_lists_carry_the_entry_note(sessionmaker_for_test):
    one, two = await _items(
        sessionmaker_for_test, ("One", True, None), ("Two", True, None)
    )
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, [one, two], notes={two: "Best boss fight"})
        detail = (await client.get(f"/api/public/items/{two}")).json()
        assert detail["lists"][0]["entry_note"] == "Best boss fight"
        first = (await client.get(f"/api/public/items/{one}")).json()
        assert first["lists"][0]["entry_note"] is None


async def _typed(factory, title, type=ItemType.GAME, status="backlog", **fields):
    async with factory() as session:
        item = Item(type=type, title=title, status=status, slug=title.lower(), **fields)
        session.add(item)
        await session.flush()
        item_id = str(item.id)
        await session.commit()
    return item_id


async def test_entries_reject_non_games_and_unplayed_wants(sessionmaker_for_test):
    (game,) = await _items(sessionmaker_for_test, ("Game", True, None))
    want = await _typed(sessionmaker_for_test, "Wanted", owned_format="none")
    movie = await _typed(sessionmaker_for_test, "Film", type=ItemType.MOVIE)
    played_want = await _typed(
        sessionmaker_for_test,
        "Sold",
        owned_format="none",
        status="finished",
    )
    async with client_for(sessionmaker_for_test) as client:
        made, _ = await _list(client, [game])
        url = f"/api/lists/{made['id']}/entries"
        for bad in (want, movie):
            response = await client.put(
                url, json={"entries": [{"item_id": game}, {"item_id": bad}]}
            )
            assert response.status_code == 422, bad
            kept = (await client.get(f"/api/lists/{made['id']}")).json()
            assert [e["item_id"] for e in kept["entries"]] == [game]
        ok = await client.put(
            url, json={"entries": [{"item_id": played_want}, {"item_id": game}]}
        )
        assert ok.status_code == 200


async def test_create_with_a_taken_explicit_slug_is_409(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        first = await client.post("/api/lists", json={"title": "A", "slug": "mine"})
        assert first.status_code == 201
        again = await client.post("/api/lists", json={"title": "B", "slug": "mine"})
        assert again.status_code == 409
        derived = await client.post("/api/lists", json={"title": "Mine"})
        assert derived.status_code == 201
        assert derived.json()["slug"] == "mine-2"


async def test_patch_to_a_taken_slug_is_409(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        await client.post("/api/lists", json={"title": "A", "slug": "a"})
        other = (
            await client.post("/api/lists", json={"title": "B", "slug": "b"})
        ).json()
        clash = await client.patch(f"/api/lists/{other['id']}", json={"slug": "a"})
        assert clash.status_code == 409
        kept = (await client.get(f"/api/lists/{other['id']}")).json()
        assert kept["slug"] == "b"


async def test_description_and_entries_are_capped(sessionmaker_for_test):
    (game,) = await _items(sessionmaker_for_test, ("Game", True, None))
    async with client_for(sessionmaker_for_test) as client:
        long = "x" * 1001
        assert (
            await client.post("/api/lists", json={"title": "A", "description": long})
        ).status_code == 422
        made = (await client.post("/api/lists", json={"title": "A"})).json()
        assert (
            await client.patch(f"/api/lists/{made['id']}", json={"description": long})
        ).status_code == 422
        ok = await client.patch(
            f"/api/lists/{made['id']}", json={"description": "x" * 1000}
        )
        assert ok.status_code == 200
        many = [{"item_id": game}] * 501
        assert (
            await client.put(f"/api/lists/{made['id']}/entries", json={"entries": many})
        ).status_code == 422


async def test_empty_public_list_skips_the_run_and_played_queries(
    sessionmaker_for_test, monkeypatch
):
    from public import routes as public_routes

    calls = []

    async def _boom(*args, **kwargs):
        calls.append(args)
        raise AssertionError("no query for a list with no public entries")

    monkeypatch.setattr(public_routes, "_run_dates", _boom)
    monkeypatch.setattr(public_routes, "_last_played", _boom)
    (hidden,) = await _items(sessionmaker_for_test, ("Hidden", False, None))
    async with client_for(sessionmaker_for_test) as client:
        await _list(client, [hidden], title="Quiet")
        page = await client.get("/api/public/lists/quiet")
        assert page.status_code == 200, page.text
        assert page.json()["entries"] == []
    assert calls == []
