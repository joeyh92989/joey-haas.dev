"""The cutout job routes (#851): what the runner's `scripts/cutouts.py` calls.

All four are in `core.auth.JOB_ROUTES` (token or admin session). The runner reads
the garments still waiting (`pending`), fetches each stored photo, and posts back
either the cut-out WebP (`result=ready`) or a rejection. A result carries the md5
of the photo it was made from; if the photo was replaced meanwhile the answer is
a 409 and the runner skips it. A rejected photo stays rejected until it is
replaced (#850 resets it to `none`), so one bad photo never takes a slot twice.
The cutout bytes are only ever served by `GET /garments/{id}/image?variant=cutout`.
"""

from __future__ import annotations

import hashlib
import io
import logging
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import Depends, HTTPException, Query, Request, Response
from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import product as closet_product
from closet.schemas import CutoutPendingOut, CutoutSummary
from closet.wardrobe.base import CUTOUT_STATUS_KEY
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_out import found_garment
from closet.wardrobe.schemas import CutoutStateOut
from closet.wardrobe.validation import unprocessable
from core.deps import put_setting
from models import ClosetSetting, Garment, GarmentImage

logger = logging.getLogger(__name__)

router = new_router()

MAX_CUTOUT_BYTES = 2 * 1024 * 1024
BODY_SLACK = 4096


def _eligible():
    return (GarmentImage.cutout_state == "none",)


@router.get("/jobs/cutouts/pending", response_model=CutoutPendingOut)
async def pending(
    limit: int = Query(default=25, ge=1, le=100),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Up to `limit` garments with a photo and no cutout decision yet, oldest
    first. `photo` is the stored photo's md5 (computed in Postgres, no bytes
    loaded); `remaining` is how many more wait beyond this page."""
    rows = (
        await session.execute(
            select(
                GarmentImage.garment_id,
                func.md5(GarmentImage.webp),
                GarmentImage.width,
                GarmentImage.height,
            )
            .join(Garment, Garment.id == GarmentImage.garment_id)
            .where(*_eligible())
            .order_by(Garment.created_at, Garment.id)
            .limit(limit)
        )
    ).all()
    total = await session.scalar(
        select(func.count()).select_from(GarmentImage).where(*_eligible())
    )
    return {
        "garments": [
            {"garment_id": gid, "photo": digest, "width": w, "height": h}
            for gid, digest, w, h in rows
        ],
        "remaining": max((total or 0) - len(rows), 0),
    }


@router.post("/jobs/cutouts/summary", response_model=CutoutSummary)
async def cutout_summary(
    summary: CutoutSummary,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Stores the run summary at `cutout.last_run`. Declared before the
    `{garment_id}` routes."""
    stored = summary.model_dump()
    stored["at"] = datetime.now(UTC).isoformat()
    if isinstance(stored.get("failed"), int):
        stored["ok"] = stored["failed"] == 0
    elif stored.get("ok") is None:
        stored["ok"] = True
    await put_setting(session, ClosetSetting, CUTOUT_STATUS_KEY, stored)
    await session.commit()
    logger.info("closet cutouts: %s", stored)
    return stored


@router.get("/jobs/cutouts/{garment_id}/photo", response_model=None)
async def cutout_source_photo(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    """The stored photo, WebP bytes."""
    await found_garment(session, garment_id)
    image = await session.get(GarmentImage, garment_id)
    if image is None:
        raise HTTPException(status_code=404, detail="That garment has no photo")
    return Response(content=image.webp, media_type="image/webp")


def _validated(body: bytes, width: int, height: int) -> None:
    if not body:
        raise unprocessable("A ready cutout needs a body")
    if len(body) > MAX_CUTOUT_BYTES:
        raise unprocessable("The cutout is over 2 MB")
    try:
        with Image.open(io.BytesIO(body)) as cut:
            cut.load()
            if cut.format != "WEBP":
                raise unprocessable("The cutout must be a WebP")
            if "A" not in cut.getbands():
                raise unprocessable("The cutout has no alpha channel")
            if cut.size != (width, height):
                raise unprocessable("The cutout is not the photo's size")
    except (UnidentifiedImageError, OSError):
        raise unprocessable("The cutout must be a WebP") from None


@router.post("/jobs/cutouts/{garment_id}", response_model=CutoutStateOut)
async def cutout_result(
    garment_id: uuid.UUID,
    request: Request,
    photo: str = Query(min_length=32, max_length=32),
    result: Literal["ready", "rejected"] = Query(),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Records the runner's verdict. `photo` is the md5 the pending list gave:
    a photo replaced since is a 409. `ready` takes the WebP as the raw body and
    moves the garment's `updated_at`, so the image ETags move; `rejected`
    takes no bytes."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_CUTOUT_BYTES + BODY_SLACK:
        raise unprocessable("The cutout is over 2 MB")
    body = await request.body()
    if len(body) > MAX_CUTOUT_BYTES + BODY_SLACK:
        raise unprocessable("The cutout is over 2 MB")
    row = await session.scalar(
        select(Garment)
        .where(Garment.id == garment_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="No such garment")
    image = await session.get(GarmentImage, garment_id, populate_existing=True)
    if image is None:
        raise HTTPException(status_code=404, detail="That garment has no photo")
    if hashlib.md5(image.webp, usedforsecurity=False).hexdigest() != photo.lower():
        raise HTTPException(status_code=409, detail="The photo changed")
    if image.cutout_state != "none":
        raise HTTPException(status_code=409, detail="That garment is already decided")
    if result == "ready":
        _validated(body, image.width, image.height)
        image.cutout = body
        image.cutout_state = "ready"
        closet_product.touch(row)
    else:
        image.cutout_state = "rejected"
    await session.commit()
    return {"cutout_state": image.cutout_state}
