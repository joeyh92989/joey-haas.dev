"""The write path every item creator shares: commit_items and its rules."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from fastapi import (
    HTTPException,
)
from sqlalchemy import Text, func, select, text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.expression import any_, literal

import item_slugs
from comics.domain import RangeError
from comics.store import sync_marks
from core.item_helpers import (
    _write_fields,
)
from db import scalar_count
from formats import CopyFieldError
from models import (
    Item,
    ItemType,
)
from shelf import playthroughs as playthroughs
from shelf.schemas import ItemIn
from tags import game_tags
from watch_log import LinkRefused, link_new_items

# The favourites row has room for four covers. A fifth favourite used to be
# saved but never shown, so the cap is enforced here, where every way of
# setting the flag -- the shelf, the edit page, the create form and the photo
# importer -- has to pass through.
FAVORITES_LIMIT = 4
FAVORITES_FULL = f"You already have {FAVORITES_LIMIT} favorites. Remove one first."


# Must match the predicate on ux_items_external in models.py and migration
# 0002. Postgres matches a partial index by its predicate, so these three
# have to stay in step.
EXTERNAL_PRESENT = "external_source IS NOT NULL AND external_id IS NOT NULL"
ALREADY_ON_SHELF = "Already on your shelf"


# Rows per INSERT in commit_items: Postgres caps a statement at 65,535 bound
# parameters, and an items row carries some forty columns.
BULK_CHUNK = 500


class RowRefused(Exception):
    """A row the write rules refuse; `index` is its place in the batch and
    `error` the rule's own words."""

    def __init__(self, index: int, error: Exception):
        super().__init__(str(error))
        self.index = index
        self.error = error


@dataclass(frozen=True)
class CommitResult:
    """What commit_items wrote: the new ids, rows dropped as repeats within
    the batch, and rows already in the collection."""

    created: list[uuid.UUID]
    duplicates: int
    existing: int


async def _require_favorite_slots(session: AsyncSession, adding: int) -> None:
    """Refuses a change that would add favourites past the limit.

    Counts only what the change adds, so unfavouriting, re-saving an
    existing favourite, and rows favourited before the cap existed are
    never refused. Those extras are kept, not trimmed, and block new
    favourites until they are. 409 rather than 422: the request is valid,
    the collection's state is what conflicts with it.

    An application check with no row lock, so two simultaneous requests
    could both pass. With one admin that is not a realistic race, and a
    guarantee would take a trigger and a migration.
    """
    if adding <= 0:
        return
    current = scalar_count(
        await session.scalar(
            select(func.count()).select_from(Item).where(Item.favorite.is_(True))
        )
    )
    if current + adding > FAVORITES_LIMIT:
        raise HTTPException(status_code=409, detail=FAVORITES_FULL)


def _slug_base(values: dict) -> str:
    kind = values["type"].value if hasattr(values["type"], "value") else values["type"]
    return item_slugs.slugify(values.get("title"), str(kind))


async def _existing_slugs(session: AsyncSession, rows: list[dict]) -> set[str]:
    """Every stored slug that shares a base with any row of the batch: one
    query for the whole batch, not one per row."""
    bases = {_slug_base(values) for values in rows}
    if not bases:
        return set()
    patterns = [f"{base}%" for base in sorted(bases)]
    slugs = await session.scalars(
        select(Item.slug).where(Item.slug.like(any_(literal(patterns, ARRAY(Text)))))
    )
    return {slug for slug in slugs if slug is not None}


def _new_slug(values: dict, existing: set[str], used: set[str]) -> str:
    """The slug for one row of the bulk insert, which is a Core INSERT and so
    does not reach models.py's ORM listener. `existing` holds the table's
    slugs that share a base with the batch (`_existing_slugs`); `used` the
    batch's own earlier slugs."""
    slug = item_slugs.unique_slug(
        values.get("title"),
        str(
            values["type"].value if hasattr(values["type"], "value") else values["type"]
        ),
        values["id"],
        lambda candidate: candidate in existing or candidate in used,
    )
    used.add(slug)
    return slug


