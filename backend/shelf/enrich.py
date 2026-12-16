"""Metadata enrichment: fetching from the sources and writing what came back."""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections import defaultdict
from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.item_helpers import (
    _apply_detail,
    _backfill_platform,
)
from db import release_transaction
from models import (
    Item,
    ItemType,
)
from sources.base import (
    SourceAdapter,
    SourceError,
)
from sources.registry import adapter_for

logger = logging.getLogger(__name__)


# The fields the marks on the issue rows derive from (comics.store.sync_marks).
MARK_FIELDS = frozenset(("issues_owned", "issues_skipped", "read_to"))


# Games per bulk-refresh request: IGDB answers up to 500 rows, and 100 keeps
# one failed request from costing more than a hundred refreshes.
REFRESH_BATCH = 100

# The types a bulk refresh covers, and the source each one's links point at.
# Games go in batches (IGDB's fetch_many); comics and movies one fetch per
# item, since neither Comic Vine nor TMDB has a batched detail call.
BULK_REFRESH_SOURCES = {
    ItemType.GAME: "igdb",
    ItemType.COMIC: "comicvine",
    ItemType.MOVIE: "tmdb",
}


class Link(NamedTuple):
    """What a row pointed at when it was read: the whole link, not just the id
    (#1033). A source or type changed during the unlocked fetch makes the
    fetched record someone else's."""

    type: ItemType
    source: str | None
    external_id: str

    def holds_for(self, row: Item) -> bool:
        return (row.type, row.external_source, row.external_id) == tuple(self)


# What a refresh fetched while no transaction was open: row id -> (the link it
# was fetched for, the source's record).
Fetched = dict[uuid.UUID, tuple[Link, object]]


async def _fetch_in_batches(
    adapter, targets: list[tuple[uuid.UUID, Link]]
) -> tuple[Fetched, int, int]:
    """Games: fetch_many per REFRESH_BATCH; (fetched, skipped, failed)."""
    fetched: Fetched = {}
    skipped = failed = 0
    for start in range(0, len(targets), REFRESH_BATCH):
        batch = targets[start : start + REFRESH_BATCH]
        try:
            details = await adapter.fetch_many([link.external_id for _, link in batch])
        except SourceError as error:
            logger.warning("bulk refresh batch failed: %s", error)
            failed += len(batch)
            continue
        by_id = {detail.external_id: detail for detail in details}
        for row_id, link in batch:
            detail = by_id.get(link.external_id)
            if detail is None:
                skipped += 1
                continue
            fetched[row_id] = (link, detail)
    return fetched, skipped, failed


async def _fetch_one_by_one(
    adapter, targets: list[tuple[uuid.UUID, Link]]
) -> tuple[Fetched, int, int]:
    """Comics and movies: one fetch each; a failed fetch is one failure."""
    fetched: Fetched = {}
    failed = 0
    for row_id, link in targets:
        try:
            fetched[row_id] = (link, await adapter.fetch(link.external_id))
        except SourceError as error:
            logger.warning("bulk refresh of %s failed: %s", row_id, error)
            failed += 1
    return fetched, 0, failed


async def _write_fetched(
    session: AsyncSession, fetched: Fetched, *, backfill_platform: bool = False
) -> int:
    """Writes records fetched with no transaction open (#942).

    The rows are locked and re-read (`populate_existing`) in id order, and a
    row relinked or deleted during the fetch is skipped: its record belongs to
    another link now. Returns the rows written; the caller commits."""
    if not fetched:
        return 0
    rows = await session.scalars(
        select(Item)
        .where(Item.id.in_(list(fetched)))
        .order_by(Item.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    written = 0
    for row in rows:
        link, detail = fetched[row.id]
        if not link.holds_for(row):
            continue
        _apply_detail(row, detail)
        if backfill_platform:
            _backfill_platform(row)
        written += 1
    return written


async def _enrich(
    session: AsyncSession,
    registry: dict[ItemType, SourceAdapter],
    ids: list[uuid.UUID],
) -> int:
    """Fills in cover art, creator, and the snapshot for newly created rows.

    Bulk creation carries only what the browser could verify -- the external
    link, the title, the year -- so without this step an imported collection
    has no covers at all, and the public page is a poster grid with no
    posters.

    Grouped by source and serial within a group, matching the importer: the
    per-source throttle lives in the adapter, so films resolve quickly while
    the slow sources do not hold them up. A source that fails leaves its rows
    unenriched rather than failing the import that already succeeded -- the
    items exist, and refresh-metadata can fill them in later.
    """
    if not ids:
        return 0

    result = await session.execute(
        select(Item).where(
            Item.id.in_(ids),
            Item.external_source.is_not(None),
            Item.external_id.is_not(None),
        )
    )
    linked = [
        (i.id, i.type, i.title, Link(i.type, i.external_source, i.external_id))
        for i in result.scalars()
        if i.external_id is not None
    ]
    if not linked:
        return 0

    grouped: dict[ItemType, list[tuple[uuid.UUID, str, Link]]] = defaultdict(list)
    for row_id, item_type, title, link in linked:
        grouped[item_type].append((row_id, title, link))
    # No transaction across the source calls (#942): the rows are read, the
    # wait is free, and `_write_fetched` locks and re-reads before writing.
    await release_transaction(session)

    async def enrich_group(
        item_type: ItemType, group: list[tuple[uuid.UUID, str, Link]]
    ) -> Fetched:
        got: Fetched = {}
        try:
            adapter = adapter_for(registry, item_type)
        except SourceError as error:
            logger.info("bulk enrich skipped %s: %s", item_type.value, error)
            return got
        for row_id, title, link in group:
            try:
                got[row_id] = (link, await adapter.fetch(link.external_id))
            except SourceError as error:
                logger.info("bulk enrich failed for %s: %s", title, error)
        return got

    groups = await asyncio.gather(
        *(enrich_group(item_type, group) for item_type, group in grouped.items())
    )
    fetched: Fetched = {}
    for got in groups:
        fetched.update(got)
    total = await _write_fetched(session, fetched)
    await session.commit()

    logger.info("bulk enrich: %d of %d linked rows", total, len(linked))
    return total
