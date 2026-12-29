"""Server-computed `cutout_luma` (#1253): the measure, the result route, the
nightly backfill, the photo-replace reset and the payloads that carry it."""

from __future__ import annotations

import dataclasses
import io
import logging
import re
import uuid
from datetime import date

import pytest
from PIL import Image
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import undefer

from closet.snapshot import load_snapshot
from closet.today.facts import restamp_images
from closet.today.reading import _tile, load_pieces
from closet.trips_routes import _garments, _piece_fields
from closet.wardrobe import cutout_jobs
from closet.wardrobe.cutout_jobs import (
    LUMA_BACKFILL_CAP,
    UNMEASURABLE_LUMA,
    luma_of_image,
    luma_of_webp,
)
from models import (
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
)
from tests.test_closet_cutout import _set_cutout, _with_photo
from tests.test_closet_cutout_jobs import JOBS, _md5, _post, _size, _upload
from tests.test_closet_routes import client_for, jpeg, photos

pytestmark = pytest.mark.asyncio

COUNT_MEASURED = "SELECT count(*) FROM garment_images WHERE cutout_luma IS NOT NULL"


def _png(size, rgba) -> Image.Image:
    return Image.new("RGBA", size, rgba)


def _with_clear_corner(image: Image.Image) -> Image.Image:
    """A lossless WebP of an all-opaque image drops its alpha band; one clear
    pixel keeps it (and is ignored by the luma)."""
    image.putpixel((0, 0), (0, 0, 0, 0))
    return image


def _webp(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, format="WEBP", lossless=True)
    return out.getvalue()


async def test_black_is_zero_and_white_is_one():
    assert luma_of_image(_png((8, 8), (0, 0, 0, 255))) == pytest.approx(0, abs=0.01)
    assert luma_of_image(_png((8, 8), (255, 255, 255, 255))) == pytest.approx(
        1, abs=0.01
    )


async def test_mid_grey_and_the_channel_weights():
    assert luma_of_image(_png((8, 8), (128, 128, 128, 255))) == pytest.approx(
        0.5, abs=0.01
    )
    # Pure green weighs 0.587, red 0.299, blue 0.114.
    assert luma_of_image(_png((4, 4), (0, 255, 0, 255))) == pytest.approx(
        0.587, abs=0.01
    )
    assert luma_of_image(_png((4, 4), (255, 0, 0, 255))) == pytest.approx(
        0.299, abs=0.01
    )
    assert luma_of_image(_png((4, 4), (0, 0, 255, 255))) == pytest.approx(
        0.114, abs=0.01
    )


async def test_transparent_and_half_transparent_pixels_are_ignored():
    image = _png((10, 10), (255, 255, 255, 255))
    for x in range(10):
        for y in range(5):
            image.putpixel((x, y), (0, 0, 0, 0))  # clear: ignored
    for x in range(10):
        image.putpixel((x, 9), (0, 0, 0, 127))  # not above 50%: ignored
    assert luma_of_image(image) == pytest.approx(1, abs=0.01)
    image.putpixel((0, 0), (0, 0, 0, 128))  # above 50%: counted
    darker = luma_of_image(image)
    assert darker is not None and darker < 1


async def test_no_opaque_pixel_is_none():
    assert luma_of_image(_png((6, 6), (200, 10, 10, 0))) is None
    assert luma_of_image(_png((6, 6), (200, 10, 10, 127))) is None
    assert luma_of_webp(b"not an image") is None


async def _luma(factory, gid):
    async with factory() as session:
        image = await session.get(GarmentImage, gid)
        assert image is not None
        return image.cutout_luma


async def _store(factory, gid, image: Image.Image, state="ready", luma=None):
    async with factory() as session:
        row = await session.get(GarmentImage, gid)
        assert row is not None
        row.cutout = _webp(image)
        row.cutout_state = state
        row.cutout_luma = luma
        await session.commit()


async def test_the_result_route_stores_the_luma(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        size = await _size(sessionmaker_for_test, gid)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            body=_webp(_with_clear_corner(_png(size, (255, 255, 255, 255)))),
        )
    assert response.status_code == 200, response.text
    assert await _luma(sessionmaker_for_test, gid) == pytest.approx(1, abs=0.01)


