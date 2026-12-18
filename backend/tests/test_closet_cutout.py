"""Garment cutouts (#850): the `?variant=cutout` image, its 404 and ETag rules,
the replace-clears rule and the owner's on/off switch."""

import io

import pytest
from PIL import Image
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import undefer

from models import Garment, GarmentImage
from tests.test_closet_routes import (
    _garment,
    _photo,
    client_for,
    jpeg,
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
        image = await session.get(
            GarmentImage, garment_id, options=[undefer(GarmentImage.cutout)]
        )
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


@pytest.mark.parametrize("state", ["ready", "off", "rejected"])
async def test_the_preview_serves_stored_bytes_in_any_state_that_holds_them(
    sessionmaker_for_test, state
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, state)
        full = await client.get(url(gid, variant="preview"))
        thumb = await client.get(url(gid, variant="preview", size="thumb"))
        again = await client.get(
            url(gid, variant="preview"),
            headers={"If-None-Match": full.headers["etag"]},
        )
        crossed = await client.get(
            url(gid, variant="preview"),
            headers={"If-None-Match": thumb.headers["etag"]},
        )
    assert full.status_code == thumb.status_code == 200
    assert full.headers["cache-control"] == "private, max-age=86400"
    assert full.content == cutout_webp()
    assert full.headers["etag"].endswith('-preview"')
    assert thumb.headers["etag"].endswith('-preview-thumb"')
    assert max(Image.open(io.BytesIO(thumb.content)).size) <= 400
    assert again.status_code == 304
    assert crossed.status_code == 200


@pytest.mark.parametrize("state", ["none", "rejected", "off"])
async def test_the_preview_is_404_with_no_stored_bytes(sessionmaker_for_test, state):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, state, False)
        response = await client.get(url(gid, variant="preview"))
        thumb = await client.get(url(gid, variant="preview", size="thumb"))
    assert response.status_code == thumb.status_code == 404


async def test_a_rejected_cutout_with_bytes_is_preview_only(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, "rejected")
        cutout = await client.get(url(gid, variant="cutout"))
        preview = await client.get(url(gid, variant="preview"))
    assert cutout.status_code == 404
    assert preview.status_code == 200


async def test_the_preview_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        response = await client.get(
            url("00000000-0000-0000-0000-000000000001", variant="preview")
        )
    assert response.status_code == 401


async def test_a_ready_state_with_no_bytes_is_refused_by_the_database(
    sessionmaker_for_test,
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
    async with sessionmaker_for_test() as session:
        image = await session.get(GarmentImage, gid)
        assert image is not None
        image.cutout_state = "ready"
        with pytest.raises(IntegrityError):
            await session.commit()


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


# --- a new photo drops the cutout -----------------------------------------------


async def test_replacing_the_photo_clears_the_cutout(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        assert (await client.get(url(gid, variant="cutout"))).status_code == 200
        before = await _updated_at(sessionmaker_for_test, gid)
        replaced = await _photo(client, gid, jpeg(1200, 900))
        assert replaced.status_code == 200, replaced.text
        assert await _updated_at(sessionmaker_for_test, gid) > before
        gone = await client.get(url(gid, variant="cutout"))
    assert gone.status_code == 404
    assert await _state(sessionmaker_for_test, gid) == (None, "none")


async def test_a_first_photo_starts_with_no_cutout(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        assert (await _photo(client, row.id)).status_code == 200
    assert await _state(sessionmaker_for_test, row.id) == (None, "none")


# --- the on/off switch ----------------------------------------------------------


def switch_url(garment_id):
    return f"/api/closet/garments/{garment_id}/cutout"


async def _updated_at(factory, garment_id):
    async with factory() as session:
        row = await session.get(Garment, garment_id)
        assert row is not None
        return row.updated_at


@pytest.mark.parametrize(
    ("start", "enabled", "end", "moves"),
    [
        ("ready", False, "off", True),
        ("off", True, "ready", True),
        ("rejected", True, "ready", True),
        ("ready", True, "ready", False),
        ("off", False, "off", False),
    ],
)
async def test_the_switch_changes_state_and_touches_only_on_a_real_change(
    sessionmaker_for_test, start, enabled, end, moves
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, start)
        before = await _updated_at(sessionmaker_for_test, gid)
        response = await client.put(switch_url(gid), json={"enabled": enabled})
        after = await _updated_at(sessionmaker_for_test, gid)
        served = await client.get(url(gid, variant="cutout"))
    assert response.status_code == 200, response.text
    assert response.json() == {"cutout_state": end}
    assert (await _state(sessionmaker_for_test, gid))[1] == end
    assert (after > before) is moves
    assert (after == before) is (not moves)
    assert served.status_code == (200 if end == "ready" else 404)


async def test_a_real_change_moves_every_etag(sessionmaker_for_test):
    variants = [
        {},
        {"size": "thumb"},
        {"variant": "cutout"},
        {"variant": "cutout", "size": "thumb"},
    ]

    async def etags(client):
        return [
            (await client.get(url(gid, **params))).headers["etag"]
            for params in variants
        ]

    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid)
        first = await etags(client)
        await client.put(switch_url(gid), json={"enabled": False})
        await client.put(switch_url(gid), json={"enabled": True})
        second = await etags(client)
    assert len(set(first)) == 4
    assert all(a != b for a, b in zip(first, second, strict=True))


@pytest.mark.parametrize(
    ("state", "enabled"),
    [("none", True), ("none", False), ("rejected", False)],
)
async def test_the_switch_is_409_where_there_is_nothing_to_switch(
    sessionmaker_for_test, state, enabled
):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, state, state != "none")
        before = await _updated_at(sessionmaker_for_test, gid)
        response = await client.put(switch_url(gid), json={"enabled": enabled})
    assert response.status_code == 409
    assert response.json()["detail"]
    assert (await _state(sessionmaker_for_test, gid))[1] == state
    assert await _updated_at(sessionmaker_for_test, gid) == before


async def test_switching_on_with_no_stored_cutout_is_409(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        await _set_cutout(sessionmaker_for_test, gid, "off", False)
        response = await client.put(switch_url(gid), json={"enabled": True})
    assert response.status_code == 409


async def test_the_switch_is_404_for_an_unknown_garment_or_one_with_no_photo(
    sessionmaker_for_test,
):
    row = await _garment(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        unknown = await client.put(
            switch_url("00000000-0000-0000-0000-000000000009"),
            json={"enabled": True},
        )
        bare = await client.put(switch_url(row.id), json={"enabled": True})
    assert unknown.status_code == 404
    assert bare.status_code == 404


async def test_the_switch_needs_a_boolean_body(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        gid = await _with_photo(sessionmaker_for_test, client)
        missing = await client.put(switch_url(gid), json={})
        wrong = await client.put(switch_url(gid), json={"enabled": "maybe"})
    assert missing.status_code == wrong.status_code == 422


async def test_the_switch_is_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        response = await client.put(
            switch_url("00000000-0000-0000-0000-000000000001"),
            json={"enabled": True},
        )
    assert response.status_code == 401
