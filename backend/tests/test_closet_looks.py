"""Saved looks (#835, closet/looks_routes.py): CRUD, availability and the
statement count. The apply route lives in closet/today/plans.py and has its own
tests."""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import delete, event, func, select
from starlette.middleware.sessions import SessionMiddleware

from closet.looks_routes import router
from models import (
    ClosetProfile,
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
    Look,
    LookGarment,
    Wear,
)

pytestmark = pytest.mark.asyncio

URL = "/api/closet/looks"
SLOTS = ("outer", "mid", "top", "bottom", "shoes", "accessory")


@asynccontextmanager
async def client_for(factory, *, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    app.include_router(router)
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


async def piece(factory, slot, name=None, **fields) -> str:
    async with factory() as session:
        row = Garment(
            **{
                "seasons": [],
                "tag_attempts": 0,
                "name": name or f"Test {slot}",
                "category": GarmentCategory(slot),
                "status": GarmentStatus.ACTIVE,
                **fields,
            }
        )
        session.add(row)
        await session.commit()
        return str(row.id)


async def core(factory, tag="a") -> dict[str, str]:
    return {
        slot: await piece(factory, slot, f"Test {slot} {tag}")
        for slot in ("top", "bottom", "shoes")
    }


def body(ids: dict[str, str], **fields) -> dict:
    return {
        "name": "Test look",
        "garments": [{"slot": slot, "id": gid} for slot, gid in ids.items()],
        **fields,
    }


async def make(client, ids, **fields) -> dict:
    response = await client.post(URL, json=body(ids, **fields))
    assert response.status_code == 201, response.text
    return response.json()


def record(factory):
    seen: list[str] = []
    engine = factory.kw["bind"].sync_engine

    def listen(conn, cursor, statement, *_):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", listen)
    return seen, lambda: event.remove(engine, "before_cursor_execute", listen)


# --- auth ----------------------------------------------------------------------


async def test_every_route_is_401_signed_out(sessionmaker_for_test):
    some = "00000000-0000-0000-0000-000000000001"
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        answers = [
            await client.get(URL),
            await client.get(f"{URL}/{some}"),
            await client.post(URL, json={}),
            await client.patch(f"{URL}/{some}", json={}),
            await client.delete(f"{URL}/{some}"),
            # Not a UUID: still 401, the gate runs before validation.
            await client.get(f"{URL}/1"),
        ]
    assert [a.status_code for a in answers] == [401] * len(answers)


# --- create and read -------------------------------------------------------------


async def test_create_returns_201_and_the_look_in_slot_order(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    ids["outer"] = await piece(sessionmaker_for_test, "outer", "Test shell")
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            URL,
            json=body(ids, name="  Test errands  ", occasion="weekend", bike=True)
            | {"note": " rain gear "},
        )
    assert response.status_code == 201
    look = response.json()
    assert set(look) == {
        "id", "name", "occasion", "bike", "note", "created_at", "last_applied_on",
        "garments", "available",
    }  # fmt: skip
    assert look["name"] == "Test errands"
    assert look["occasion"] == "weekend"
    assert look["bike"] is True
    assert look["note"] == "rain gear"
    assert look["last_applied_on"] is None
    assert look["available"] is True
    assert [g["slot"] for g in look["garments"]] == ["outer", "top", "bottom", "shoes"]
    assert set(look["garments"][0]) == {
        "slot", "id", "name", "status", "image", "cutout_luma", "primary_hex",
            "available", "in_wash",
    }  # fmt: skip
    assert look["garments"][0]["id"] == ids["outer"]
    assert look["garments"][0]["status"] == "active"
    assert look["garments"][0]["available"] is True
    assert look["garments"][0]["in_wash"] is False


async def test_defaults_are_no_occasion_no_bike_no_note(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        look = await make(client, ids)
    assert (look["occasion"], look["bike"], look["note"]) == (None, False, None)


async def test_a_blank_note_is_stored_as_null_and_500_is_the_limit(
    sessionmaker_for_test,
):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        assert (await make(client, ids, note="   "))["note"] is None
        assert (await make(client, ids, note="x" * 500))["note"] == "x" * 500
        over = await client.post(URL, json=body(ids, note="x" * 501))
    assert over.status_code == 422


async def test_get_returns_one_look_and_404_for_an_unknown_one(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        got = await client.get(f"{URL}/{made['id']}")
        missing = await client.get(f"{URL}/{uuid.uuid4()}")
    assert got.status_code == 200
    assert got.json() == made
    assert missing.status_code == 404


async def test_a_garment_with_a_photo_has_an_image_url(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            GarmentImage(garment_id=uuid.UUID(ids["top"]), webp=b"x", width=1, height=1)
        )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        look = await make(client, ids)
    by_slot = {g["slot"]: g for g in look["garments"]}
    assert by_slot["top"]["image"].startswith(
        f"/api/closet/garments/{ids['top']}/image"
    )
    assert by_slot["bottom"]["image"] is None


async def test_list_orders_by_last_applied_then_newest_and_pins_its_statements(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    async with client_for(factory) as client:
        made = [
            await make(client, await core(factory, str(i)), name=f"Test look {i}")
            for i in range(5)
        ]
        # Newest first among the never-applied; applied ones lead, latest first.
        async with factory() as session:
            for index, days in ((1, 3), (3, 1)):
                row = await session.get(Look, uuid.UUID(made[index]["id"]))
                row.last_applied_on = date(2026, 12, 1) + timedelta(days=days)
            await session.commit()
        seen, stop = record(factory)
        try:
            listed = await client.get(URL)
        finally:
            stop()
    assert listed.status_code == 200
    assert [look["name"] for look in listed.json()] == [
        "Test look 1", "Test look 3", "Test look 4", "Test look 2", "Test look 0",
    ]  # fmt: skip
    many = len(seen)

    # One look, same route: the count of statements does not depend on the number.
    async with factory() as session:
        await session.execute(
            delete(Look).where(Look.id.in_([uuid.UUID(m["id"]) for m in made[1:]]))
        )
        await session.commit()
    async with client_for(factory) as client:
        seen, stop = record(factory)
        try:
            assert len((await client.get(URL)).json()) == 1
        finally:
            stop()
    assert many == len(seen)
    assert many <= 4, seen


# --- validation ------------------------------------------------------------------


@pytest.mark.parametrize(
    "fields",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 81},
        {"occasion": "gala"},
        {"occasion": ""},
    ],
)
async def test_a_bad_field_is_422(sessionmaker_for_test, fields):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids, **fields))
        assert response.status_code == 422
        assert (await client.get(URL)).json() == []