async def test_a_rejected_result_leaves_the_luma_null(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _post(client, gid, await _md5(sessionmaker_for_test, gid), "rejected")
    assert await _luma(sessionmaker_for_test, gid) is None


async def test_the_summary_backfills_null_lumas_only_in_that_column(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _upload(client, 4)
        white = _png((8, 8), (255, 255, 255, 255))
        await _store(sessionmaker_for_test, ids[0], white, "ready")
        await _store(sessionmaker_for_test, ids[1], white, "off")
        await _store(sessionmaker_for_test, ids[2], white, "rejected")
        # ids[3] has no cutout; one already measured stays as it is.
        await _store(sessionmaker_for_test, ids[2], white, "rejected", luma=0.25)
        async with sessionmaker_for_test() as session:
            before = (
                await session.execute(
                    text(
                        "SELECT g.id, g.updated_at, i.cutout_state, i.created_at, "
                        "i.cutout IS NULL AS no_bytes FROM garments g "
                        "JOIN garment_images i ON i.garment_id = g.id ORDER BY g.id"
                    )
                )
            ).all()
        response = await client.post(f"{JOBS}/summary", json={})
        assert response.status_code == 200
        async with sessionmaker_for_test() as session:
            after = (
                await session.execute(
                    text(
                        "SELECT g.id, g.updated_at, i.cutout_state, i.created_at, "
                        "i.cutout IS NULL AS no_bytes FROM garments g "
                        "JOIN garment_images i ON i.garment_id = g.id ORDER BY g.id"
                    )
                )
            ).all()
    assert before == after
    assert await _luma(sessionmaker_for_test, ids[0]) == pytest.approx(1, abs=0.01)
    assert await _luma(sessionmaker_for_test, ids[1]) == pytest.approx(1, abs=0.01)
    assert await _luma(sessionmaker_for_test, ids[2]) == pytest.approx(0.25)
    assert await _luma(sessionmaker_for_test, ids[3]) is None


async def test_the_backfill_stops_at_the_cap(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _upload(client, 2)
    async with sessionmaker_for_test() as session:
        image = await session.get(GarmentImage, ids[0])
        assert image is not None
        body = _webp(_png((4, 4), (0, 0, 0, 255)))
        for _ in range(LUMA_BACKFILL_CAP + 5):
            gid = uuid.uuid4()
            session.add(Garment(id=gid))
            await session.flush()
            session.add(
                GarmentImage(
                    garment_id=gid,
                    webp=image.webp,
                    width=image.width,
                    height=image.height,
                    cutout=body,
                    cutout_state="off",
                )
            )
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
        async with sessionmaker_for_test() as session:
            measured = await session.scalar(text(COUNT_MEASURED))
        assert measured == LUMA_BACKFILL_CAP
        assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
        async with sessionmaker_for_test() as session:
            measured = await session.scalar(text(COUNT_MEASURED))
    assert measured == LUMA_BACKFILL_CAP + 5


async def test_replacing_the_photo_clears_the_luma(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, "ready")
        await _store(sessionmaker_for_test, gid, _png((8, 8), (9, 9, 9, 255)), luma=0.4)
        assert await _luma(sessionmaker_for_test, gid) == pytest.approx(0.4)
        replaced = await client.post(
            f"/api/closet/garments/{gid}/photo",
            files=[("photo", ("new.jpg", jpeg(), "image/jpeg"))],
        )
        assert replaced.status_code == 200, replaced.text
        async with sessionmaker_for_test() as session:
            image = await session.get(
                GarmentImage, uuid.UUID(gid), options=[undefer(GarmentImage.cutout)]
            )
            assert image is not None
            assert (image.cutout, image.cutout_state, image.cutout_luma) == (
                None,
                "none",
                None,
            )


async def _states(factory, client):
    """Garments by cutout state, each with a photo and a stored luma of 0.4."""
    made = (await client.post("/api/closet/garments/photos", files=photos(4))).json()[
        "garments"
    ]
    ids = {
        state: g["id"]
        for state, g in zip(("none", "ready", "rejected", "off"), made, strict=True)
    }
    async with factory() as session:
        for state, gid in ids.items():
            row = await session.get(Garment, uuid.UUID(gid))
            assert row is not None
            row.category = GarmentCategory.TOP
            row.status = GarmentStatus.ACTIVE
            if state != "none":
                image = await session.get(GarmentImage, uuid.UUID(gid))
                assert image is not None
                image.cutout = b"x"
                image.cutout_state = state
            if state != "none":
                await session.flush()
        await session.execute(text("UPDATE garment_images SET cutout_luma = 0.4"))
        await session.commit()
    return ids


async def test_garment_payloads_carry_luma_only_when_ready(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _states(sessionmaker_for_test, client)
        listed = {
            g["id"]: g
            for g in (await client.get("/api/closet/garments")).json()["garments"]
        }
        for state, gid in ids.items():
            one = (await client.get(f"/api/closet/garments/{gid}")).json()
            for body in (listed[gid], one):
                expected = pytest.approx(0.4) if state == "ready" else None
                assert body["cutout_luma"] == expected, state


async def test_a_ready_cutout_not_measured_yet_is_null(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, "ready")
        body = (await client.get(f"/api/closet/garments/{gid}")).json()
    assert body["cutout_luma"] is None


async def test_today_trip_and_restamp_payloads_carry_luma(sessionmaker_for_test):
    day = date(2026, 12, 17)
    async with client_for(sessionmaker_for_test) as client:
        ids = await _states(sessionmaker_for_test, client)
    async with sessionmaker_for_test() as session:
        pieces, rows, loaded = await load_pieces(session, day)
        by_id = {p.id: p for p in pieces}
        found = await _garments(session, set(ids.values()))
        plan = {
            "occasion": "work",
            "bike": False,
            "lead": {
                "garments": [
                    {"slot": "top", "id": gid, "transient": False, "image": "/x"}
                    for gid in ids.values()
                ]
            },
        }
        [fresh] = await restamp_images(session, [plan])
    assert fresh is not None
    stamped = {g["id"]: g["cutout_luma"] for g in fresh["lead"]["garments"]}
    for state, gid in ids.items():
        want = pytest.approx(0.4) if state == "ready" else None
        assert _tile("top", by_id[gid], day, False, loaded, rows)["cutout_luma"] == want
        assert _piece_fields(gid, found, "top")["cutout_luma"] == want
        assert stamped[gid] == want
    # The stored plan body is not changed.
    assert "cutout_luma" not in plan["lead"]["garments"][0]


async def test_a_snapshot_built_tile_has_no_luma(sessionmaker_for_test):
    """The week snapshot (closet/snapshot.py) is unchanged and carries no luma;
    its tiles read null and the stored plan is stamped on read."""
    day = date(2026, 12, 17)
    async with client_for(sessionmaker_for_test) as client:
        await _states(sessionmaker_for_test, client)
    async with sessionmaker_for_test() as session:
        snap = await load_snapshot(session, day, date(2026, 12, 18))
        assert not any("luma" in f.name for f in dataclasses.fields(snap))
        count = await session.scalar(select(func.count()).select_from(GarmentImage))
    assert count == 4


async def test_the_backfill_skips_rejected_rows(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _store(
            sessionmaker_for_test, gid, _png((8, 8), (255, 255, 255, 255)), "rejected"
        )
        assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
    assert await _luma(sessionmaker_for_test, gid) is None


async def test_a_backfill_that_raises_keeps_the_summary(
    sessionmaker_for_test, monkeypatch
):
    def boom(_body):
        raise RuntimeError("decompression bomb")

    monkeypatch.setattr("closet.wardrobe.cutout_jobs.luma_of_webp", boom)
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _store(
            sessionmaker_for_test, gid, _png((8, 8), (255, 255, 255, 255)), "ready"
        )
        response = await client.post(f"{JOBS}/summary", json={"ready": 1})
        assert response.status_code == 200
        async with sessionmaker_for_test() as session:
            stored = await session.scalar(
                text(
                    "SELECT value::text FROM closet_settings "
                    "WHERE key = 'cutout.last_run'"
                )
            )
    assert stored is not None and '"ready"' in stored
    assert await _luma(sessionmaker_for_test, gid) is None


async def test_a_decompression_bomb_is_none(monkeypatch):
    body = _webp(_png((8, 8), (255, 255, 255, 255)))
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 1)
    assert luma_of_webp(body) is None


async def _store_bytes(factory, gid, body: bytes, state):
    async with factory() as session:
        row = await session.get(GarmentImage, gid)
        assert row is not None
        row.cutout = body
        row.cutout_state = state
        row.cutout_luma = None
        await session.commit()


async def test_an_unmeasurable_cutout_is_stored_once_and_not_measured_again(
    sessionmaker_for_test, monkeypatch
):
    calls = []

    def counting(body):
        calls.append(body)
        return luma_of_webp(body)

    monkeypatch.setattr(cutout_jobs, "luma_of_webp", counting)
    clear = _webp(_png((8, 8), (200, 10, 10, 0)))
    async with client_for(sessionmaker_for_test) as client:
        ids = await _upload(client, 3)
        await _store_bytes(sessionmaker_for_test, ids[0], clear, "ready")
        await _store_bytes(sessionmaker_for_test, ids[1], clear, "off")
        await _store_bytes(sessionmaker_for_test, ids[2], b"not an image", "off")
        assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
        assert len(calls) == 3
        assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
    assert len(calls) == 3
    for gid in ids:
        assert await _luma(sessionmaker_for_test, gid) == UNMEASURABLE_LUMA


async def test_payloads_read_null_for_an_unmeasurable_ready_cutout(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _store(
            sessionmaker_for_test,
            gid,
            _png((8, 8), (0, 0, 0, 0)),
            "ready",
            luma=UNMEASURABLE_LUMA,
        )
        listed = (await client.get("/api/closet/garments")).json()["garments"]
        one = (await client.get(f"/api/closet/garments/{gid}")).json()
    assert [g["cutout_luma"] for g in listed] == [None]
    assert one["cutout_state"] == "ready"
    assert one["cutout_luma"] is None


async def test_the_backfill_fetches_one_cutout_per_statement(sessionmaker_for_test):
    white = _png((8, 8), (255, 255, 255, 255))
    statements = []

    def record(_conn, _cursor, statement, *_):
        statements.append(statement)

    async with client_for(sessionmaker_for_test) as client:
        ids = await _upload(client, 3)
        for gid in ids:
            await _store(sessionmaker_for_test, gid, white, "ready")
        engine = sessionmaker_for_test.kw["bind"].sync_engine
        event.listen(engine, "before_cursor_execute", record)
        try:
            assert (await client.post(f"{JOBS}/summary", json={})).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", record)
    blob_reads = [
        s
        for s in statements
        if s.startswith("SELECT")
        and re.search(r"garment_images\.cutout(?!\w)", s.split("FROM")[0])
    ]
    assert len(blob_reads) == len(ids)
    assert all("garment_images.garment_id = " in s for s in blob_reads)


async def test_one_row_raising_does_not_stop_the_next(
    sessionmaker_for_test, monkeypatch, caplog
):
    calls = []

    def second_raises(body):
        calls.append(body)
        if len(calls) == 2:
            raise RuntimeError("secret detail")
        return luma_of_webp(body)

    monkeypatch.setattr(cutout_jobs, "luma_of_webp", second_raises)
    white = _png((8, 8), (255, 255, 255, 255))
    async with client_for(sessionmaker_for_test) as client:
        ids = sorted(await _upload(client, 3), key=uuid.UUID)
        for gid in ids:
            await _store(sessionmaker_for_test, gid, white, "ready")
        with caplog.at_level(logging.WARNING, logger=cutout_jobs.__name__):
            response = await client.post(f"{JOBS}/summary", json={})
    assert response.status_code == 200
    assert await _luma(sessionmaker_for_test, ids[0]) == pytest.approx(1, abs=0.01)
    assert await _luma(sessionmaker_for_test, ids[1]) is None
    assert await _luma(sessionmaker_for_test, ids[2]) == pytest.approx(1, abs=0.01)
    assert ids[1] in caplog.text and "RuntimeError" in caplog.text
    assert "secret detail" not in caplog.text


async def test_the_whole_backfill_raising_keeps_the_summary(
    sessionmaker_for_test, monkeypatch
):
    async def boom(_session):
        raise RuntimeError("no database")

    monkeypatch.setattr(cutout_jobs, "_backfill_luma", boom)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(f"{JOBS}/summary", json={"ready": 1})
    assert response.status_code == 200, response.text
    async with sessionmaker_for_test() as session:
        row = await session.get(ClosetSetting, "cutout.last_run")
    assert row is not None and row.value["ready"] == 1


@pytest.mark.parametrize("error", [ValueError, EOFError])
async def test_a_decode_error_is_none(monkeypatch, error):
    def boom(_cut):
        raise error("truncated")

    monkeypatch.setattr(cutout_jobs, "luma_of_image", boom)
    assert luma_of_webp(_webp(_png((8, 8), (255, 255, 255, 255)))) is None


@pytest.mark.parametrize(
    ("state", "luma"), [("rejected", None), ("none", None), ("ready", 0.25)]
)
async def test_a_row_no_longer_waiting_is_not_read(sessionmaker_for_test, state, luma):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
    white = _png((8, 8), (255, 255, 255, 255))
    await _store(sessionmaker_for_test, gid, white, state, luma=luma)
    async with sessionmaker_for_test() as session:
        assert await cutout_jobs._backfill_row(session, uuid.UUID(gid)) is False
    assert await _luma(sessionmaker_for_test, gid) == (
        None if luma is None else pytest.approx(luma)
    )


async def test_no_transaction_is_held_across_the_decode(
    sessionmaker_for_test, monkeypatch
):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
    await _store(sessionmaker_for_test, gid, _png((8, 8), (9, 9, 9, 255)))
    held = []
    async with sessionmaker_for_test() as session:

        def looking(body):
            held.append(session.in_transaction())
            return luma_of_webp(body)

        monkeypatch.setattr(cutout_jobs, "luma_of_webp", looking)
        assert await cutout_jobs._backfill_row(session, uuid.UUID(gid)) is True
    assert held == [False]
