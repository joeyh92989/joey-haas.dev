"""The shelf list routes: GET /lists and /lists/{slug}."""

from __future__ import annotations

from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import (
    Item,
    ShelfList,
)
from public.deps import get_session, new_router
from public.lists import (
    PublicListRow,
    list_rows,
    shown_entries,
)
from public.schemas import PublicListEntry, PublicListOut
from public.shaping import _last_played, _run_dates, _to_public

router = new_router()


@router.get("/lists", response_model=list[PublicListRow])
async def get_public_lists(
    session: AsyncSession = Depends(get_session),
) -> list[PublicListRow]:
    """Public lists with their public count and up to five covers."""
    return await list_rows(session)


@router.get("/lists/{slug}", response_model=PublicListOut)
async def get_public_list(
    slug: str, session: AsyncSession = Depends(get_session)
) -> PublicListOut:
    """One public list, entries renumbered over public items. An unknown
    and a private list both 404."""
    row = await session.scalar(
        select(ShelfList).where(ShelfList.slug == slug, ShelfList.is_public.is_(True))
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Not found")
    entries = (await shown_entries(session, [row.id]))[row.id]
    if not entries:
        return PublicListOut(
            slug=row.slug,
            title=row.title,
            description=row.description,
            entries=[],
        )
    where = Item.id.in_([entry.item.id for entry in entries])
    runs = await _run_dates(session, where)
    played = await _last_played(session, where)
    return PublicListOut(
        slug=row.slug,
        title=row.title,
        description=row.description,
        entries=[
            PublicListEntry(
                position=entry.position,
                entry_note=entry.entry_note,
                item=_to_public(entry.item, runs, played),
            )
            for entry in entries
        ],
    )
