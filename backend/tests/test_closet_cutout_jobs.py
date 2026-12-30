"""The cutout job routes (#851): pending, photo, result, summary."""

import hashlib
import io
import re

import pytest
from PIL import Image, WebPImagePlugin
from sqlalchemy import event
from sqlalchemy.orm import undefer

from core.auth import JOB_ROUTES
from models import ClosetSetting, Garment, GarmentImage
from tests.test_closet_cutout import _set_cutout, url
from tests.test_closet_routes import client_for, jpeg, photos

pytestmark = pytest.mark.asyncio

JOBS = "/api/closet/jobs/cutouts"


async def _upload(client, n=1):
    made = (await client.post("/api/closet/garments/photos", files=photos(n))).json()
    return [g["id"] for g in made["garments"]]


async def _image(factory, gid):
    async with factory() as session:
        return await session.get(
            GarmentImage, gid, options=[undefer(GarmentImage.cutout)]
        )


async def _md5(factory, gid) -> str:
    return hashlib.md5((await _image(factory, gid)).webp).hexdigest()


async def _size(factory, gid):
    image = await _image(factory, gid)
    return image.width, image.height


def _webp(size, alpha=True, fmt="WEBP") -> bytes:
    image = Image.new(
        "RGBA" if alpha else "RGB", size, (10, 20, 30) + ((0,) if alpha else ())
    )
    out = io.BytesIO()
    image.save(out, format=fmt)
    return out.getvalue()


async def _post(client, gid, md5, result="ready", body=b""):
    return await client.post(
        f"{JOBS}/{gid}?photo={md5}&result={result}",
        content=body,
        headers={"content-type": "application/octet-stream"},
    )


async def test_the_four_routes_are_job_routes():
    assert ("GET", "/api/closet/jobs/cutouts/pending") in JOB_ROUTES
    assert ("POST", "/api/closet/jobs/cutouts/{garment_id}") in JOB_ROUTES


