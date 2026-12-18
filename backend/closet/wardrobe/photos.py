"""Photo routes: the multi-photo upload, one garment's photo and product link, and
the image bytes.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import (
    Depends,
    File,
    Header,
    HTTPException,
    Response,
    UploadFile,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from closet import product as closet_product
from closet.images import (
    make_garment_image,
    resize_webp,
)
from closet.schemas import (
    GarmentOut,
    ProductAttachOut,
    ProductPreviewOut,
    UploadOut,
)
from closet.wardrobe.base import MAX_UPLOAD_PHOTOS
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_out import (
    _etag,
    found_garment,
    garment_has_image,
    garment_out,
    one_out,
    write_conflict,
)
from closet.wardrobe.schemas import (
    CutoutStateOut,
    CutoutSwitch,
    ProductChoice,
    ProductLink,
)
from closet.wardrobe.uploads import add_garment_photo, check_media_type, convert_upload
from closet.wardrobe.validation import unprocessable
from db import release_transaction
from models import (
    Garment,
    GarmentImage,
)

logger = logging.getLogger(__name__)

router = new_router()


@router.post("/garments/photos", status_code=201, response_model=UploadOut)
async def upload_photos(
    photos: list[UploadFile] = File(),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """One untagged garment per photo, its thumbnail stored at once.

    Every photo is checked and thumbnailed before anything is written,
    so a photo that cannot be read refuses the upload whole (and names
    itself) rather than leaving half a rack behind."""
    if not photos:
        raise unprocessable("No photos were uploaded")
    if len(photos) > MAX_UPLOAD_PHOTOS:
        raise unprocessable(f"Upload at most {MAX_UPLOAD_PHOTOS} photos at a time")
    for upload in photos:
        check_media_type(upload)

    # One photo at a time, off the event loop.
    thumbnails = [
        (await convert_upload(upload, make_garment_image))[0] for upload in photos
    ]

    # Ascending created_at in upload order, so the queue tags a rack in
    # the order it was shot.
    start = datetime.now(UTC)
    rows = [
        await add_garment_photo(
            session, thumbnail, start + timedelta(microseconds=offset)
        )
        for offset, thumbnail in enumerate(thumbnails)
    ]
    await session.commit()
    for row in rows:
        await session.refresh(row)
    logger.info("closet: %d photos added", len(rows))
    return {
        "added": len(rows),
        "garments": [garment_out(row, has_image=True) for row in rows],
    }


@router.post("/garments/{garment_id}/photo", response_model=GarmentOut)
async def set_garment_photo(
    garment_id: uuid.UUID,
    photo: UploadFile = File(),
    session: AsyncSession = Depends(get_session),
) -> GarmentOut:
    """Adds a photo to a garment, or replaces its photo. Only the photo
    and `updated_at` (the image URL's version) change: no retag, and no
    field, status or source moves."""
    await found_garment(session, garment_id)
    check_media_type(photo)
    # No transaction across the multi-second decode (#942); the garment
    # is locked and read again below.
    await release_transaction(session)
    [image] = await convert_upload(photo, make_garment_image)
    try:
        # Locked and read again: the garment may have gone, or another
        # photo landed, while the upload was being decoded.
        row = await session.scalar(
            select(Garment)
            .where(Garment.id == garment_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            raise HTTPException(status_code=404, detail="No such garment")
        await closet_product.store_photo(session, row, image)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise await write_conflict(session, garment_id) from None
    await session.refresh(row)
    return await one_out(session, row)


@router.put("/garments/{garment_id}/cutout", response_model=CutoutStateOut)
async def switch_cutout(
    garment_id: uuid.UUID,
    switch: CutoutSwitch,
    session: AsyncSession = Depends(get_session),
) -> dict[str, str]:
    """Turns the garment's cutout on or off (#850). On is allowed from `off`
    or `rejected` while a cutout is stored; off from `ready`. The state it
    already has is a 200 and changes nothing; anything else is a 409. A real
    change moves `updated_at`, so every image ETag moves with it."""
    row = await session.scalar(
        select(Garment)
        .where(Garment.id == garment_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="No such garment")
    image = await session.get(
        GarmentImage,
        garment_id,
        options=[undefer(GarmentImage.cutout)],
        populate_existing=True,
    )
    if image is None:
        raise HTTPException(status_code=404, detail="That garment has no photo")
    target = "ready" if switch.enabled else "off"
    if image.cutout_state == target:
        return {"cutout_state": image.cutout_state}
    allowed = (
        image.cutout is not None and image.cutout_state in {"off", "rejected"}
        if switch.enabled
        else image.cutout_state == "ready"
    )
    if not allowed:
        raise HTTPException(
            status_code=409,
            detail=(
                "That garment has no cutout to turn on"
                if switch.enabled
                else "That garment's cutout is not on"
            ),
        )
    image.cutout_state = target
    closet_product.touch(row)
    await session.commit()
    return {"cutout_state": target}


@router.post("/garments/{garment_id}/product", response_model=ProductPreviewOut)
async def preview_product(
    garment_id: uuid.UUID,
    link: ProductLink,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Reads a product link and answers its colours, sizes, price and
    brand. Writes nothing. A link the store will not give up is a 200
    with `state` refused and the reason, never an error."""
    row = await found_garment(session, garment_id)
    return await closet_product.preview(
        session, row, link.url, has_photo=await garment_has_image(session, row.id)
    )


# The old file name in this docstring is kept on purpose: it is OpenAPI text.
@router.patch("/garments/{garment_id}/product", response_model=ProductAttachOut)
async def attach_product(
    garment_id: uuid.UUID,
    choice: ProductChoice,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Attaches the chosen colour (see `closet_product.py`). PATCH, not
    PUT: the attach is a partial write by convention (CORS allows PUT
    since #638), and the POST above is the read-only preview."""
    try:
        row, photo, product, kept = await closet_product.attach(
            session,
            garment_id,
            url=choice.url,
            external_id=choice.external_id,
            size=choice.size,
            replace_brand=choice.replace_brand,
            replace_color=choice.replace_color,
            replace_size=choice.replace_size,
            replace_product=choice.replace_product,
        )
        await session.commit()
    except closet_product.AttachRefused as refused:
        await session.rollback()
        raise HTTPException(
            status_code=refused.status, detail=refused.message
        ) from None
    except IntegrityError:
        await session.rollback()
        raise await write_conflict(session, garment_id) from None
    await session.refresh(row)
    return {
        "garment": await one_out(session, row),
        "photo": photo.state,
        "photo_error": photo.error,
        "kept": kept,
        "product": closet_product.attached(product),
    }


# States that can hold cutout bytes: what `variant=preview` serves.
_PREVIEW_STATES = ("ready", "off", "rejected")


# The photo as WebP bytes (or a 304), not JSON.
@router.get("/garments/{garment_id}/image", response_model=None)
async def garment_image(
    garment_id: uuid.UUID,
    size: Literal["thumb"] | None = None,
    variant: Literal["original", "cutout", "preview"] = "original",
    if_none_match: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> Response:
    """The photo as WebP. Private (it is behind the session) and cached a
    day; the ETag follows the garment's updated_at, with a `-thumb`
    suffix for `?size=thumb`, the 400px grid rendition made on read.

    `?variant=cutout` (#850) is the background-free WebP (alpha kept), with
    `-cutout` and `-cutout-thumb` ETag suffixes. It is served only while
    `cutout_state` is `ready` and the bytes exist; otherwise it is a 404,
    never the original. Its row is read before the 304 check, so a cached
    cutout ETag gets a 404, not a 304, once the cutout is off or gone. The
    cutout bytes are loaded only after the 304 check passes.

    `?variant=preview` (#1253) is the same stored bytes in any state that
    holds them (`ready`, `off`, `rejected`), so the garment page can show a
    cutout before it is turned on; ETag suffixes `-preview` and
    `-preview-thumb`; 404 when no bytes. `cutout` stays ready-only.

    A cutout URL must carry the same `?v=<updated_at version>` as the
    original: Cache-Control is max-age 86400, so an unversioned cached URL
    would never revalidate after the cutout is switched off or replaced."""
    row = await found_garment(session, garment_id)
    etag = _etag(row)
    if variant in ("cutout", "preview"):
        gate = (
            await session.execute(
                select(
                    GarmentImage.cutout_state, GarmentImage.cutout.is_not(None)
                ).where(GarmentImage.garment_id == garment_id)
            )
        ).one_or_none()
        states = ("ready",) if variant == "cutout" else _PREVIEW_STATES
        if gate is None or gate[0] not in states or not gate[1]:
            raise HTTPException(status_code=404, detail="That garment has no cutout")
        suffix = "-" + variant + ("-thumb" if size == "thumb" else "")
        etag = etag[:-1] + suffix + '"'
    else:
        if size == "thumb":
            etag = etag[:-1] + '-thumb"'
    headers = {"Cache-Control": "private, max-age=86400", "ETag": etag}
    if if_none_match is not None and etag in {
        tag.strip() for tag in if_none_match.split(",")
    }:
        return Response(status_code=304, headers=headers)
    if variant in ("cutout", "preview"):
        stored = await session.scalar(
            select(GarmentImage.cutout).where(
                GarmentImage.garment_id == garment_id,
                # Re-check the state: it may have been switched off since the
                # gate above, and that must be a 404, not off-state bytes.
                GarmentImage.cutout_state.in_(
                    ("ready",) if variant == "cutout" else _PREVIEW_STATES
                ),
            )
        )
        if stored is None:
            raise HTTPException(status_code=404, detail="That garment has no cutout")
        body = stored if size is None else await asyncio.to_thread(resize_webp, stored)
        return Response(content=body, media_type="image/webp", headers=headers)
    image = await session.get(GarmentImage, garment_id)
    if image is None:
        raise HTTPException(status_code=404, detail="That garment has no photo")
    body = (
        image.webp if size is None else await asyncio.to_thread(resize_webp, image.webp)
    )
    return Response(content=body, media_type="image/webp", headers=headers)
