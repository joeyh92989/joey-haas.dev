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
from sqlalchemy import func, select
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
    """Every public list with its shown count and up to COVER_LIMIT covers, in
    one query that reads only each shown item's position and cover (never the
    whole `Item`, whose `source_metadata` is the heavy column). A list with no
    shown entry still comes back, once, with a NULL position."""
    entries = (
        select(
            ShelfListEntry.list_id,
            ShelfListEntry.position,
            Item.cover_url,
        )
        .join(Item, Item.id == ShelfListEntry.item_id)
        .where(Item.is_public.is_(True))
        .subquery()
    )
    rows = await session.execute(
        select(
            ShelfList.id,
            ShelfList.slug,
            ShelfList.title,
            ShelfList.description,
            entries.c.position,
            entries.c.cover_url,
        )
        .outerjoin(entries, entries.c.list_id == ShelfList.id)
        .where(ShelfList.is_public.is_(True))
        .order_by(
            ShelfList.created_at, ShelfList.title, ShelfList.id, entries.c.position
        )
    )
    out: dict[uuid.UUID, PublicListRow] = {}
    for list_id, slug, title, description, position, cover_url in rows:
        row = out.setdefault(
            list_id,
            PublicListRow(
                slug=slug, title=title, description=description, count=0, covers=[]
            ),
        )
        if position is None:
            continue
        row.count += 1
        if cover_url and len(row.covers) < COVER_LIMIT:
            row.covers.append(cover_url)
    return list(out.values())


async def lists_of_item(session: AsyncSession, item: Item) -> list[PublicItemList]:
    """The public lists a (public) item is in, with its renumbered place.

    One query: each member list's shown entries are numbered and counted in
    SQL (a window over the public items only, as `shown_entries` renumbers),
    then cut down to this item's own row.
    """
    members = select(ShelfListEntry.list_id).where(ShelfListEntry.item_id == item.id)
    shown = (
        select(
            ShelfListEntry.list_id,
            ShelfListEntry.item_id,
            ShelfListEntry.note,
            func.row_number()
            .over(partition_by=ShelfListEntry.list_id, order_by=ShelfListEntry.position)
            .label("position"),
            func.count().over(partition_by=ShelfListEntry.list_id).label("count"),
        )
        .join(Item, Item.id == ShelfListEntry.item_id)
        .where(ShelfListEntry.list_id.in_(members), Item.is_public.is_(True))
        .subquery()
    )
    rows = await session.execute(
        select(
            ShelfList.slug,
            ShelfList.title,
            shown.c.position,
            shown.c.count,
            shown.c.note,
        )
        .join(shown, shown.c.list_id == ShelfList.id)
        .where(ShelfList.is_public.is_(True), shown.c.item_id == item.id)
        .order_by(ShelfList.created_at, ShelfList.title)
    )
    return [
        PublicItemList(
            slug=slug, title=title, position=position, count=count, entry_note=note
        )
        for slug, title, position, count, note in rows
    ]
