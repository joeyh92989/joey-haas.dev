"""Garment cutouts (#850): the `?variant=cutout` image, its 404 and ETag rules,
the replace-clears rule and the owner's on/off switch."""

import io

import pytest
from PIL import Image

from models import GarmentImage
from tests.test_closet_routes import (
    _garment,
    client_for,
    photos,
)

pytestmark = pytest.mark.asyncio


def cutout_webp(size=(900, 600)) -> bytes:
    """A WebP with a transparent corner: what a stored cutout looks like."""
    image = Image.new("RGBA", size, (200, 30, 30, 255))
    for x in range(40):
        for y in range(40):
            image.putpixel((x, y), (0, 0, 0, 0))
    out = io.BytesIO()
    image.save(out, format="WEBP", lossless=True)
    return out.getvalue()


async def _with_photo(factory, client) -> str:
    made = (await client.post("/api/closet/garments/photos", files=photos(1))).json()
    return made["garments"][0]["id"]


async def _set_cutout(factory, garment_id, state="ready", with_bytes=True):
    async with factory() as session:
        image = await session.get(GarmentImage, garment_id)
        assert image is not None
        image.cutout = cutout_webp() if with_bytes else None
        image.cutout_state = state
        await session.commit()


async def _state(factory, garment_id):
    async with factory() as session:
        image = await session.get(GarmentImage, garment_id)
        assert image is not None
        return image.cutout, image.cutout_state


def url(garment_id, **params):
    query = "&".join(f"{k}={v}" for k, v in params.items())
    return f"/api/closet/garments/{garment_id}/image" + (f"?{query}" if query else "")


async def test_a_ready_cutout_is_served_full_and_thumb_with_four_distinct_etags(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        original = await client.get(url(gid))
        original_thumb = await client.get(url(gid, size="thumb"))
        full = await client.get(url(gid, variant="cutout"))
        thumb = await client.get(url(gid, variant="cutout", size="thumb"))
    assert full.status_code == thumb.status_code == 200
    assert full.headers["content-type"] == "image/webp"
    assert full.headers["cache-control"] == "private, max-age=86400"
    assert thumb.headers["cache-control"] == "private, max-age=86400"
    assert full.content == cutout_webp()
    assert full.headers["etag"].endswith('-cutout"')
    assert thumb.headers["etag"].endswith('-cutout-thumb"')
    assert original_thumb.headers["etag"].endswith('-thumb"')
    assert not original_thumb.headers["etag"].endswith('-cutout-thumb"')
    etags = {
        original.headers["etag"],
        original_thumb.headers["etag"],
        full.headers["etag"],
        thumb.headers["etag"],
    }
    assert len(etags) == 4
    # The thumb is smaller and keeps its alpha channel.
    shrunk = Image.open(io.BytesIO(thumb.content))
    assert max(shrunk.size) <= 400
    assert shrunk.mode == "RGBA"
    alpha = shrunk.getchannel("A")
    assert alpha.getpixel((0, 0)) == 0
    assert alpha.getpixel((shrunk.width - 1, shrunk.height - 1)) == 255


async def test_a_ready_cutout_answers_304_on_its_own_etag_only(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        full = await client.get(url(gid, variant="cutout"))
        again = await client.get(
            url(gid, variant="cutout"),
            headers={"If-None-Match": full.headers["etag"]},
        )
        original = await client.get(url(gid))
        crossed = await client.get(
            url(gid, variant="cutout"),
            headers={"If-None-Match": original.headers["etag"]},
        )
    assert again.status_code == 304
    assert again.headers["etag"] == full.headers["etag"]
    assert crossed.status_code == 200


@pytest.mark.parametrize("state", ["none", "rejected", "off"])
async def test_a_cutout_that_is_not_ready_is_404(sessionmaker_for_test, state):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, state, state != "none")
        response = await client.get(url(gid, variant="cutout"))
        thumb = await client.get(url(gid, variant="cutout", size="thumb"))
    assert response.status_code == thumb.status_code == 404
    assert response.json()["detail"] == "That garment has no cutout"


async def test_a_ready_state_with_no_bytes_is_404(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        async with sessionmaker_for_test() as session:
            image = await session.get(GarmentImage, gid)
            assert image is not None
            image.cutout_state = "ready"
            await session.commit()
        response = await client.get(url(gid, variant="cutout"))
    assert response.status_code == 404


async def test_a_garment_with_no_photo_row_has_no_cutout(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.get(url(row.id, variant="cutout"))
        missing = await client.get(
            url("00000000-0000-0000-0000-000000000009", variant="cutout")
        )
    assert response.status_code == 404
    assert response.json()["detail"] == "That garment has no cutout"
    assert missing.status_code == 404


async def test_a_cached_cutout_etag_is_404_not_304_once_the_cutout_is_off(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        full = await client.get(url(gid, variant="cutout"))
        thumb = await client.get(url(gid, variant="cutout", size="thumb"))
        await _set_cutout(sessionmaker_for_test, gid, "off")
        stale = await client.get(
            url(gid, variant="cutout"),
            headers={"If-None-Match": full.headers["etag"]},
        )
        stale_thumb = await client.get(
            url(gid, variant="cutout", size="thumb"),
            headers={"If-None-Match": thumb.headers["etag"]},
        )
    assert stale.status_code == stale_thumb.status_code == 404


async def test_variant_original_is_unchanged(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        plain = await client.get(url(gid))
        explicit = await client.get(url(gid, variant="original"))
        thumb = await client.get(url(gid, variant="original", size="thumb"))
        again = await client.get(
            url(gid), headers={"If-None-Match": plain.headers["etag"]}
        )
    assert explicit.status_code == 200
    assert explicit.content == plain.content != cutout_webp()
    assert explicit.headers["etag"] == plain.headers["etag"]
    assert thumb.headers["etag"] == plain.headers["etag"][:-1] + '-thumb"'
    assert again.status_code == 304


async def test_an_unknown_variant_is_422(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        response = await client.get(url(gid, variant="sepia"))
    assert response.status_code == 422


async def test_the_cutout_url_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        response = await client.get(
            url("00000000-0000-0000-0000-000000000001", variant="cutout")
        )
    assert response.status_code == 401
