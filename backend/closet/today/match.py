"""Match this: `POST /match` plans around one photo, `POST /garments/from-match` saves
it as owned.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from closet import tag as closet_tag
from closet.images import ClosetImageError, make_thumbnail, read_capped
from closet.schemas import GarmentOut, TodayOut
from closet.today.base import _unprocessable
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.facts import answer
from closet.today.plan import _occasion, make_plan
from closet.today.reading import _transient, effective, load_override
from closet.wardrobe.garment_out import garment_out
from closet.wardrobe.profile_rules import load_profile, profile_out
from db import release_transaction
from importer import ACCEPTED_MEDIA_TYPES
from llm import Image, LLMError
from models import (
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
    GarmentTagSource,
)
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

router = new_router()


async def _thumbnail(photo: UploadFile):
    if photo.content_type not in ACCEPTED_MEDIA_TYPES:
        raise HTTPException(
            status_code=415,
            detail=(
                f"{photo.filename or 'file'} is {photo.content_type}; "
                "upload a JPEG, PNG, WebP, or HEIC image"
            ),
        )
    try:
        data = await asyncio.to_thread(read_capped, photo.file, photo.size)
        return await asyncio.to_thread(make_thumbnail, data)
    except ClosetImageError as error:
        too_large = "too large" in str(error)
        raise HTTPException(
            status_code=413 if too_large else 422, detail=str(error)
        ) from error
    finally:
        await photo.close()


@router.post("/match", response_model=TodayOut)
async def match(
    photo: UploadFile = File(),
    occasion: str | None = Form(default=None),
    bike: bool | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Match this, from a photo: one call tags it, a second plans
    around it as a garment not owned. Nothing is written."""
    day = deps.today()
    default_occasion, default_bike = effective(
        profile_out(await load_profile(session)),
        await load_override(session, day),
        day,
    )
    occasion = _occasion(occasion, default_occasion)
    bike = default_bike if bike is None else bike
    thumbnail = await _thumbnail(photo)
    if deps.provider_factory is None:
        raise HTTPException(status_code=503, detail="No model is configured")
    # The reads are done; a slow model call holds no transaction (#645).
    # `make_plan` below reads afresh and the answer is not stored here.
    await release_transaction(session)
    try:
        provider = deps.provider_factory()
        payload = await provider.complete_json(
            closet_tag.build_prompt(1),
            closet_tag.TAG_SCHEMA,
            images=[Image("image/webp", thumbnail.webp)],
        )
        attributes = closet_tag.validate(payload, 1)[0].attributes
    except LLMError as error:
        logger.warning("closet match tag failed: %s", error)
        raise HTTPException(
            status_code=502, detail=_failure_note(str(error))
        ) from error
    except closet_tag.TagBatchError as error:
        raise HTTPException(
            status_code=502, detail="The model couldn’t tell what the photo shows"
        ) from error
    plan = await make_plan(
        deps, session, day, occasion, bike, extra=_transient(attributes)
    )
    plan["match"] = attributes
    return await answer(session, day, plan, True, queued=False)


@router.post("/garments/from-match", status_code=201, response_model=GarmentOut)
async def save_match(
    photo: UploadFile = File(),
    attributes: str = Form(),
    session: AsyncSession = Depends(get_session),
) -> GarmentOut:
    """Save as owned: the matched photo and its tags as an active
    garment, the model's tags kept as they were."""
    try:
        values = closet_tag.clean_attributes(json.loads(attributes))
    except (ValueError, closet_tag.TagBatchError) as error:
        raise _unprocessable(
            f"The garment's details are not usable: {error}"
        ) from error
    thumbnail = await _thumbnail(photo)
    values["category"] = GarmentCategory(values["category"])
    row = Garment(
        **values,
        status=GarmentStatus.ACTIVE,
        tag_source=GarmentTagSource.MODEL,
        tag_scale=closet_tag.SCALE_VERSION,
        tag_attempts=0,
    )
    session.add(row)
    await session.flush()
    session.add(
        GarmentImage(
            garment_id=row.id,
            webp=thumbnail.webp,
            width=thumbnail.width,
            height=thumbnail.height,
        )
    )
    await session.commit()
    await session.refresh(row)
    return garment_out(row, has_image=True)