async def test_pending_lists_waiting_photos_oldest_first_with_md5(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        ids = await _upload(client, 3)
        await _set_cutout(sessionmaker_for_test, ids[0], state="off")
        body = (await client.get(f"{JOBS}/pending?limit=1")).json()
        assert len(body["garments"]) == 1
        assert body["remaining"] == 1
        everything = (await client.get(f"{JOBS}/pending")).json()
    assert {g["garment_id"] for g in everything["garments"]} == set(ids[1:])
    assert everything["remaining"] == 0
    first = everything["garments"][0]
    assert first["photo"] == await _md5(sessionmaker_for_test, first["garment_id"])
    assert (first["width"], first["height"]) == await _size(
        sessionmaker_for_test, first["garment_id"]
    )


async def test_pending_carries_each_category_null_when_untagged(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        tagged, untagged = await _upload(client, 2)
        async with sessionmaker_for_test() as session:
            (await session.get(Garment, tagged)).category = "shoes"
            (await session.get(Garment, untagged)).category = None
            await session.commit()
        body = (await client.get(f"{JOBS}/pending")).json()
    categories = {g["garment_id"]: g["category"] for g in body["garments"]}
    assert categories == {tagged: "shoes", untagged: None}


async def test_pending_limit_is_1_to_100(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.get(f"{JOBS}/pending?limit=0")).status_code == 422
        assert (await client.get(f"{JOBS}/pending?limit=101")).status_code == 422


async def test_the_photo_route_serves_the_stored_bytes(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        response = await client.get(f"{JOBS}/{gid}/photo")
        missing = await client.get(f"{JOBS}/00000000-0000-0000-0000-000000000001/photo")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/webp"
    assert response.content == (await _image(sessionmaker_for_test, gid)).webp
    assert response.headers["cache-control"] == "no-store"
    assert missing.status_code == 404


@pytest.mark.parametrize("state", ["ready", "off", "rejected"])
async def test_the_photo_route_refuses_a_decided_garment(sessionmaker_for_test, state):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _set_cutout(sessionmaker_for_test, gid, state=state)
        response = await client.get(f"{JOBS}/{gid}/photo")
    assert response.status_code == 409
    assert response.headers["content-type"] == "application/json"
    assert (await _image(sessionmaker_for_test, gid)).webp not in response.content


async def test_a_409_does_not_read_the_photo_bytes(sessionmaker_for_test):
    statements = []

    def record(_conn, _cursor, statement, *_):
        statements.append(statement)

    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _set_cutout(sessionmaker_for_test, gid, state="off")
        engine = sessionmaker_for_test.kw["bind"].sync_engine
        event.listen(engine, "before_cursor_execute", record)
        try:
            response = await client.get(f"{JOBS}/{gid}/photo")
        finally:
            event.remove(engine, "before_cursor_execute", record)
    assert response.status_code == 409
    reads = [s for s in statements if "garment_images.webp" in s]
    assert len(reads) == 1
    assert re.search(r"CASE WHEN .* THEN garment_images\.webp", reads[0])


async def test_a_replaced_photo_is_served_to_the_job_again(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _set_cutout(sessionmaker_for_test, gid, state="off")
        assert (await client.get(f"{JOBS}/{gid}/photo")).status_code == 409
        replaced = await client.post(
            f"/api/closet/garments/{gid}/photo",
            files=[("photo", ("new.jpg", jpeg(), "image/jpeg"))],
        )
        assert replaced.status_code == 200, replaced.text
        response = await client.get(f"{JOBS}/{gid}/photo")
    assert response.status_code == 200
    assert response.content == (await _image(sessionmaker_for_test, gid)).webp


async def test_a_wrong_size_is_refused_without_decoding(
    sessionmaker_for_test, monkeypatch
):
    decoded = []
    real = WebPImagePlugin.WebPImageFile.load

    def load(self):
        decoded.append(self.size)
        return real(self)

    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        md5 = await _md5(sessionmaker_for_test, gid)
        body = _webp((10, 10))
        monkeypatch.setattr(WebPImagePlugin.WebPImageFile, "load", load)
        response = await _post(client, gid, md5, body=body)
    assert response.status_code == 422
    assert decoded == []


async def test_a_decompression_bomb_body_is_422(sessionmaker_for_test, monkeypatch):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        md5 = await _md5(sessionmaker_for_test, gid)
        body = _webp(await _size(sessionmaker_for_test, gid))
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 1)
        response = await _post(client, gid, md5, body=body)
    assert response.status_code == 422


async def test_a_ready_cutout_is_stored_and_moves_the_etag(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        before = (await client.get(url(gid))).headers["etag"]
        size = await _size(sessionmaker_for_test, gid)
        body = _webp(size)
        response = await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), body=body
        )
        after = (await client.get(url(gid))).headers["etag"]
        served = await client.get(url(gid, variant="cutout"))
    assert response.status_code == 200, response.text
    assert response.json() == {"cutout_state": "ready"}
    assert before != after
    assert served.status_code == 200
    assert served.content == body


async def test_a_wrong_md5_is_409_and_writes_nothing(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        body = _webp(await _size(sessionmaker_for_test, gid))
        response = await _post(client, gid, "0" * 32, body=body)
    assert response.status_code == 409
    image = await _image(sessionmaker_for_test, gid)
    assert image.cutout_state == "none"
    assert image.cutout is None


async def test_a_decided_garment_is_409(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _set_cutout(sessionmaker_for_test, gid, state="off")
        body = _webp(await _size(sessionmaker_for_test, gid))
        ready = await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), body=body
        )
        rejected = await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), "rejected"
        )
    assert ready.status_code == rejected.status_code == 409
    assert (await _image(sessionmaker_for_test, gid)).cutout_state == "off"


async def test_a_wrong_size_is_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            body=_webp((10, 10)),
        )
    assert response.status_code == 422
    assert (await _image(sessionmaker_for_test, gid)).cutout_state == "none"


async def test_a_body_without_alpha_is_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        size = await _size(sessionmaker_for_test, gid)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            body=_webp(size, alpha=False),
        )
    assert response.status_code == 422


async def test_a_png_or_garbage_or_empty_body_is_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        md5 = await _md5(sessionmaker_for_test, gid)
        size = await _size(sessionmaker_for_test, gid)
        png = await _post(client, gid, md5, body=_webp(size, fmt="PNG"))
        junk = await _post(client, gid, md5, body=b"not an image")
        empty = await _post(client, gid, md5)
    assert png.status_code == junk.status_code == empty.status_code == 422


async def test_a_body_over_2_mb_is_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            body=b"\0" * (2 * 1024 * 1024 + 1),
        )
    assert response.status_code == 422


async def test_rejected_stores_no_bytes_and_leaves_the_queue(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        response = await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), "rejected"
        )
        pending = (await client.get(f"{JOBS}/pending")).json()
    assert response.json() == {"cutout_state": "rejected"}
    image = await _image(sessionmaker_for_test, gid)
    assert (image.cutout_state, image.cutout) == ("rejected", None)
    assert pending["garments"] == []


