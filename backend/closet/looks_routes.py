"""Saved looks: list, read, save, edit and delete (#835, epic #808).

A look is a named outfit the owner keeps (`Look`, `LookGarment`, migration
0044). Design: docs/planning/2026-12-10-closet-looks-design.md (D1). Applying
one to a day lives in `closet/today/plans.py`, beside `swap_plan`, because it
needs that factory's lock and tile builders.

Admin only, like the rest of `/api/closet`. Reads take a constant number of
statements: the looks, then their garments with the photo flag, then the wash
check for all of them (`derived_dirty`: one profile read, one grouped count).
`PATCH` and `DELETE` read the look `FOR UPDATE`; a garment deleted while a
write is in flight is a 422 at commit, not a 500.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable, Sequence
from collections.abc import Set as AbstractSet
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import delete, exists, nulls_last, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from closet import rank as closet_rank
from closet.domain import CORE_SLOTS, OCCASIONS, SLOT_ORDER
from closet.looks_schemas import LookGarmentIn, LookIn, LookOut, LookPatch
from closet.wardrobe.garment_out import _image_url, cutout_luma_of, photo_state
from closet.wardrobe.wash import derived_dirty
from core.auth import require_admin
from core.deps import get_session
from models import (
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
    Look,
    LookGarment,
)

MAX_NAME = 80
MAX_NOTE = 500
NO_SUCH_LOOK = "No such look"
GONE = "A piece of that look is gone"


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


# --- validation ------------------------------------------------------------------


def clean_name(value: str | None) -> str:
    if value is None:
        raise _unprocessable("A look needs a name")
    name = value.strip()
    if not name or len(name) > MAX_NAME:
        raise _unprocessable(f"A look's name is 1 to {MAX_NAME} characters")
    return name


def clean_occasion(value: str | None) -> str | None:
    if value is not None and value not in OCCASIONS:
        raise _unprocessable(f"The occasion is one of {', '.join(OCCASIONS)}")
    return value


def clean_note(value: str | None) -> str | None:
    note = (value or "").strip()
    if len(note) > MAX_NOTE:
        raise _unprocessable(f"A look's note is at most {MAX_NOTE} characters")
    return note or None


async def load_garments(
    session: AsyncSession, ids: Iterable[uuid.UUID]
) -> list[Garment]:
    """The garments `ids`, read `FOR SHARE` in id order: a concurrent hard
    delete or category change waits for this commit (or is seen), so a write
    never deadlocks with it or lets a slot drift."""
    wanted = list(ids)
    if not wanted:
        return []
    return list(
        await session.scalars(
            select(Garment)
            .where(Garment.id.in_(wanted))
            .order_by(Garment.id)
            .with_for_update(read=True)
        )
    )


def _parse_pick(entry: LookGarmentIn) -> tuple[GarmentCategory, uuid.UUID]:
    if entry.slot is None:
        raise _unprocessable("A piece of a look needs a slot")
    try:
        slot = GarmentCategory(entry.slot)
    except ValueError:
        raise _unprocessable(f"Unknown slot: {entry.slot}") from None
    try:
        return slot, uuid.UUID(entry.id or "")
    except ValueError:
        raise _unprocessable(f"The {slot.value} has no valid id") from None


async def check_garments(
    session: AsyncSession, picked: Sequence[LookGarmentIn] | None
) -> dict[GarmentCategory, uuid.UUID]:
    """The slot -> garment id map for `picked`, or a 422: a known slot and a
    valid id for each, one piece per slot, the core slots present, every
    garment real and in the category of its slot. Any status is saved: a look
    may hold a packed piece, and it is the apply that refuses it."""
    slots: dict[GarmentCategory, uuid.UUID] = {}
    for entry in picked or []:
        slot, garment_id = _parse_pick(entry)
        if slot in slots:
            raise _unprocessable(f"A look has one piece per slot: {slot.value}")
        slots[slot] = garment_id
    for slot_name in CORE_SLOTS:
        if GarmentCategory(slot_name) not in slots:
            raise _unprocessable(f"A look needs a {slot_name}")
    rows = {row.id: row for row in await load_garments(session, slots.values())}
    for slot, garment_id in slots.items():
        row = rows.get(garment_id)
        if row is None:
            raise _unprocessable(f"The {slot.value} is not in the closet")
        if row.category != slot:
            raise _unprocessable(f"The {slot.value} is not a {slot.value}")
    return slots


# --- read --------------------------------------------------------------------------


async def read_looks(
    session: AsyncSession, look_ids: Sequence[uuid.UUID] | None = None
) -> list[dict[str, Any]]:
    """The `LookOut` bodies, in list order (last applied first, then newest),
    for `look_ids` or every look."""
    query = select(Look).order_by(
        nulls_last(Look.last_applied_on.desc()), Look.created_at.desc(), Look.id
    )
    if look_ids is not None:
        query = query.where(Look.id.in_(look_ids))
    looks = list(await session.scalars(query))
    if not looks:
        return []
    has_photo = exists().where(GarmentImage.garment_id == Garment.id)
    cutout = (
        select(GarmentImage.cutout_state)
        .where(GarmentImage.garment_id == Garment.id)
        .scalar_subquery()
    )
    luma = (
        select(GarmentImage.cutout_luma)
        .where(GarmentImage.garment_id == Garment.id)
        .scalar_subquery()
    )
    rows = (
        await session.execute(
            select(
                LookGarment.look_id,
                LookGarment.slot,
                Garment,
                has_photo,
                cutout,
                luma,
            )
            .join(Garment, Garment.id == LookGarment.garment_id)
            .where(LookGarment.look_id.in_([look.id for look in looks]))
        )
    ).all()
    dirty = await derived_dirty(session, {row[2].id: row[2] for row in rows}.values())
    by_look: dict[uuid.UUID, list[tuple[GarmentCategory, dict[str, Any]]]] = (
        defaultdict(list)
    )
    for look_id, slot, garment, photo, cutout_state, measured in rows:
        by_look[look_id].append(
            (
                slot,
                {
                    "slot": slot,
                    "id": garment.id,
                    "name": garment.name,
                    "status": garment.status,
                    "image": _image_url(garment, bool(photo), cutout_state or "none"),
                    "cutout_luma": cutout_luma_of(photo_state(cutout_state, measured))
                    if photo
                    else None,
                    "primary_hex": garment.primary_hex,
                    "available": garment.status == GarmentStatus.ACTIVE
                    and garment.category == slot,
                    "in_wash": garment.in_hamper_since is not None
                    or garment.id in dirty,
                },
            )
        )
    order = {slot: index for index, slot in enumerate(SLOT_ORDER)}
    out = []
    for look in looks:
        pieces = [
            p for _, p in sorted(by_look[look.id], key=lambda s: order[s[0].value])
        ]
        present = {p["slot"].value for p in pieces}
        out.append(
            {
                "id": look.id,
                "name": look.name,
                "occasion": look.occasion,
                "bike": look.bike,
                "note": look.note,
                "created_at": look.created_at,
                "last_applied_on": look.last_applied_on,
                "garments": pieces,
                "available": all(p["available"] for p in pieces)
                and all(slot in present for slot in CORE_SLOTS),
            }
        )
    return out


async def liked_looks(
    session: AsyncSession,
    occasion: str,
    excluded: AbstractSet[str] = frozenset(),
    cap: int = closet_rank.LOOKS_CAP,
) -> list[list[str]]:
    """The saved looks for the ranking prompt (#837, design D4): the garment
    names of at most `cap` looks tagged with `occasion`, last applied first
    (never-applied after, then newest saved). A look is left out whole, and does
    not use up the cap, when a piece is not active, left its slot's category, or
    is in `excluded` (ids turned down for the day, and the tops reserved for later
    pinned days; the caller drops a locked piece), or when it has no pieces.
    Names are in slot order. Two statements; no model call."""
    looks = list(
        await session.scalars(
            select(Look)
            .where(Look.occasion == occasion)
            .order_by(
                nulls_last(Look.last_applied_on.desc()),
                Look.created_at.desc(),
                Look.id,
            )
        )
    )
    if not looks:
        return []
    rows = (
        await session.execute(
            select(LookGarment.look_id, LookGarment.slot, Garment)
            .join(Garment, Garment.id == LookGarment.garment_id)
            .where(LookGarment.look_id.in_([look.id for look in looks]))
        )
    ).all()
    by_look: dict[uuid.UUID, list[tuple[GarmentCategory, str]]] = defaultdict(list)
    usable: dict[uuid.UUID, bool] = defaultdict(lambda: True)
    for look_id, slot, garment in rows:
        if (
            garment.status != GarmentStatus.ACTIVE
            or garment.category != slot
            or str(garment.id) in excluded
        ):
            usable[look_id] = False
        by_look[look_id].append((slot, garment.name or f"unnamed {slot.value}"))
    order = {slot: index for index, slot in enumerate(SLOT_ORDER)}
    liked: list[list[str]] = []
    for look in looks:
        if len(liked) == cap:
            break
        if by_look[look.id] and usable[look.id]:
            pieces = sorted(by_look[look.id], key=lambda s: order[s[0].value])
            liked.append([name for _, name in pieces])
    return liked


# --- router ------------------------------------------------------------------------


router = APIRouter(
    prefix="/api/closet",
    tags=["closet"],
    dependencies=[Depends(require_admin)],
)


async def locked(session: AsyncSession, look_id: uuid.UUID) -> Look:
    look = await session.scalar(
        select(Look)
        .where(Look.id == look_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if look is None:
        raise HTTPException(status_code=404, detail=NO_SUCH_LOOK)
    return look


async def commit(session: AsyncSession) -> None:
    """Commit, or a 422 when a garment went between the check and now (the
    foreign key refused the slot)."""
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise _unprocessable(GONE) from None


@router.get("/looks", response_model=list[LookOut])
async def list_looks(
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    return await read_looks(session)


@router.get("/looks/{look_id}", response_model=LookOut)
async def get_look(
    look_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    found = await read_looks(session, [look_id])
    if not found:
        raise HTTPException(status_code=404, detail=NO_SUCH_LOOK)
    return found[0]


@router.post("/looks", response_model=LookOut, status_code=201)
async def create_look(
    fields: LookIn, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    look = Look(
        id=uuid.uuid4(),
        name=clean_name(fields.name),
        occasion=clean_occasion(fields.occasion),
        bike=bool(fields.bike),
        note=clean_note(fields.note),
    )
    slots = await check_garments(session, fields.garments)
    session.add(look)
    await session.flush()
    session.add_all(
        LookGarment(look_id=look.id, slot=slot, garment_id=garment_id)
        for slot, garment_id in slots.items()
    )
    await commit(session)
    return (await read_looks(session, [look.id]))[0]


@router.patch("/looks/{look_id}", response_model=LookOut)
async def patch_look(
    look_id: uuid.UUID,
    fields: LookPatch,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    given = fields.model_fields_set
    for required in ("name", "bike", "garments"):
        if required in given and getattr(fields, required) is None:
            raise _unprocessable(f"A look's {required} cannot be cleared")
    look = await locked(session, look_id)
    if "name" in given:
        look.name = clean_name(fields.name)
    if "occasion" in given:
        look.occasion = clean_occasion(fields.occasion)
    if "bike" in given and fields.bike is not None:
        look.bike = fields.bike
    if "note" in given:
        look.note = clean_note(fields.note)
    if "garments" in given and fields.garments is not None:
        slots = await check_garments(session, fields.garments)
        await session.execute(delete(LookGarment).where(LookGarment.look_id == look.id))
        session.add_all(
            LookGarment(look_id=look.id, slot=slot, garment_id=garment_id)
            for slot, garment_id in slots.items()
        )
    await commit(session)
    return (await read_looks(session, [look_id]))[0]


@router.delete("/looks/{look_id}", status_code=204, response_model=None)
async def delete_look(
    look_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    look = await locked(session, look_id)
    await session.delete(look)
    await session.commit()
    return Response(status_code=204)