async def test_the_name_limit_is_80_after_stripping(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        look = await make(client, ids, name=" " + "x" * 80 + " ")
    assert look["name"] == "x" * 80


async def test_a_duplicate_slot_is_422(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    other = await piece(sessionmaker_for_test, "top", "Test other top")
    payload = body(ids)
    payload["garments"].append({"slot": "top", "id": other})
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=payload)
    assert response.status_code == 422
    assert "top" in response.json()["detail"]


@pytest.mark.parametrize("missing", ["top", "bottom", "shoes"])
async def test_a_missing_core_slot_is_422_naming_it(sessionmaker_for_test, missing):
    ids = await core(sessionmaker_for_test)
    del ids[missing]
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids))
    assert response.status_code == 422
    assert missing in response.json()["detail"]


async def test_a_category_mismatch_is_422(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    ids["top"] = await piece(sessionmaker_for_test, "bottom", "Test trousers")
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids))
    assert response.status_code == 422
    assert "top" in response.json()["detail"]


async def test_an_uncategorised_garment_cannot_fill_a_slot(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        row = Garment(seasons=[], tag_attempts=0, name="Test blank")
        session.add(row)
        await session.commit()
        ids["top"] = str(row.id)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids))
    assert response.status_code == 422


async def test_an_unknown_garment_is_422(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    ids["shoes"] = str(uuid.uuid4())
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids))
    assert response.status_code == 422
    assert "shoes" in response.json()["detail"]


async def test_a_bad_slot_name_is_422(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    payload = body(ids)
    payload["garments"].append({"slot": "hat", "id": ids["top"]})
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.post(URL, json=payload)).status_code == 422


