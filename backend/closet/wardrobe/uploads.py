"""Photo uploads: the media-type check, the photo refusal, the off-loop conversion
and the untagged garment a photo creates. No route.
"""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Any

from fastapi import (
    HTTPException,
    UploadFile,
)
from sqlalchemy.ext.asyncio import AsyncSession

from closet.images import (
    ClosetImageError,
    read_capped,
)
from importer import ACCEPTED_MEDIA_TYPES
from models import (
    Garment,
    GarmentImage,
    GarmentStatus,
)


def check_media_type(upload: UploadFile) -> None:
    """Refuse (415) a file that is not an image the photo pipeline reads."""
    if upload.content_type not in ACCEPTED_MEDIA_TYPES:
        raise HTTPException(
            status_code=415,
            detail=(
                f"{upload.filename or 'file'} is {upload.content_type}; "
                "upload JPEG, PNG, WebP, or HEIC images"
            ),
        )


def photo_refusal(name: str, error: ClosetImageError) -> HTTPException:
    """413 for a photo over the size cap, 422 for one that cannot be read."""
    too_large = "too large" in str(error)
    return HTTPException(
        status_code=413 if too_large else 422, detail=f"{name}: {error}"
    )


async def convert_upload(upload: UploadFile, *converters: Any) -> list[Any]:
    """Read one upload under the size cap and run each converter on its bytes.

    Converters run off the event loop, one after another, so a decoded
    12 MP photo is held once. A failure names the file; the upload is
    closed either way."""
    name = upload.filename or "A photo"
    try:
        data = await asyncio.to_thread(read_capped, upload.file, upload.size)
        return [await asyncio.to_thread(convert, data) for convert in converters]
    except ClosetImageError as error:
        raise photo_refusal(name, error) from error
    finally:
        await upload.close()


async def add_garment_photo(
    session: AsyncSession, thumbnail: Any, created_at: datetime
) -> Garment:
    """An untagged garment and its stored thumbnail (flushed, not committed)."""
    row = Garment(
        status=GarmentStatus.UNTAGGED,
        seasons=[],
        tag_attempts=0,
        created_at=created_at,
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
    return row