async def test_rejected_with_a_body_stores_it_and_its_luma(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        before = (await client.get(url(gid))).headers["etag"]
        body = _webp(await _size(sessionmaker_for_test, gid))
        md5 = await _md5(sessionmaker_for_test, gid)
        response = await _post(client, gid, md5, "rejected", body)
        after = (await client.get(url(gid))).headers["etag"]
        cutout = await client.get(url(gid, variant="cutout"))
        preview = await client.get(url(gid, variant="preview"))
    assert response.status_code == 200, response.text
    assert response.json() == {"cutout_state": "rejected"}
    image = await _image(sessionmaker_for_test, gid)
    assert (image.cutout_state, image.cutout) == ("rejected", body)
    assert before == after
    assert cutout.status_code == 404
    assert preview.status_code == 200 and preview.content == body


async def test_rejected_body_stores_its_luma(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        size = await _size(sessionmaker_for_test, gid)
        out = io.BytesIO()
        white = Image.new("RGBA", size, (255, 255, 255, 255))
        white.putpixel((0, 0), (0, 0, 0, 0))  # an opaque WebP drops its alpha
        white.save(out, format="WEBP", lossless=True)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            "rejected",
            out.getvalue(),
        )
    assert response.status_code == 200
    image = await _image(sessionmaker_for_test, gid)
    assert image.cutout_luma is not None and image.cutout_luma > 0.95


@pytest.mark.parametrize("kind", ["size", "alpha", "png", "garbage", "big"])
async def test_an_invalid_rejected_body_is_422_and_writes_nothing(
    sessionmaker_for_test, kind
):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        size = await _size(sessionmaker_for_test, gid)
        body = {
            "size": _webp((size[0] + 1, size[1])),
            "alpha": _webp(size, alpha=False),
            "png": _webp(size, fmt="PNG"),
            "garbage": b"not an image",
            "big": b"\0" * (2 * 1024 * 1024 + 1),
        }[kind]
        response = await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), "rejected", body
        )
    assert response.status_code == 422
    image = await _image(sessionmaker_for_test, gid)
    assert (image.cutout_state, image.cutout) == ("none", None)


async def test_a_rejected_cutout_stored_by_the_job_can_be_switched_on(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        body = _webp(await _size(sessionmaker_for_test, gid))
        await _post(
            client, gid, await _md5(sessionmaker_for_test, gid), "rejected", body
        )
        response = await client.put(
            f"/api/closet/garments/{gid}/cutout", json={"enabled": True}
        )
        served = await client.get(url(gid, variant="cutout"))
    assert response.status_code == 200
    assert response.json() == {"cutout_state": "ready"}
    assert served.status_code == 200 and served.content == body


async def test_an_unknown_garment_is_404(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await _post(
            client, "00000000-0000-0000-0000-000000000001", "0" * 32, "rejected"
        )
    assert response.status_code == 404


async def test_the_summary_is_stamped_by_the_server_and_listed_in_status(
    sessionmaker_for_test,
):
    sent = {
        "ready": 3,
        "rejected": 1,
        "skipped": 0,
        "failed": 0,
        "cap": 25,
        "remaining": 4,
    }
    async with client_for(sessionmaker_for_test) as client:
        status = (await client.get("/api/closet/status")).json()
        assert status["cutout.last_run"] is None
        response = await client.post(f"{JOBS}/summary", json=sent)
        failed = await client.post(f"{JOBS}/summary", json={**sent, "failed": 2})
        status = (await client.get("/api/closet/status")).json()
    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["at"]
    assert failed.json()["ok"] is False
    stored = status["cutout.last_run"]
    assert stored["at"] and stored["ok"] is False
    assert {k: stored[k] for k in sent} == {**sent, "failed": 2}
    async with sessionmaker_for_test() as session:
        row = await session.get(ClosetSetting, "cutout.last_run")
        assert row.value == stored


async def test_an_oversized_body_is_422_before_parsing(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        response = await _post(
            client,
            gid,
            await _md5(sessionmaker_for_test, gid),
            body=b"\0" * (2 * 1024 * 1024 + 8192),
        )
    assert response.status_code == 422


async def test_signed_out_everything_is_401_including_the_cutout(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        (gid,) = await _upload(client)
        await _set_cutout(sessionmaker_for_test, gid)
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        answers = [
            await client.get(f"{JOBS}/pending"),
            await client.get(f"{JOBS}/{gid}/photo"),
            await client.post(f"{JOBS}/{gid}?photo={'0' * 32}&result=rejected"),
            await client.post(f"{JOBS}/summary", json={}),
            await client.get(url(gid, variant="cutout")),
        ]
    assert [a.status_code for a in answers] == [401] * 5