async def commit_items(
    session: AsyncSession, rows: Sequence[ItemIn], *, today: date
) -> CommitResult:
    """Creates `rows` as items, skipping ones already in the collection (spec
    D8: the one create path `/bulk` and intake's commit share).

    Photographing the same shelf twice is expected behaviour, not a
    mistake, so a duplicate is counted rather than raised.

    Duplicates within the batch are removed here first: ON CONFLICT does
    not deduplicate rows inside a single statement, so two identical rows
    in one INSERT would both be written.

    One refused row refuses the batch (RowRefused, before any write for the
    write rules): this is a review-then-commit step, and a half-imported
    shelf is harder to reason about. Rows go in INSERTs of at most
    BULK_CHUNK, all in the caller's transaction. Does not commit.
    """
    seen: set[tuple[str, str]] = set()
    used_slugs: set[str] = set()
    values_list: list[dict] = []
    index_of: dict[uuid.UUID, int] = {}
    duplicates = 0

    for index, item in enumerate(rows):
        values = item.model_dump()
        try:
            values.update(_write_fields(item.model_dump(exclude_unset=True), None))
        except (CopyFieldError, RangeError) as error:
            raise RowRefused(index, error) from error
        # Every row names tags: a multi-row INSERT fills a missing key with
        # NULL below, and the column is NOT NULL.
        values["tags"] = (
            game_tags(values.get("source_metadata"))
            if values.get("type") == ItemType.GAME
            else []
        )
        source, external_id = values.get("external_source"), values.get("external_id")
        # A manual row has NULL on both and is never a duplicate of
        # another manual row -- the same reason the index is partial.
        if source and external_id:
            key = (source, external_id)
            if key in seen:
                duplicates += 1
                continue
            seen.add(key)
        values["id"] = uuid.uuid4()
        index_of[values["id"]] = index
        values_list.append(values)

    existing_slugs = await _existing_slugs(session, values_list)
    for values in values_list:
        values["slug"] = _new_slug(values, existing_slugs, used_slugs)

    # A multi-row INSERT takes its columns from the first row: a key some
    # rows lack (apply_copy_fields adds `platform` and `format_source`
    # only when their inputs were sent) either fails to compile or is
    # silently dropped from the later rows. Every row gets every key.
    columns = set().union(*values_list) if values_list else set()
    for values in values_list:
        for column in columns:
            values.setdefault(column, None)

    # Checked before the insert and over the whole batch, so a batch that
    # would cross the limit is refused whole. A favourited row that ON
    # CONFLICT would skip as a duplicate still counts: conservative, and
    # the importer never sets the flag anyway.
    await _require_favorite_slots(
        session, sum(1 for values in values_list if values.get("favorite"))
    )

    created: list[uuid.UUID] = []
    for start in range(0, len(values_list), BULK_CHUNK):
        statement = (
            pg_insert(Item)
            .values(values_list[start : start + BULK_CHUNK])
            .on_conflict_do_nothing(
                index_elements=["external_source", "external_id"],
                # The index is partial, so Postgres will not match it unless
                # the predicate is restated here -- without index_where it
                # answers "no unique or exclusion constraint matching the ON
                # CONFLICT specification", which reads like a missing index.
                index_where=text(EXTERNAL_PRESENT),
            )
            .returning(Item.id)
        )
        created.extend((await session.execute(statement)).scalars())
    if created:
        loaded = await session.execute(select(Item).where(Item.id.in_(created)))
        new_items = sorted(loaded.scalars(), key=lambda row: index_of[row.id])
        for new_item in new_items:
            try:
                await playthroughs.seed_rows(session, new_item, today)
            except playthroughs.PlaythroughError as error:
                raise RowRefused(index_of[new_item.id], error) from error
            await sync_marks(session, new_item)
        try:
            await link_new_items(session, new_items, today=today)
        except LinkRefused as refused:
            raise RowRefused(index_of[refused.item_id], refused.error) from refused
    return CommitResult(
        created=created,
        duplicates=duplicates,
        existing=len(values_list) - len(created),
    )