async def test_any_status_can_be_saved(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    ids["top"] = await piece(
        sessionmaker_for_test, "top", "Test packed top", status=GarmentStatus.PACKED
    )
    async with client_for(sessionmaker_for_test) as client:
        look = await make(client, ids)
    assert look["available"] is False


# --- patch -----------------------------------------------------------------------


async def test_patch_renames_and_leaves_the_rest(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids, occasion="office", bike=True, note="keep")
        response = await client.patch(f"{URL}/{made['id']}", json={"name": " New "})
    assert response.status_code == 200
    look = response.json()
    assert look["name"] == "New"
    assert {**look, "name": made["name"]} == made


async def test_patch_replaces_the_whole_garment_set(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    ids["outer"] = await piece(sessionmaker_for_test, "outer", "Test shell")
    swapped = await core(sessionmaker_for_test, "b")
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        response = await client.patch(
            f"{URL}/{made['id']}",
            json={"garments": [{"slot": s, "id": g} for s, g in swapped.items()]},
        )
        got = await client.get(f"{URL}/{made['id']}")
    assert response.status_code == 200
    # The outer is gone: the set was replaced, not merged.
    assert [(g["slot"], g["id"]) for g in response.json()["garments"]] == [
        ("top", swapped["top"]),
        ("bottom", swapped["bottom"]),
        ("shoes", swapped["shoes"]),
    ]
    assert got.json() == response.json()


async def test_patch_garments_are_validated_like_create(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        short = await client.patch(
            f"{URL}/{made['id']}",
            json={"garments": [{"slot": "top", "id": ids["top"]}]},
        )
        after = await client.get(f"{URL}/{made['id']}")
    assert short.status_code == 422
    # Nothing was half-applied.
    assert after.json() == made


async def test_patch_null_handling(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids, occasion="office", note="keep")
        url = f"{URL}/{made['id']}"
        # An explicit null clears occasion and note ...
        cleared = await client.patch(url, json={"occasion": None, "note": None})
        # ... but is a 422 for the fields that cannot be empty.
        bad = [
            await client.patch(url, json={"name": None}),
            await client.patch(url, json={"bike": None}),
            await client.patch(url, json={"garments": None}),
        ]
        absent = await client.patch(url, json={})
    assert cleared.status_code == 200
    assert cleared.json()["occasion"] is None
    assert cleared.json()["note"] is None
    assert [a.status_code for a in bad] == [422, 422, 422]
    assert absent.status_code == 200
    assert absent.json() == cleared.json()


async def test_patch_validates_the_fields_it_is_given(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        url = f"{URL}/{made['id']}"
        answers = [
            await client.patch(url, json={"name": "  "}),
            await client.patch(url, json={"name": "x" * 81}),
            await client.patch(url, json={"occasion": "gala"}),
            await client.patch(url, json={"note": "x" * 501}),
        ]
        blank = await client.patch(url, json={"note": "  "})
    assert [a.status_code for a in answers] == [422] * 4
    assert blank.json()["note"] is None


async def test_patch_and_delete_404_for_an_unknown_look(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gone = f"{URL}/{uuid.uuid4()}"
        assert (await client.patch(gone, json={"name": "x"})).status_code == 404
        assert (await client.delete(gone)).status_code == 404


async def test_patch_and_delete_read_the_look_for_update(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        seen, stop = record(sessionmaker_for_test)
        try:
            await client.patch(f"{URL}/{made['id']}", json={"name": "Again"})
            await client.delete(f"{URL}/{made['id']}")
        finally:
            stop()
    reads = [s for s in seen if "FROM looks" in s and s.lstrip().startswith("SELECT")]
    locked = [s for s in reads if "FOR UPDATE" in s]
    assert len(locked) == 2


def _fail_first_commit(monkeypatch):
    """The foreign key refusing a slot: the first commit raises IntegrityError, as
    a garment hard-deleted between the check and the commit would."""
    from sqlalchemy.exc import IntegrityError
    from sqlalchemy.ext.asyncio import AsyncSession

    real = AsyncSession.commit
    calls = []

    async def commit(self):
        calls.append(1)
        if len(calls) == 1:
            raise IntegrityError("insert", {}, Exception("fk"))
        return await real(self)

    monkeypatch.setattr(AsyncSession, "commit", commit)


async def test_a_garment_deleted_mid_request_is_422_not_500(
    sessionmaker_for_test, monkeypatch
):
    ids = await core(sessionmaker_for_test)
    _fail_first_commit(monkeypatch)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids))
        assert response.status_code == 422
        assert response.json()["detail"] == "A piece of that look is gone"
        assert (await client.get(URL)).json() == []


async def test_a_garment_deleted_mid_patch_is_422_and_the_look_is_unchanged(
    sessionmaker_for_test, monkeypatch
):
    ids = await core(sessionmaker_for_test)
    other = await core(sessionmaker_for_test, "b")
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        _fail_first_commit(monkeypatch)
        response = await client.patch(
            f"{URL}/{made['id']}",
            json={"name": "New", "garments": body(other)["garments"]},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == "A piece of that look is gone"
        kept = (await client.get(f"{URL}/{made['id']}")).json()
    assert kept["name"] == made["name"]
    assert [g["id"] for g in kept["garments"]] == [g["id"] for g in made["garments"]]


@pytest.mark.parametrize("verb", ["post", "patch"])
async def test_writes_read_the_chosen_garments_for_share_in_id_order(
    sessionmaker_for_test, verb
):
    factory = sessionmaker_for_test
    ids = await core(factory)
    async with client_for(factory) as client:
        made = await make(client, ids)
        seen, stop = record(factory)
        try:
            if verb == "post":
                response = await client.post(URL, json=body(ids))
            else:
                response = await client.patch(
                    f"{URL}/{made['id']}", json={"garments": body(ids)["garments"]}
                )
        finally:
            stop()
    assert response.status_code in (200, 201)
    locked = [s for s in seen if "FROM garments" in s and "FOR SHARE" in s]
    assert len(locked) == 1 and "ORDER BY garments.id" in locked[0]
    # nothing is deleted or inserted before the garments are locked
    first_write = next(
        i for i, s in enumerate(seen) if s.lstrip().startswith(("INSERT", "DELETE"))
    )
    assert seen.index(locked[0]) < first_write


# --- loose write bodies: every refusal is a plain message -----------------------


@pytest.mark.parametrize(
    "payload, detail",
    [
        ({"name": None}, "A look needs a name"),
        ({"garments": None}, "A look needs a top"),
        ({"garments": [{"slot": "hat", "id": str(uuid.uuid4())}]}, "hat"),
        ({"garments": [{"slot": "top", "id": "not-a-uuid"}]}, "id"),
        ({"garments": [{"slot": None, "id": str(uuid.uuid4())}]}, "slot"),
    ],
)
async def test_post_refusals_are_plain_messages(sessionmaker_for_test, payload, detail):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json=body(ids) | payload)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)
    assert detail in response.json()["detail"]


async def test_post_without_the_name_or_garments_keys_is_a_plain_message(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(URL, json={})
    assert response.status_code == 422
    assert response.json()["detail"] == "A look needs a name"


# --- delete and cascade ----------------------------------------------------------


async def test_delete_is_204_then_404_and_takes_its_slots(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        gone = await client.delete(f"{URL}/{made['id']}")
        again = await client.get(f"{URL}/{made['id']}")
        listed = await client.get(URL)
    assert gone.status_code == 204
    assert gone.content == b""
    assert again.status_code == 404
    assert listed.json() == []
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(func.count()).select_from(LookGarment)) == 0
        # The pieces themselves are untouched.
        assert await session.scalar(select(func.count()).select_from(Garment)) == 3


async def test_hard_deleting_a_garment_drops_its_slot_from_the_look(
    sessionmaker_for_test,
):
    ids = await core(sessionmaker_for_test)
    ids["accessory"] = await piece(sessionmaker_for_test, "accessory", "Test scarf")
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        async with sessionmaker_for_test() as session:
            await session.execute(
                delete(Garment).where(Garment.id == uuid.UUID(ids["accessory"]))
            )
            await session.commit()
        after_optional = (await client.get(f"{URL}/{made['id']}")).json()
        async with sessionmaker_for_test() as session:
            await session.execute(
                delete(Garment).where(Garment.id == uuid.UUID(ids["shoes"]))
            )
            await session.commit()
        after_core = (await client.get(f"{URL}/{made['id']}")).json()
    assert [g["slot"] for g in after_optional["garments"]] == ["top", "bottom", "shoes"]
    assert after_optional["available"] is True
    assert [g["slot"] for g in after_core["garments"]] == ["top", "bottom"]
    assert after_core["available"] is False


# --- availability ------------------------------------------------------------------


@pytest.mark.parametrize("status", ["packed", "listed", "gone", "untagged"])
async def test_a_piece_that_is_not_active_makes_the_look_unavailable(
    sessionmaker_for_test, status
):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["bottom"]))
            row.status = GarmentStatus(status)
            await session.commit()
        look = (await client.get(f"{URL}/{made['id']}")).json()
    by_slot = {g["slot"]: g for g in look["garments"]}
    assert by_slot["bottom"]["status"] == status
    assert by_slot["bottom"]["available"] is False
    assert by_slot["top"]["available"] is True
    assert look["available"] is False


async def test_a_piece_recategorised_after_saving_is_unavailable(
    sessionmaker_for_test,
):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["top"]))
            row.category = GarmentCategory.MID
            await session.commit()
        look = (await client.get(f"{URL}/{made['id']}")).json()
    by_slot = {g["slot"]: g for g in look["garments"]}
    assert by_slot["top"]["status"] == "active"
    assert by_slot["top"]["available"] is False
    assert look["available"] is False


async def test_the_wash_is_shown_but_does_not_block(sessionmaker_for_test):
    ids = await core(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        made = await make(client, ids)
        async with sessionmaker_for_test() as session:
            hand = await session.get(Garment, uuid.UUID(ids["top"]))
            hand.in_hamper_since = datetime(2026, 12, 1, tzinfo=UTC)
            session.add(ClosetProfile(id=1, sizes={}, wears_before_wash={"shoes": 1}))
            session.add(
                Wear(garment_id=uuid.UUID(ids["shoes"]), worn_on=date(2026, 12, 2))
            )
            await session.commit()
        look = (await client.get(f"{URL}/{made['id']}")).json()
    by_slot = {g["slot"]: g for g in look["garments"]}
    assert by_slot["top"]["in_wash"] is True  # put there by hand
    assert by_slot["shoes"]["in_wash"] is True  # derived from its wears
    assert by_slot["bottom"]["in_wash"] is False
    assert look["available"] is True
