"""Garment image URLs point at the cutout (#852): where the server builds a
garment's `image`, `variant=cutout` goes before `v=` when the stored cutout is
ready, and only then. `GarmentOut.cutout_state` tells the garment page which
state the switch is in."""

from __future__ import annotations

import re
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from typing import cast

import pytest

from closet.looks_routes import read_looks
from closet.snapshot import load_snapshot
from closet.today.facts import worn_tiles_for
from closet.today.reading import _tile, load_pieces, pieces_from
from closet.trips_routes import _garments, _piece_fields
from models import (
    Garment,
    GarmentCategory,
    GarmentStatus,
    Look,
    LookGarment,
    OutfitPlan,
    OutfitPlanState,
)
from tests.test_closet_cutout import _set_cutout
from tests.test_closet_routes import client_for, photos

pytestmark = pytest.mark.asyncio

PLAIN = re.compile(r"^/api/closet/garments/[0-9a-f-]{36}/image\?v=\d+$")
CUTOUT = re.compile(r"^/api/closet/garments/[0-9a-f-]{36}/image\?variant=cutout&v=\d+$")


async def _four(factory, client):
    """One garment per cutout state, all with a photo; returns id by state."""
    made = (await client.post("/api/closet/garments/photos", files=photos(4))).json()[
        "garments"
    ]
    ids = {
        state: g["id"]
        for state, g in zip(("none", "ready", "rejected", "off"), made, strict=True)
    }
    for state in ("rejected", "off"):
        await _set_cutout(factory, ids[state], state)
    await _set_cutout(factory, ids["ready"], "ready")
    return ids


async def test_the_list_and_one_garment_point_at_the_cutout_only_when_ready(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _four(sessionmaker_for_test, client)
        listed = {
            g["id"]: g
            for g in (await client.get("/api/closet/garments")).json()["garments"]
        }
        for state, gid in ids.items():
            one = (await client.get(f"/api/closet/garments/{gid}")).json()
            for body in (listed[gid], one):
                assert body["cutout_state"] == state
                pattern = CUTOUT if state == "ready" else PLAIN
                assert pattern.match(body["image"]), (state, body["image"])


async def test_a_garment_without_a_photo_has_no_image_and_state_none(
    sessionmaker_for_test,
):
    from tests.test_closet_routes import _garment

    row = await _garment(sessionmaker_for_test, name="Bare")
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get(f"/api/closet/garments/{row.id}")).json()
    assert body["image"] is None
    assert body["cutout_state"] == "none"


async def _trio(factory, client):
    ids = await _four(factory, client)
    async with factory() as session:
        for gid in ids.values():
            row = await session.get(Garment, uuid.UUID(gid))
            row.category = GarmentCategory.TOP
            row.status = GarmentStatus.ACTIVE
        await session.commit()
    return ids


async def test_trip_pieces_use_the_cutout_url(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _trio(sessionmaker_for_test, client)
    async with sessionmaker_for_test() as session:
        found = await _garments(session, set(ids.values()))
    for state, gid in ids.items():
        image = _piece_fields(gid, found, "top")["image"]
        assert (CUTOUT if state == "ready" else PLAIN).match(image)


async def test_today_tiles_and_overlap_pieces_use_the_cutout_url(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _trio(sessionmaker_for_test, client)
    async with sessionmaker_for_test() as session:
        pieces, rows, loaded = await load_pieces(session, date(2026, 12, 17))
        snap = await load_snapshot(session, date(2026, 12, 17), date(2026, 12, 18))
        _, _, from_snap = pieces_from(snap, date(2026, 12, 17))
    assert set(loaded) == set(ids.values()) == set(from_snap)
    for photo_map in (loaded, from_snap):
        by_id = {p.id: p for p in pieces}
        for state, gid in ids.items():
            tile = _tile("top", by_id[gid], date(2026, 12, 17), False, photo_map, rows)
            assert (CUTOUT if state == "ready" else PLAIN).match(tile["image"])


async def test_worn_tiles_and_looks_use_the_cutout_url(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _trio(sessionmaker_for_test, client)
    worn = SimpleNamespace(
        state=OutfitPlanState.WORN, body={"worn_garments": list(ids.values())}
    )
    async with sessionmaker_for_test() as session:
        tiles = (await worn_tiles_for(session, [cast(OutfitPlan, worn)]))[0]
        assert tiles is not None
        look = Look(name="L")
        session.add(look)
        await session.flush()
        slots = [GarmentCategory.TOP, GarmentCategory.BOTTOM, GarmentCategory.SHOES]
        for slot, gid in zip(slots, ("none", "ready", "off"), strict=True):
            row = await session.get(Garment, uuid.UUID(ids[gid]))
            row.category = slot
            session.add(LookGarment(look_id=look.id, slot=slot, garment_id=row.id))
        await session.commit()
        looks = await read_looks(session)
    by_id = {t["id"]: t["image"] for t in tiles}
    for state, gid in ids.items():
        assert (CUTOUT if state == "ready" else PLAIN).match(by_id[gid])
    pieces = {p["id"]: p["image"] for p in looks[0]["garments"]}
    assert CUTOUT.match(pieces[uuid.UUID(ids["ready"])])
    assert PLAIN.match(pieces[uuid.UUID(ids["none"])])


async def test_the_public_site_never_builds_a_garment_image_url():
    """The cutout URL is admin-only (#852, never widen): no public route
    mentions a garment, and nothing outside `closet/` builds an image URL."""
    root = Path(__file__).resolve().parents[1]
    for path in (root / "public").rglob("*.py"):
        text = path.read_text()
        assert "closet" not in text and "garment" not in text.lower(), path
    offenders = [
        str(path.relative_to(root))
        for path in root.glob("*.py")
        if "garment_out" in path.read_text()
    ]
    assert offenders == []
