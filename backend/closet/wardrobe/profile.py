"""The profile routes and the jobs' status: GET and PATCH /profile, GET /status."""

from __future__ import annotations

from typing import Any

from fastapi import (
    Depends,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import (
    JobStatusOut,
    ProfileOut,
)
from closet.wardrobe.base import RANK_IMAGES_KEY, STATUS_KEYS
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.profile_rules import (
    apply_profile_fields,
    load_profile,
    profile_page,
    rank_images_enabled,
)
from closet.wardrobe.schemas import ProfileFields
from closet.wardrobe.validation import unprocessable
from core.deps import put_setting
from models import (
    ClosetProfile,
    ClosetSetting,
)

router = new_router()


@router.get("/profile", response_model=ProfileOut)
async def get_profile(
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    return profile_page(
        await load_profile(session),
        rank_images=rank_images_enabled(
            await session.get(ClosetSetting, RANK_IMAGES_KEY)
        ),
    )


@router.patch("/profile", response_model=ProfileOut)
async def patch_profile(
    fields: ProfileFields, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """Saves the fields given; the row is created on the first save."""
    row = await load_profile(session)
    if row is None:
        row = ClosetProfile(id=1)
        session.add(row)
    apply_profile_fields(row, fields)
    if "rank_images" in fields.model_fields_set:
        if not isinstance(fields.rank_images, bool):
            raise unprocessable("Photo ranking is on or off")
        value = {"enabled": fields.rank_images}
        await put_setting(session, ClosetSetting, RANK_IMAGES_KEY, value)
    await session.commit()
    await session.refresh(row)
    return profile_page(
        row,
        rank_images=rank_images_enabled(
            await session.get(ClosetSetting, RANK_IMAGES_KEY)
        ),
    )


@router.get("/status", response_model=JobStatusOut)
async def job_status(
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """The jobs' last run summaries, null for a job that has not run."""
    rows = await session.scalars(
        select(ClosetSetting).where(ClosetSetting.key.in_(STATUS_KEYS))
    )
    found = {row.key: row.value for row in rows}
    return {key: found.get(key) for key in STATUS_KEYS}
