"""The cutout job routes (#851): what the runner's `scripts/cutouts.py` calls.

All four are in `core.auth.JOB_ROUTES` (token or admin session). The runner reads
the garments still waiting (`pending`), fetches each stored photo, and posts back
either the cut-out WebP (`result=ready`) or a rejection (with the WebP when
the cutout only failed the gate, so it can be previewed). A result carries the md5
of the photo it was made from; if the photo was replaced meanwhile the answer is
a 409 and the runner skips it. The photo route answers only while the cutout is
undecided (`none`), else 409, which the runner also skips. A rejected photo stays
rejected until it is replaced (#850 resets it to `none`), so one bad photo never
takes a slot twice.
The cutout bytes are only ever served by `GET /garments/{id}/image?variant=cutout`
(ready only) and `?variant=preview` (any state that holds them).
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import Depends, HTTPException, Query, Request, Response
from PIL import Image, ImageStat, UnidentifiedImageError
from sqlalchemy import case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from closet import product as closet_product
from closet.schemas import CutoutPendingOut, CutoutSummary
from closet.wardrobe.base import CUTOUT_STATUS_KEY
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_out import found_garment
from closet.wardrobe.schemas import CutoutStateOut
from closet.wardrobe.validation import unprocessable
from core.deps import put_setting
from db import release_transaction
from models import ClosetSetting, Garment, GarmentImage

logger = logging.getLogger(__name__)

router = new_router()

MAX_CUTOUT_BYTES = 2 * 1024 * 1024
BODY_SLACK = 4096
# Rows the summary route fills `cutout_luma` for per call (#1253).
LUMA_BACKFILL_CAP = 50
# The gate's foreground rule: a pixel counts when its alpha is above 50%.
FOREGROUND_ALPHA = 127
# `cutout_luma` of a cutout that cannot be measured (#1286): a real luma is 0..1.
# Payloads read a negative value as null (`cutout_luma_of`).
UNMEASURABLE_LUMA = -1.0


def luma_of_image(cut: Image.Image) -> float | None:
    """Mean luma (0.299R+0.587G+0.114B over 255, so 0..1) of the pixels whose
    alpha is above 50%; None when no pixel is that opaque. Pillow only."""
    rgba = cut.convert("RGBA")
    table = [255 if a > FOREGROUND_ALPHA else 0 for a in range(256)]
    mask = rgba.getchannel("A").point(table)
    stat = ImageStat.Stat(rgba.convert("L"), mask=mask)
    if not stat.count[0]:
        return None
    return stat.mean[0] / 255


def luma_of_webp(body: bytes) -> float | None:
    """`luma_of_image` of stored cutout bytes; None for bytes that do not decode
    or that PIL refuses as a decompression bomb."""
    try:
        with Image.open(io.BytesIO(body)) as cut:
            cut.load()
            return luma_of_image(cut)
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        EOFError,
        Image.DecompressionBombError,
    ):
        return None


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
                Garment.category,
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
            {
                "garment_id": gid,
                "photo": digest,
                "width": w,
                "height": h,
                "category": category,
            }
            for gid, digest, w, h, category in rows
        ],
        "remaining": max((total or 0) - len(rows), 0),
    }


@router.post("/jobs/cutouts/summary", response_model=CutoutSummary)
async def cutout_summary(
    summary: CutoutSummary,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Stores the run summary at `cutout.last_run`, and fills `cutout_luma` for
    up to `LUMA_BACKFILL_CAP` stored cutouts that have none yet (#1253: the
    lazy backfill for cutouts made before migration 0051). Declared before the
    `{garment_id}` routes."""
    stored = summary.model_dump()
    stored["at"] = datetime.now(UTC).isoformat()
    if isinstance(stored.get("failed"), int):
        stored["ok"] = stored["failed"] == 0
    elif stored.get("ok") is None:
        stored["ok"] = True
    await put_setting(session, ClosetSetting, CUTOUT_STATUS_KEY, stored)
    await session.commit()
    try:
        await _backfill_luma(session)
    except Exception:
        # The summary is already stored; a bad stored cutout must not fail the run.
        await session.rollback()
        logger.exception("closet cutouts: luma backfill failed")
    logger.info("closet cutouts: %s", stored)
    return stored


