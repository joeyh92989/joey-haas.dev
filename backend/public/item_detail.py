"""The item detail route: GET /items/{item_id}. Declared after the comic page
routes, as before.
"""

from __future__ import annotations

from datetime import date

from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import VolumeHold, held_ranges
from comics.store import load_holds
from models import (
    ComicVolume,
    Item,
    ItemType,
    PlaySession,
)
from public.comics import (
    owned_volumes_of,
    read_marks_count,
)
from public.deps import get_session, new_router
from public.lists import (
    lists_of_item,
)
from public.schemas import PublicItemDetailOut
from public.shaping import (
    _last_played,
    _resolve_key,
    _run_dates,
    _shelf_number,
    _similar_candidates,
    _to_public_detail,
    similar_in_collection,
)

router = new_router()


# Declared last, after the literal /items and /stats: a typed uuid would
# 422 rather than fall through, but the order keeps that from mattering.
@router.get("/items/{item_id}", response_model=PublicItemDetailOut)
async def get_public_item(
    item_id: str,
    session: AsyncSession = Depends(get_session),
) -> PublicItemDetailOut:
    """One public item with its similar-items strip.

    `item_id` is the item's slug or its UUID (item_slugs.py). Unknown and
    private keys both 404: a 403 would confirm that a private row exists
    at that key.
    """
    item_id = await _resolve_key(session, item_id)  # pyright: ignore[reportAssignmentType]
    if item_id is None:
        raise HTTPException(status_code=404, detail="Not found")
    item = await session.scalar(
        select(Item).where(Item.id == item_id, Item.is_public.is_(True))
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Not found")
    # Only a hit pays for the other public items, which feed the similar
    # strip, and only as the few columns it reads.
    public_items = await _similar_candidates(session, item)
    runs = await _run_dates(session, Item.id == item.id)
    played = await _last_played(session, Item.id == item.id)
    read_marks = None
    owned_volumes: list[ComicVolume] = []
    held: list[dict] = []
    holds: list[VolumeHold] = []
    if item.type == ItemType.COMIC:
        read_marks = await read_marks_count(session, item.id)
        owned_volumes = await owned_volumes_of(session, item.id)
        holds = await load_holds(session, item.id)
        held = held_ranges(holds)
    # Activity is a game's: other types skip the query.
    play_days: list[date] = []
    if item.type == ItemType.GAME:
        play_days = list(
            await session.scalars(
                select(PlaySession.played_on)
                .where(PlaySession.item_id == item.id)
                .distinct()
                .order_by(PlaySession.played_on)
            )
        )
    return _to_public_detail(
        item,
        similar_in_collection(item, public_items),
        runs=runs,
        played=played,
        read_marks=read_marks,
        owned_volumes=owned_volumes,
        held=held,
        holds=holds,
        shelf_number=await _shelf_number(session, item),
        play_days=play_days,
        lists=await lists_of_item(session, item),
    )
