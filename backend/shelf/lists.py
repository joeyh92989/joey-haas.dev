"""The shelf lists' admin routes: list CRUD and ordered entries (migration 0036).

A list is private until `is_public`. `PUT /{id}/entries` replaces the whole
ordered set in one transaction, so a reorder never meets the unique
(list_id, position) rule half-written. The public reads are in
public/lists.py; the entry note is published there as `entry_note`.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

import item_slugs
from core.auth import require_admin
from core.deps import get_session, state_of
from models import Item, ItemStatus, ItemType, OwnedFormat, ShelfList, ShelfListEntry

MAX_NOTE = 200
MAX_TITLE = 200
MAX_DESCRIPTION = 1000
MAX_ENTRIES = 500


def _trim(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


class ListIn(BaseModel):
    title: str = Field(min_length=1, max_length=MAX_TITLE)
    slug: str | None = Field(default=None, max_length=item_slugs.MAX_LENGTH)
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION)
    is_public: bool = False

    @field_validator("title", mode="before")
    @classmethod
    def _title(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("slug", "description", mode="before")
    @classmethod
    def _optional(cls, value: object) -> object:
        return _trim(value)


class ListPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=MAX_TITLE)
    slug: str | None = Field(
        default=None, min_length=1, max_length=item_slugs.MAX_LENGTH
    )
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION)
    is_public: bool | None = None

    @field_validator("title", "slug", mode="before")
    @classmethod
    def _text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("description", mode="before")
    @classmethod
    def _optional(cls, value: object) -> object:
        return _trim(value)


class EntryIn(BaseModel):
    item_id: uuid.UUID
    note: str | None = Field(default=None, max_length=MAX_NOTE)

    @field_validator("note", mode="before")
    @classmethod
    def _note(cls, value: object) -> object:
        return _trim(value)


class EntriesIn(BaseModel):
    entries: list[EntryIn] = Field(max_length=MAX_ENTRIES)


class EntryOut(BaseModel):
    position: int
    item_id: uuid.UUID
    title: str
    cover_url: str | None
    is_public: bool
    note: str | None


class ListOut(BaseModel):
    id: uuid.UUID
    slug: str
    title: str
    description: str | None
    is_public: bool
    count: int
    created_at: datetime
    updated_at: datetime


class ListDetailOut(ListOut):
    entries: list[EntryOut]


def _check_slug(slug: str) -> str:
    if not item_slugs.SLUG_SHAPE.fullmatch(slug) or item_slugs.is_id(slug):
        raise HTTPException(status_code=422, detail="Slug must be lowercase words")
    return slug


@dataclass
class ListsDeps:
    """What the lists router needs beyond the session factory.

    `on_visibility_change` runs after a commit that changes a list's
    `is_public` or `slug`, or deletes a list, so a cache of public reads
    (the site-stats page names list paths) can drop what it holds.
    """

    on_visibility_change: Callable[[], None] | None = None


router = APIRouter(
    prefix="/api/lists",
    tags=["lists"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> ListsDeps:
    return state_of(request, "lists", "shelf.lists.install(app, ...)")


def install(app: FastAPI, deps: ListsDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.lists = deps
    app.include_router(router)


def _visibility_changed(deps: ListsDeps) -> None:
    if deps.on_visibility_change is not None:
        deps.on_visibility_change()


async def _row(session: AsyncSession, list_id: uuid.UUID) -> ShelfList:
    row = await session.get(ShelfList, list_id)
    if row is None:
        raise HTTPException(status_code=404, detail="List not found")
    return row


async def _counts(session: AsyncSession) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(ShelfListEntry.list_id, func.count()).group_by(ShelfListEntry.list_id)
    )
    return {list_id: count for list_id, count in rows}  # noqa: C416 -- a Result has keys(); dict(rows) would read it as a mapping


def _out(row: ShelfList, count: int) -> ListOut:
    return ListOut(
        id=row.id,
        slug=row.slug,
        title=row.title,
        description=row.description,
        is_public=row.is_public,
        count=count,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def _detail(session: AsyncSession, row: ShelfList) -> ListDetailOut:
    found = await session.execute(
        select(ShelfListEntry, Item)
        .join(Item, Item.id == ShelfListEntry.item_id)
        .where(ShelfListEntry.list_id == row.id)
        .order_by(ShelfListEntry.position)
    )
    entries = [
        EntryOut(
            position=entry.position,
            item_id=item.id,
            title=item.title,
            cover_url=item.cover_url,
            is_public=item.is_public,
            note=entry.note,
        )
        for entry, item in found
    ]
    base = _out(row, len(entries))
    return ListDetailOut(**base.model_dump(), entries=entries)


async def _free_slug(
    session: AsyncSession, base: str, own: uuid.UUID | None = None
) -> str:
    taken = set(
        await session.scalars(
            select(ShelfList.slug).where(
                ShelfList.slug.like(f"{base}%"),
                ShelfList.id != (own or uuid.UUID(int=0)),
            )
        )
    )
    if base not in taken:
        return base
    number = 2
    while f"{base}-{number}" in taken:
        number += 1
    return f"{base}-{number}"


@router.get("", response_model=list[ListOut])
async def list_lists(session: AsyncSession = Depends(get_session)) -> list[ListOut]:
    """Every list, private ones included."""
    counts = await _counts(session)
    rows = await session.scalars(
        select(ShelfList).order_by(ShelfList.created_at, ShelfList.title)
    )
    return [_out(row, counts.get(row.id, 0)) for row in rows]


@router.post("", response_model=ListDetailOut, status_code=201)
async def create_list(
    payload: ListIn, session: AsyncSession = Depends(get_session)
) -> ListDetailOut:
    slug = (
        _check_slug(payload.slug)
        if payload.slug
        else await _free_slug(session, item_slugs.slugify(payload.title, "list"))
    )
    row = ShelfList(
        slug=slug,
        title=payload.title,
        description=payload.description,
        is_public=payload.is_public,
    )
    session.add(row)
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Slug already used") from error
    await session.refresh(row)
    return await _detail(session, row)


@router.get("/{list_id}", response_model=ListDetailOut)
async def get_list(
    list_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> ListDetailOut:
    return await _detail(session, await _row(session, list_id))


@router.patch("/{list_id}", response_model=ListDetailOut)
async def update_list(
    list_id: uuid.UUID,
    payload: ListPatch,
    session: AsyncSession = Depends(get_session),
    deps: ListsDeps = Depends(get_deps),
) -> ListDetailOut:
    row = await _row(session, list_id)
    body = payload.model_dump(exclude_unset=True)
    if body.get("title", "") is None or body.get("is_public", False) is None:
        raise HTTPException(status_code=422, detail="Field cannot be null")
    if body.get("slug") is not None:
        _check_slug(body["slug"])
    for field, value in body.items():
        if field == "slug" and value is None:
            continue
        setattr(row, field, value)
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Slug already used") from error
    if payload.model_fields_set & {"is_public", "slug"}:
        _visibility_changed(deps)
    await session.refresh(row)
    return await _detail(session, row)


@router.delete("/{list_id}", status_code=204, response_model=None)
async def delete_list(
    list_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    deps: ListsDeps = Depends(get_deps),
) -> None:
    row = await _row(session, list_id)
    await session.delete(row)
    await session.commit()
    _visibility_changed(deps)


@router.put("/{list_id}/entries", response_model=ListDetailOut)
async def set_entries(
    list_id: uuid.UUID,
    payload: EntriesIn,
    session: AsyncSession = Depends(get_session),
) -> ListDetailOut:
    """Replaces the list's entries with this order, 1..N, in one
    transaction. An item twice, an unknown item, a non-game or an unplayed
    want is a 422 and leaves the order as it was."""
    # Lock the list row so two saves of one list queue rather than
    # interleave their delete and insert.
    row = await session.get(ShelfList, list_id, with_for_update=True)
    if row is None:
        raise HTTPException(status_code=404, detail="List not found")
    ids = [entry.item_id for entry in payload.entries]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=422, detail="An item is listed twice")
    known = set(
        await session.scalars(
            select(Item.id).where(
                Item.id.in_(ids),
                Item.type == ItemType.GAME,
                # An unplayed want belongs on the Want list, not here.
                or_(
                    Item.owned_format.is_(None),
                    Item.owned_format != OwnedFormat.NONE,
                    Item.status != ItemStatus.BACKLOG,
                ),
            )
        )
    )
    if known != set(ids):
        raise HTTPException(
            status_code=422,
            detail="Unknown item, or not a game that can be listed",
        )
    await session.execute(
        delete(ShelfListEntry).where(ShelfListEntry.list_id == row.id)
    )
    session.add_all(
        ShelfListEntry(
            list_id=row.id, item_id=entry.item_id, position=place, note=entry.note
        )
        for place, entry in enumerate(payload.entries, start=1)
    )
    row.updated_at = func.now()
    await session.commit()
    await session.refresh(row)
    return await _detail(session, row)
