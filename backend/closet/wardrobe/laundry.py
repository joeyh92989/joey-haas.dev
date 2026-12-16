"""The laundry routes (#830): the hamper, doing the laundry and undoing it."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import (
    Depends,
    HTTPException,
)
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import (
    GarmentOut,
    LaundryOut,
    LaundryUndoIn,
    LaundryUndoOut,
)
from closet.wardrobe.base import (
    LAUNDRY_LOCK,
    LAUNDRY_STATUSES,
    LAUNDRY_UNDO_KEY,
    NOTHING_TO_UNDO,
)
from closet.wardrobe.deps import get_session, new_router
from closet.wardrobe.garment_out import one_out
from closet.wardrobe.wash import derived_dirty
from core.clocks import owner_today
from core.deps import put_setting
from models import (
    ClosetSetting,
    Garment,
)

router = new_router()


# --- laundry (#830) -----------------------------------------------------


async def _locked_garment(session: AsyncSession, garment_id: uuid.UUID) -> Garment:
    row = await session.scalar(
        select(Garment)
        .where(Garment.id == garment_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="No such garment")
    return row


@router.post("/garments/{garment_id}/hamper", response_model=GarmentOut)
async def put_in_hamper(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> GarmentOut:
    """Put the piece in the hamper; one already there keeps its time."""
    row = await _locked_garment(session, garment_id)
    if row.status not in LAUNDRY_STATUSES:
        raise HTTPException(
            status_code=409, detail="Only a piece in the closet has laundry"
        )
    if row.in_hamper_since is None:
        row.in_hamper_since = datetime.now(UTC)
    await session.commit()
    await session.refresh(row)
    return await one_out(session, row)


@router.delete("/garments/{garment_id}/hamper", response_model=GarmentOut)
async def take_out_of_hamper(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> GarmentOut:
    """Take the piece out of the hamper (clean already is fine). A piece
    that reads dirty from its wears (#832) is washed too: `last_washed_on`
    becomes today, or it would read dirty again at once."""
    row = await _locked_garment(session, garment_id)
    if row.id in await derived_dirty(session, [row]):
        row.last_washed_on = owner_today()
    row.in_hamper_since = None
    await session.commit()
    await session.refresh(row)
    return await one_out(session, row)


@router.post("/laundry", response_model=LaundryOut)
async def do_laundry(
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Wash everything in the hamper: clear it, stamp today, and store what
    it was so `POST /laundry/undo` can put it back."""
    await session.execute(select(func.pg_advisory_xact_lock(LAUNDRY_LOCK)))
    # Pieces that read dirty from their wears (#832) are found first, then
    # every piece to wash is locked by id and the test is run again on the
    # locked rows, so a concurrent DELETE /hamper cannot be washed twice.
    candidates = (
        await session.scalars(
            select(Garment).where(Garment.status.in_(LAUNDRY_STATUSES))
        )
    ).all()
    found = await derived_dirty(session, candidates)
    wanted = [
        row.id
        for row in candidates
        if row.in_hamper_since is not None or row.id in found
    ]
    rows = (
        (
            await session.scalars(
                select(Garment)
                .where(
                    Garment.id.in_(wanted),
                    Garment.status.in_(LAUNDRY_STATUSES),
                )
                .order_by(Garment.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        if wanted
        else []
    )
    still = await derived_dirty(session, rows)
    rows = [r for r in rows if r.in_hamper_since is not None or r.id in still]
    day = owner_today()
    token = uuid.uuid4().hex
    if rows:
        pieces = {
            str(row.id): {
                # null for a piece that read dirty from its wears
                "in_hamper_since": (
                    row.in_hamper_since.isoformat() if row.in_hamper_since else None
                ),
                "last_washed_on": (
                    row.last_washed_on.isoformat() if row.last_washed_on else None
                ),
            }
            for row in rows
        }
        value = {"token": token, "washed_on": day.isoformat(), "pieces": pieces}
        await put_setting(session, ClosetSetting, LAUNDRY_UNDO_KEY, value)
        for row in rows:
            row.in_hamper_since = None
            row.last_washed_on = day
    # An empty run stores nothing and offers no Undo: handing back the
    # earlier run's token would let its Undo be spent from here.
    await session.commit()
    return {
        "ids": [row.id for row in rows],
        "washed_on": day,
        "token": token if rows else None,
    }


@router.post("/laundry/undo", response_model=LaundryUndoOut)
async def undo_laundry(
    body: LaundryUndoIn, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """Put back the pieces of the last laundry run named in `ids`, except
    those put in the hamper or washed again since."""
    await session.execute(select(func.pg_advisory_xact_lock(LAUNDRY_LOCK)))
    saved_row = await session.scalar(
        select(ClosetSetting)
        .where(ClosetSetting.key == LAUNDRY_UNDO_KEY)
        .execution_options(populate_existing=True)
    )
    if saved_row is None or saved_row.value.get("token") != body.token:
        raise HTTPException(status_code=409, detail=NOTHING_TO_UNDO)
    washed_on = date.fromisoformat(saved_row.value["washed_on"])
    pieces: dict[str, dict[str, Any]] = saved_row.value["pieces"]
    wanted = [i for i in dict.fromkeys(body.ids) if str(i) in pieces]
    rows = (
        (
            await session.scalars(
                select(Garment)
                .where(Garment.id.in_(wanted))
                .order_by(Garment.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        if wanted
        else []
    )
    restored: list[uuid.UUID] = []
    skipped = len(wanted) - len(rows)  # a piece deleted since
    for row in rows:
        if row.in_hamper_since is not None or row.last_washed_on != washed_on:
            skipped += 1
            continue
        before = pieces[str(row.id)]
        row.in_hamper_since = (
            datetime.fromisoformat(before["in_hamper_since"])
            if before["in_hamper_since"]
            else None
        )
        row.last_washed_on = (
            date.fromisoformat(before["last_washed_on"])
            if before["last_washed_on"]
            else None
        )
        restored.append(row.id)
    await session.delete(saved_row)
    await session.commit()
    return {"restored": restored, "skipped": skipped}
