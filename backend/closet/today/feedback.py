"""Feedback routes: `POST /feedback`, `DELETE /feedback/{id}` and `GET /feedback`."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

from fastapi import Depends, HTTPException, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from closet.schemas import FeedbackListOut, FeedbackOut
from closet.today.base import FEEDBACK_DAYS_AHEAD, _unprocessable
from closet.today.deps import TodayDeps, get_deps, get_session, new_router
from closet.today.reading import feedback_in_force
from closet.today.schemas import FeedbackIn
from closet.wardrobe.base import OCCASIONS
from db import rowcount
from models import Garment, GarmentFeedback, GarmentFeedbackKind, GarmentStatus

router = new_router()


def _feedback_out(row: GarmentFeedback) -> dict[str, Any]:
    return {
        "id": row.id,
        "garment_id": row.garment_id,
        "kind": row.kind,
        "occasion": row.occasion,
        "day": row.day,
        "created_at": row.created_at,
    }


@router.post("/feedback", response_model=FeedbackOut, status_code=201)
async def add_feedback(
    body: FeedbackIn,
    response: Response,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Turn a piece down (#551): 201 for a new row, 200 for a repeat.
    `never_for_occasion` needs an occasion and holds until removed; the
    other kinds hold for `day` (today unless named), every occasion."""
    if body.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION:
        if body.occasion is None:
            raise _unprocessable("never_for_occasion needs an occasion")
        if body.occasion not in OCCASIONS:
            raise _unprocessable(f"{body.occasion} is not an occasion")
        if body.day is not None:
            raise _unprocessable("never_for_occasion holds until removed")
        occasion, day = body.occasion, None
    else:
        if body.occasion is not None:
            raise _unprocessable(f"{body.kind.value} holds for the day")
        occasion, day = None, body.day or deps.today()
        if (
            not deps.today()
            <= day
            <= deps.today() + timedelta(days=FEEDBACK_DAYS_AHEAD)
        ):
            raise _unprocessable(
                f"day must be today or up to {FEEDBACK_DAYS_AHEAD} days ahead"
            )
    status = await session.scalar(
        select(Garment.status).where(Garment.id == body.garment_id)
    )
    if status != GarmentStatus.ACTIVE:
        raise HTTPException(status_code=404, detail="No such active garment")

    def existing():
        return select(GarmentFeedback).where(
            GarmentFeedback.garment_id == body.garment_id,
            GarmentFeedback.kind == body.kind,
            GarmentFeedback.occasion.is_not_distinct_from(occasion),
            GarmentFeedback.day.is_not_distinct_from(day),
        )

    row = await session.scalar(existing())
    if row is not None:
        response.status_code = 200
        return _feedback_out(row)
    row = GarmentFeedback(
        garment_id=body.garment_id, kind=body.kind, occasion=occasion, day=day
    )
    session.add(row)
    try:
        await session.commit()
    except IntegrityError:  # a concurrent identical add won the race
        await session.rollback()
        row = await session.scalar(existing())
        if row is None:  # the garment went meanwhile
            raise HTTPException(
                status_code=404, detail="No such active garment"
            ) from None
        response.status_code = 200
    return _feedback_out(row)


# 204: no body, so no model.
@router.delete("/feedback/{feedback_id}", status_code=204, response_model=None)
async def remove_feedback(
    feedback_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    removed = await session.execute(
        delete(GarmentFeedback).where(GarmentFeedback.id == feedback_id)
    )
    await session.commit()
    if rowcount(removed) == 0:
        raise HTTPException(status_code=404, detail="No such feedback")
    return Response(status_code=204)


@router.get("/feedback", response_model=FeedbackListOut)
async def list_feedback(
    day: date | None = None,
    session: AsyncSession = Depends(get_session),
    deps: TodayDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The rows in force on `day` (today by default): that day's rows and
    every `never_for_occasion`."""
    when = day or deps.today()
    rows = await feedback_in_force(session, when)
    pieces = {}
    if rows:
        found = await session.execute(
            select(
                Garment.id,
                Garment.category,
                Garment.primary_color,
                Garment.primary_hex,
            ).where(Garment.id.in_({r.garment_id for r, _ in rows}))
        )
        pieces = {
            gid: (category, colour, hexcode)
            for gid, category, colour, hexcode in found.all()
        }
    out = []
    for row, label in rows:
        category, colour, hexcode = pieces[row.garment_id]
        out.append(
            {
                **_feedback_out(row),
                "name": label,
                "slot": category.value if category else None,
                "primary_color": colour,
                "primary_hex": hexcode,
            }
        )
    return {"day": when, "feedback": out}
