"""One garment: read, create, patch and delete."""

from __future__ import annotations

import uuid

from fastapi import (
    Depends,
    HTTPException,
    Response,
)
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import (
    GarmentOut,
)
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_fields import apply_garment_fields
from closet.wardrobe.garment_out import found_garment, garment_out, one_out
from closet.wardrobe.schemas import GarmentFields
from core.clocks import owner_today
from models import (
    Garment,
    GarmentDecision,
    GarmentOutcome,
    GarmentStatus,
    GarmentTagSource,
)

router = new_router()


@router.get("/garments/{garment_id}", response_model=GarmentOut)
async def get_garment(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> GarmentOut:
    return await one_out(session, await found_garment(session, garment_id))


@router.post("/garments", status_code=201, response_model=GarmentOut)
async def create_garment(
    fields: GarmentFields, session: AsyncSession = Depends(get_session)
) -> GarmentOut:
    """A garment added by hand, without a photo: manual from the start."""
    row = Garment(
        status=GarmentStatus.UNTAGGED,
        seasons=[],
        tag_attempts=0,
        tag_source=GarmentTagSource.MANUAL,
    )
    apply_garment_fields(row, fields)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return garment_out(row, has_image=False)


@router.patch("/garments/{garment_id}", response_model=GarmentOut)
async def patch_garment(
    garment_id: uuid.UUID,
    fields: GarmentFields,
    session: AsyncSession = Depends(get_session),
) -> GarmentOut:
    """A hand save: the fields given, and the garment is manual from now
    on, so the tag queue never takes it again. A `gone` garment brought
    back gets a `kept` decision, so its old sale or donation is over."""
    # Locked, as Review's writes are: the old status read here is the
    # committed one, so two saves cannot both write the `kept` row.
    row = await session.get(Garment, garment_id, with_for_update=True)
    if row is None:
        raise HTTPException(status_code=404, detail="No such garment")
    was_gone = row.status == GarmentStatus.GONE
    apply_garment_fields(row, fields)
    row.tag_source = GarmentTagSource.MANUAL
    if was_gone and row.status != GarmentStatus.GONE:
        session.add(
            GarmentDecision(
                garment_id=row.id,
                outcome=GarmentOutcome.KEPT,
                decided_on=owner_today(),
            )
        )
    await session.commit()
    await session.refresh(row)
    return await one_out(session, row)


# 204: no body, so no model.
@router.delete("/garments/{garment_id}", status_code=204, response_model=None)
async def delete_garment(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    """Deletes the garment, its photo and its wears (the foreign keys
    cascade)."""
    row = await found_garment(session, garment_id)
    await session.delete(row)
    await session.commit()
    return Response(status_code=204)
