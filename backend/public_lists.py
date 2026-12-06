"""The public reads of shelf lists (migration 0036).

A list is public only when `shelf_lists.is_public`; an entry shows only when
its item is public too. Positions are renumbered 1..N over what is shown, so
a private game in the middle of a list leaves no gap and no hint. The entry
note is published as `entry_note`: smoke's PRIVATE_KEYS matches `note`.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Item, ShelfList, ShelfListEntry

COVER_LIMIT = 5


@dataclass
class ShownEntry:
    position: int
    entry_note: str | None
    item: Item


class PublicListRow(BaseModel):
    slug: str
    title: str
    description: str | None
    count: int
    covers: list[str]


class PublicItemList(BaseModel):
    """A list an item sits in, as its page shows it."""

    slug: str
    title: str
    position: int
    count: int
    entry_note: str | None = None


async def shown_entries(
    session: AsyncSession, list_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[ShownEntry]]:
    """Each list's public entries in order, renumbered from 1."""
    shown: dict[uuid.UUID, list[ShownEntry]] = {list_id: [] for list_id in list_ids}
    if not list_ids:
        return shown
    rows = await session.execute(
        select(ShelfListEntry, Item)
        .join(Item, Item.id == ShelfListEntry.item_id)
        .where(ShelfListEntry.list_id.in_(list_ids), Item.is_public.is_(True))
        .order_by(ShelfListEntry.list_id, ShelfListEntry.position)
    )
    for entry, item in rows:
        entries = shown[entry.list_id]
        entries.append(ShownEntry(len(entries) + 1, entry.note, item))
    return shown


async def public_lists(session: AsyncSession) -> list[ShelfList]:
    result = await session.scalars(
        select(ShelfList)
        .where(ShelfList.is_public.is_(True))
        .order_by(ShelfList.created_at, ShelfList.title)
    )
    return list(result)


async def list_rows(session: AsyncSession) -> list[PublicListRow]:
    lists = await public_lists(session)
    shown = await shown_entries(session, [row.id for row in lists])
    return [
        PublicListRow(
            slug=row.slug,
            title=row.title,
            description=row.description,
            count=len(shown[row.id]),
            covers=[
                entry.item.cover_url for entry in shown[row.id] if entry.item.cover_url
            ][:COVER_LIMIT],
        )
        for row in lists
    ]


async def lists_of_item(session: AsyncSession, item: Item) -> list[PublicItemList]:
    """The public lists a (public) item is in, with its renumbered place."""
    member_of = set(
        await session.scalars(
            select(ShelfListEntry.list_id).where(ShelfListEntry.item_id == item.id)
        )
    )
    lists = [row for row in await public_lists(session) if row.id in member_of]
    shown = await shown_entries(session, [row.id for row in lists])
    out: list[PublicItemList] = []
    for row in lists:
        entries = shown[row.id]
        mine = next((e for e in entries if e.item.id == item.id), None)
        if mine is not None:
            out.append(
                PublicItemList(
                    slug=row.slug,
                    title=row.title,
                    position=mine.position,
                    count=len(entries),
                    entry_note=mine.entry_note,
                )
            )
    return out