async def _backfill_luma(session: AsyncSession) -> int:
    """Measures up to `LUMA_BACKFILL_CAP` stored `ready` or `off` cutouts with no
    luma, one row (and one 2 MB blob) at a time, writing only `cutout_luma` (no
    `updated_at`, no other column). A row that raises stays NULL for the next
    night and does not stop the rest. A `rejected` cutout is left out."""
    ids = (
        await session.scalars(
            select(GarmentImage.garment_id)
            .where(
                GarmentImage.cutout_luma.is_(None),
                GarmentImage.cutout.is_not(None),
                GarmentImage.cutout_state.in_(("ready", "off")),
            )
            .order_by(GarmentImage.garment_id)
            .limit(LUMA_BACKFILL_CAP)
        )
    ).all()
    filled = 0
    for garment_id in ids:
        try:
            filled += await _backfill_row(session, garment_id)
        except Exception as error:
            await session.rollback()
            logger.warning(
                "closet cutouts: luma backfill of %s raised %s",
                garment_id,
                type(error).__name__,
            )
    return filled


async def _backfill_row(session: AsyncSession, garment_id: uuid.UUID) -> bool:
    """Fetches, measures, writes and commits one cutout's luma, storing
    `UNMEASURABLE_LUMA` when there is none to measure; the bytes are dropped on
    return. False when the row no longer waits for one. No transaction is held
    across the decode."""
    body = await session.scalar(
        select(GarmentImage.cutout).where(
            GarmentImage.garment_id == garment_id,
            GarmentImage.cutout_luma.is_(None),
            GarmentImage.cutout_state.in_(("ready", "off")),
        )
    )
    await release_transaction(session)
    if body is None:
        return False
    luma = await asyncio.to_thread(luma_of_webp, body)
    await session.execute(
        update(GarmentImage)
        .where(
            GarmentImage.garment_id == garment_id,
            GarmentImage.cutout_luma.is_(None),
            GarmentImage.cutout.is_not(None),
        )
        .values(cutout_luma=UNMEASURABLE_LUMA if luma is None else luma)
    )
    await session.commit()
    return True


@router.get("/jobs/cutouts/{garment_id}/photo", response_model=None)
async def cutout_source_photo(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    """The stored photo, WebP bytes, only while no cutout decision exists
    (409 otherwise): all the job token may read. Never cached."""
    await found_garment(session, garment_id)
    # One statement: the bytes leave Postgres only for an undecided cutout.
    found = (
        await session.execute(
            select(
                GarmentImage.cutout_state,
                case((GarmentImage.cutout_state == "none", GarmentImage.webp)),
            ).where(GarmentImage.garment_id == garment_id)
        )
    ).one_or_none()
    if found is None:
        raise HTTPException(status_code=404, detail="That garment has no photo")
    state, webp = found
    if state != "none":
        raise HTTPException(status_code=409, detail="That garment is already decided")
    return Response(
        content=webp,
        media_type="image/webp",
        headers={"Cache-Control": "no-store"},
    )


def _validated(body: bytes, width: int, height: int) -> float | None:
    """Checks a ready (or rejected-with-bytes) body; returns its luma (None
    when nothing is opaque)."""
    if not body:
        raise unprocessable("A ready cutout needs a body")
    if len(body) > MAX_CUTOUT_BYTES:
        raise unprocessable("The cutout is over 2 MB")
    try:
        with Image.open(io.BytesIO(body)) as cut:
            # Header checks first: a refused image is never decoded.
            if cut.format != "WEBP":
                raise unprocessable("The cutout must be a WebP")
            if "A" not in cut.getbands():
                raise unprocessable("The cutout has no alpha channel")
            if cut.size != (width, height):
                raise unprocessable("The cutout is not the photo's size")
            cut.load()
            return luma_of_image(cut)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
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
    takes an optional body, validated the same way and kept (with its luma)
    for the preview, and does not move `updated_at`."""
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
        image.cutout_luma = _validated(body, image.width, image.height)
        image.cutout = body
        image.cutout_state = "ready"
        closet_product.touch(row)
    else:
        if body:
            # A gate failure keeps its bytes for `?variant=preview` (#1253);
            # `updated_at` stays, since no served image changes.
            image.cutout_luma = _validated(body, image.width, image.height)
            image.cutout = body
        image.cutout_state = "rejected"
    await session.commit()
    return {"cutout_state": image.cutout_state}
