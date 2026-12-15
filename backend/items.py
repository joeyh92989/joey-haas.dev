"""CRUD for the media collection. Every route requires the admin session."""

from __future__ import annotations

import asyncio
import logging
import secrets
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import Text, func, select, text, update
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.expression import any_, literal

import item_slugs
import playthroughs
import watch_log
from auth import session_admin
from comics import (
    HELD_FIELDS,
    ISSUE_SNAPSHOT_KEYS,
    RangeError,
    apply_comic_fields,
    held_ranges,
    load_holds_many,
    read_numbers_many,
    run_for_items,
    sync_marks,
    title_shape,
)
from db import release_transaction, rowcount, scalar_count
from formats import CopyFieldError, apply_copy_fields
from models import (
    ComicIssue,
    ComicShelfFormat,
    Completeness,
    FormatSource,
    IntakeArea,
    IntakeEntry,
    IntakeEntryState,
    IntakeSitting,
    Item,
    ItemStatus,
    ItemType,
    MovieDiscFormat,
    OwnedFormat,
    PhysicalEdition,
    PhysicalFormat,
    PickAction,
    PickEvent,
    PlaySession,
    Playthrough,
)
from sources.base import (
    SourceAdapter,
    SourceError,
    SourceNotConfigured,
    SourceRateLimited,
)
from sources.igdb import PLATFORM_NAMES
from sources.registry import adapter_for
from tags import clean_tags, game_tags

logger = logging.getLogger(__name__)


# The favourites row has room for four covers. A fifth favourite used to be
# saved but never shown, so the cap is enforced here, where every way of
# setting the flag -- the shelf, the edit page, the create form and the photo
# importer -- has to pass through.
FAVORITES_LIMIT = 4
FAVORITES_FULL = f"You already have {FAVORITES_LIMIT} favorites. Remove one first."


class ItemIn(BaseModel):
    """Fields accepted when creating an item."""

    type: ItemType
    title: str = Field(min_length=1, max_length=500)
    status: ItemStatus
    rating: int | None = Field(default=None, ge=1, le=10)
    notes: str | None = None
    is_public: bool = False
    year: int | None = Field(default=None, ge=1880, le=2100)
    creator: str | None = Field(default=None, max_length=300)
    cover_url: str | None = None
    external_source: str | None = Field(default=None, max_length=20)
    external_id: str | None = Field(default=None, max_length=50)
    favorite: bool = False
    started_at: date | None = None
    finished_at: date | None = None
    times_completed: int = Field(default=0, ge=0, le=999)
    owned_format: OwnedFormat | None = None
    source_metadata: dict | None = None
    # The copy on the shelf (formats.py). platform, format_source and
    # pinned_at are deliberately absent: the first two are derived on the
    # server and the third has no writer yet.
    platform_id: int | None = None
    physical_format: PhysicalFormat | None = None
    cart_id: str | None = Field(default=None, max_length=20)
    region: str | None = Field(default=None, max_length=4)
    completeness: Completeness | None = None
    acquired_at: date | None = None
    release_date: date | None = None
    # A comic series (comics.py canonicalises the ranges and refuses them on
    # any other type).
    issues_owned: str | None = Field(default=None, max_length=2000)
    issues_skipped: str | None = Field(default=None, max_length=2000)
    read_to: int | None = None
    shelf_format: ComicShelfFormat | None = None
    disc_format: MovieDiscFormat | None = None
    following: bool = False


class TagIn(BaseModel):
    """One tag as the edit page sends it: a group and a word from the vocabulary."""

    group: str = Field(max_length=40)
    tag: str = Field(max_length=40)


class ItemPatch(BaseModel):
    """Every field optional: most edits change exactly one thing."""

    @field_validator("take", mode="before")
    @classmethod
    def _trim_take(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    type: ItemType | None = None
    title: str | None = Field(default=None, min_length=1, max_length=500)
    status: ItemStatus | None = None
    rating: int | None = Field(default=None, ge=1, le=10)
    notes: str | None = None
    is_public: bool | None = None
    year: int | None = Field(default=None, ge=1880, le=2100)
    creator: str | None = Field(default=None, max_length=300)
    cover_url: str | None = None
    external_source: str | None = Field(default=None, max_length=20)
    external_id: str | None = Field(default=None, max_length=50)
    favorite: bool | None = None
    # A one-line opinion (migration 0036): trimmed, empty clears it.
    take: str | None = Field(default=None, max_length=200)
    started_at: date | None = None
    finished_at: date | None = None
    times_completed: int | None = Field(default=None, ge=0)
    owned_format: OwnedFormat | None = None
    # The copy on the shelf (formats.py). platform, format_source and
    # pinned_at are deliberately absent: the first two are derived on the
    # server and the third has no writer yet.
    platform_id: int | None = None
    physical_format: PhysicalFormat | None = None
    cart_id: str | None = Field(default=None, max_length=20)
    region: str | None = Field(default=None, max_length=4)
    completeness: Completeness | None = None
    acquired_at: date | None = None
    release_date: date | None = None
    source_metadata: dict | None = None
    # A comic series (comics.py canonicalises the ranges and refuses them on
    # any other type).
    issues_owned: str | None = Field(default=None, max_length=2000)
    issues_skipped: str | None = Field(default=None, max_length=2000)
    read_to: int | None = None
    shelf_format: ComicShelfFormat | None = None
    disc_format: MovieDiscFormat | None = None
    following: bool | None = None
    # "Use registry value" (E7c): the format of this registry edition, with
    # format_source registry. The edition's cart ID is never copied.
    edition_id: uuid.UUID | None = None
    # The owner's tags (tags.py). Saving them sets tags_edited, so nothing
    # regenerates them. Checked against the type's vocabulary on write.
    tags: list[TagIn] | None = None

    @model_validator(mode="after")
    def _refuse_null_for_required(self) -> ItemPatch:
        """An explicit null on a NOT NULL column would reach the database
        as an IntegrityError (a 500); refuse it here as a 422 instead."""
        columns = Item.__table__.columns
        nulled = [
            field
            for field in sorted(self.model_fields_set)
            if getattr(self, field) is None
            and field in columns
            and not columns[field].nullable
        ]
        if nulled:
            raise ValueError(f"{', '.join(nulled)} cannot be null")
        return self


class PlaythroughOut(BaseModel):
    """One run of a game, with the journal days its dates hold."""

    number: int
    started_on: date | None
    finished_on: date | None
    paused_on: date | None
    outcome: str | None
    journal_days: int
    journal_minutes: int
    # The Wrap up sheet's line, written as the run closed or paused.
    note: str | None = None


# The longest line the Wrap up sheet takes (spec, Open questions).
NOTE_MAX = 500


class StatusIn(BaseModel):
    """A status move. `today` is the owner's local date (localToday()).

    `on` dates a Finished, Paused or Abandoned move instead of today, and
    `note` is the line written on the run it touches (playthroughs.py);
    both are refused on other moves.
    """

    status: ItemStatus
    today: date
    on: date | None = None
    note: str | None = Field(default=None, max_length=NOTE_MAX)


class PlaythroughDatesIn(BaseModel):
    """A hand edit of a run's dates; absent fields are left alone."""

    started_on: date | None = None
    finished_on: date | None = None


class PastPlaythroughIn(BaseModel):
    """A finished run from before the tracker knew about it."""

    started_on: date | None = None
    finished_on: date | None = None


NO_RUN = "No such playthrough"

# The fields the status route owns (playthroughs.py). PATCH refuses them
# rather than ignoring them, so a caller that still sends one finds out.
STATUS_FIELDS = ("status", "started_at", "finished_at", "times_completed")
STATUS_FIELDS_REFUSED = (
    "Status and play dates change through POST /api/items/{id}/status "
    "and the playthrough routes, not PATCH."
)


class ItemOut(BaseModel):
    """An item as returned by the API."""

    id: uuid.UUID
    slug: str | None = None
    type: ItemType
    title: str
    status: ItemStatus
    rating: int | None
    notes: str | None
    is_public: bool
    year: int | None
    creator: str | None
    cover_url: str | None
    external_source: str | None
    external_id: str | None
    favorite: bool
    take: str | None = None
    started_at: date | None
    finished_at: date | None
    times_completed: int
    owned_format: OwnedFormat | None
    source_metadata: dict | None
    release_date: date | None
    pinned_at: datetime | None
    acquired_at: date | None
    platform_id: int | None
    platform: str | None
    physical_format: PhysicalFormat | None
    format_source: FormatSource | None
    cart_id: str | None
    region: str | None
    completeness: Completeness | None
    issues_owned: str | None = None
    issues_skipped: str | None = None
    read_to: int | None = None
    shelf_format: ComicShelfFormat | None = None
    disc_format: MovieDiscFormat | None = None
    following: bool = False
    # Curated tags and whether the owner has saved them (tags.py).
    tags: list[dict] = []
    tags_edited: bool = False
    # When the issue sync last walked a comic's series; None = never.
    issues_synced_on: date | None = None
    # Play Next was told never to suggest it; the edit page offers Restore.
    play_next_excluded: bool = False
    # A comic's run against its snapshot (comics.row_run); None otherwise.
    comic_run: dict | None = None
    # Every run, oldest first (playthroughs.py).
    playthroughs: list[PlaythroughOut] = []
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class BulkIn(BaseModel):
    """A batch of items to create in one request.

    Capped because this is a review-then-commit step, not a bulk data load: a
    shelf is tens of items, and an unbounded list would let one request hold a
    connection open for as long as it liked.
    """

    items: list[ItemIn] = Field(min_length=1, max_length=500)


class BulkOut(BaseModel):
    """What a bulk create actually did."""

    created: int
    skipped_duplicates: int
    enriched: int
    ids: list[uuid.UUID]


class TagsBackfillOut(BaseModel):
    """What the game tag backfill did."""

    games: int
    changed: int
    skipped_edited: int
    untagged: int
    by_tag: dict[str, dict[str, int]]


class RefreshBulkOut(BaseModel):
    """What a bulk refresh did, per linked item.

    `skipped` is a linked item the source returned nothing for (a deleted or
    merged record); `failed` is an item in a batch whose request failed.
    """

    updated: int
    skipped: int
    failed: int


class BulkSetChanges(BaseModel):
    """What a bulk set may change: fields shared by many copies.

    No cart_id: a cart ID belongs to exactly one copy.
    """

    platform_id: int | None = None
    physical_format: PhysicalFormat | None = None
    region: str | None = Field(default=None, max_length=4)
    completeness: Completeness | None = None


class BulkSetIn(BaseModel):
    """The same copy-field change applied to many items at once.

    Capped like BulkIn and VisibilityIn, for the same parameter-ceiling reason.
    """

    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    changes: BulkSetChanges


class BulkSetOut(BaseModel):
    """How many items the change was applied to."""

    updated: int


class DeleteIdsIn(BaseModel):
    """The rows a delete or its preview is about; capped like BulkSetIn."""

    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class DeletePreviewOut(BaseModel):
    """What deleting those rows takes with them: the rows themselves and the
    child rows that cascade (`ON DELETE CASCADE`), plus the first three titles
    for the confirm to name. Pick events are counted, not shown."""

    items: int
    playthroughs: int
    play_sessions: int
    comic_issues: int
    pick_events: int
    titles: list[str]


class BulkDeleteOut(BaseModel):
    """How many items were deleted."""

    deleted: int


class RedoOut(BaseModel):
    """The intake entry a redo left, and the sitting it sits in."""

    sitting_id: uuid.UUID
    entry_id: uuid.UUID


class VisibilityIn(BaseModel):
    """Which items to publish or hide.

    `ids` omitted or null means every item; a list means exactly those. An
    empty list is therefore meaningfully different from null, and changes
    nothing -- a caller that sent [] intending "all" would otherwise publish
    the whole collection by accident.
    """

    is_public: bool
    # Capped for the same reason BulkIn is: an unbounded list becomes an
    # unbounded IN clause, which fails as a 500 from the driver's parameter
    # ceiling rather than as a 422 anyone can act on.
    ids: list[uuid.UUID] | None = Field(default=None, max_length=500)


class VisibilityOut(BaseModel):
    """How many rows the change applied to.

    Rows *matched*, not rows whose value differed: Postgres reports everything
    the WHERE clause selected, so publishing an already-public collection
    reports all of them rather than zero. Unknown ids are ignored rather than
    raising, so this is also not necessarily the number of ids sent.
    """

    updated: int


class CandidateOut(BaseModel):
    """One picker row: a search hit from an external source."""

    external_source: str
    external_id: str
    title: str
    year: int | None
    thumbnail_url: str | None


def _http_error_for(error: SourceError) -> HTTPException:
    """Maps a source failure onto the status code that actually describes it.

    503 rather than 500 for an unconfigured source: nothing is broken, the
    feature was never enabled on this deploy, and the detail names the variable
    to set.
    """
    if isinstance(error, SourceNotConfigured):
        return HTTPException(status_code=503, detail=str(error))
    if isinstance(error, SourceRateLimited):
        return HTTPException(status_code=429, detail=str(error))
    return HTTPException(status_code=502, detail=str(error))


# Must match the predicate on ux_items_external in models.py and migration
# 0002. Postgres matches a partial index by its predicate, so these three
# have to stay in step.
EXTERNAL_PRESENT = "external_source IS NOT NULL AND external_id IS NOT NULL"
ALREADY_ON_SHELF = "Already on your shelf"


async def _write_or_conflict(
    session: AsyncSession, write: Callable[[], Awaitable[None]]
) -> None:
    """Run `write` (the session's flush or commit), answering a second item
    for the same external match with a 409 rather than a 500. Any other
    integrity error is re-raised."""
    try:
        await write()
    except IntegrityError as error:
        await session.rollback()
        if "ux_items_external" not in str(error.orig):
            raise
        raise HTTPException(status_code=409, detail=ALREADY_ON_SHELF) from None


# The only routes the nightly workflow's bearer token opens (Spine Next
# spec, A2): (method, route template), templates including the router
# prefix. Matching on the template FastAPI routed to, not the raw URL, so a
# trailing slash or root_path cannot widen it. tests/test_job_token.py pins
# this set; changing it means changing that test.
JOB_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("POST", "/api/physical/refresh-registry"),
        ("POST", "/api/physical/refresh"),
        ("POST", "/api/physical/refresh-switch1"),
        ("POST", "/api/physical/resolve"),
        ("POST", "/api/recommendations/generate"),
        ("GET", "/api/physical/status"),
        ("GET", "/api/physical/stores/{key}/html-skip"),
        ("POST", "/api/physical/stores/{key}/ingest"),
        ("POST", "/api/analytics/rollup"),
        ("POST", "/api/comics/refresh"),
        ("POST", "/api/comics/issues/sync"),
        ("POST", "/api/comics/tags/generate"),
        ("POST", "/api/weather/refresh"),
        ("POST", "/api/closet/jobs/tag"),
        ("POST", "/api/closet/jobs/week"),
        ("POST", "/api/closet/jobs/plan"),
        ("POST", "/api/closet/jobs/opinion"),
        ("POST", "/api/intake/jobs/nightly"),
    }
)


def _job_route(request: Request) -> str | None:
    """The routed template when it is a job route, else None."""
    path = getattr(request.scope.get("route"), "path", None)
    return path if (request.method, path) in JOB_ROUTES else None


def _job_token_route(request: Request) -> str | None:
    """The matched job route when the bearer token is valid for it, else None."""
    expected = getattr(request.app.state, "job_token", None)
    route = _job_route(request)
    if not expected or route is None:
        return None
    scheme, _, presented = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not presented:
        return None
    return (
        route if secrets.compare_digest(presented.encode(), expected.encode()) else None
    )


def require_admin(request: Request) -> None:
    """Rejects anyone without the admin session.

    Declared as a router-level dependency rather than called inside each route.
    FastAPI solves dependencies before validating path, query, and body
    parameters, so an unauthenticated caller gets 401 and never 422 -- it cannot
    probe the request schema, and cannot learn whether an id exists by comparing
    a 401 against a 404.

    The nightly workflow is the one other caller: a bearer token equal to
    JOB_TOKEN passes on JOB_ROUTES and nowhere else. A session is checked
    first, so nothing changes for the owner. The session is re-checked
    against the allowlist on every request (auth.session_admin).
    """
    if session_admin(request) is not None:
        return
    if (route := _job_token_route(request)) is not None:
        # Never the token: the method and route only.
        logger.info("job token accepted: %s %s", request.method, route)
        return
    raise HTTPException(status_code=401, detail="Not authenticated")


async def _edition_format(
    session: AsyncSession, item: Item, edition_id: uuid.UUID | None
) -> str | None:
    """The format of a live registry edition of this item's game, for
    "Use registry value". 404 for an unknown or retired edition; 422 for one
    that belongs to another game or platform."""
    edition = await session.get(PhysicalEdition, edition_id) if edition_id else None
    if edition is None or edition.retired_at is not None:
        raise HTTPException(
            status_code=404, detail="No live registry edition by that id"
        )
    if (
        edition.platform_id != item.platform_id
        or item.external_source != "igdb"
        or str(edition.igdb_id) != (item.external_id or "")
    ):
        raise HTTPException(
            status_code=422, detail="That registry edition is for another game."
        )
    fmt = edition.physical_format
    return getattr(fmt, "value", fmt)


# The fields the marks on the issue rows derive from (comics.sync_marks).
MARK_FIELDS = frozenset(("issues_owned", "issues_skipped", "read_to"))


def _is_comic(changes: dict, row: Item | None) -> bool:
    item_type = changes.get("type") or (row.type if row is not None else None)
    return item_type == ItemType.COMIC


def _check_disc_format(changes: dict, row: Item | None) -> dict:
    """A disc format is a movie's alone (intake spec D1); RangeError otherwise.

    Only a value is refused: a non-movie may send an explicit null, as a game's
    form may send empty comic fields.
    """
    if changes.get("disc_format") is None:
        return changes
    item_type = changes.get("type") or (row.type if row is not None else None)
    if item_type != ItemType.MOVIE:
        raise RangeError("Disc format is for movies only.")
    return changes


def _write_fields(
    changes: dict, row: Item | None, held: list[dict] | None = None
) -> dict:
    """The comic rules, the disc rule, then the copy rules; CopyFieldError or
    RangeError. `held` is the owned volumes' `held_ranges`, which a skip may
    not cover."""
    current = None if row is None else {key: getattr(row, key) for key in HELD_FIELDS}
    checked = _check_disc_format(
        apply_comic_fields(changes, _is_comic(changes, row), current, held), row
    )
    return apply_copy_fields(checked, row)


def _copy_fields(
    changes: dict, row: Item | None, held: list[dict] | None = None
) -> dict:
    """Runs the write rules, answering a refusal as a 422 in words."""
    try:
        return _write_fields(changes, row, held)
    except (CopyFieldError, RangeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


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

# The snapshot keys a source's release date arrives under.
RELEASE_DATE_KEYS = ("first_release_date", "release_date")


def _release_date(snapshot: dict) -> date | None:
    for key in RELEASE_DATE_KEYS:
        value = snapshot.get(key)
        if isinstance(value, str):
            try:
                return date.fromisoformat(value[:10])
            except ValueError:
                continue
    return None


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


def _apply_detail(item: Item, detail) -> None:
    """Copies a fetched source record onto an item, leaving the title alone.

    The title is the owner's: the picker prefills it and it stays editable, so
    overwriting it here would be data loss rather than enrichment.

    The release date is overwritten when the source has one: for a linked item
    the source is its truth, because announced dates move. Nothing the owner
    records about their copy is touched here.
    """
    item.year = detail.year if detail.year is not None else item.year
    item.creator = detail.creator
    item.cover_url = detail.cover_url
    if (detail.source_metadata or {}).get("description") != (
        item.source_metadata or {}
    ).get("description"):
        item.tag_attempts = 0  # new words to read: the tag job may try again
    kept = {
        key: value
        for key, value in (item.source_metadata or {}).items()
        if item.type == ItemType.COMIC and key in ISSUE_SNAPSHOT_KEYS
    }
    item.source_metadata = (
        {**(detail.source_metadata or {}), **kept} if kept else detail.source_metadata
    )
    released = _release_date(detail.source_metadata or {})
    if released is not None:
        item.release_date = released
    _retag_game(item)


def _retag_game(item: Item) -> None:
    """Works a game's tags out from its snapshot, unless the owner saved
    them. Comics are tagged by their own job (comics_routes), never here."""
    if item.type == ItemType.GAME and not item.tags_edited:
        item.tags = game_tags(item.source_metadata)


def _backfill_platform(item: Item) -> None:
    """Fills an empty platform when the snapshot names exactly one.

    A game released on several platforms says nothing about which one this
    copy is for, so it is left for the owner; so is a platform the site has no
    name for.
    """
    if item.platform_id is not None:
        return
    platforms = (item.source_metadata or {}).get("platform_ids") or []
    if len(platforms) == 1 and platforms[0] in PLATFORM_NAMES:
        item.platform_id = platforms[0]
        item.platform = PLATFORM_NAMES[platforms[0]]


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
        new_items = await session.execute(select(Item).where(Item.id.in_(created)))
        for new_item in new_items.scalars():
            try:
                await playthroughs.seed_rows(session, new_item, today)
            except playthroughs.PlaythroughError as error:
                raise RowRefused(index_of[new_item.id], error) from error
            await sync_marks(session, new_item)
    return CommitResult(
        created=created,
        duplicates=duplicates,
        existing=len(values_list) - len(created),
    )


def create_items_router(
    factory: async_sessionmaker[AsyncSession],
    registry: dict[ItemType, SourceAdapter] | None = None,
    on_visibility_change: Callable[[], None] | None = None,
) -> APIRouter:
    """Builds the collection routes bound to this session factory.

    `on_visibility_change` runs after a commit that hides or deletes items,
    so a cache of public reads (the site-stats page names item paths) can
    drop what it holds instead of naming a private item for up to an hour.

    `registry` supplies the metadata sources. It defaults to empty so that a
    caller wanting only CRUD -- most of the existing tests -- need not build
    one; the lookup routes then answer 503, which is the truthful response for
    a deploy with no sources configured.
    """
    registry = {} if registry is None else registry
    router = APIRouter(
        prefix="/api/items",
        tags=["items"],
        dependencies=[Depends(require_admin)],
    )

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    def _visibility_changed() -> None:
        if on_visibility_change is not None:
            on_visibility_change()

    async def _load(
        session: AsyncSession,
        item_id: uuid.UUID,
        lock: bool = False,
        refetch: bool = False,
    ) -> Item:
        item = await session.get(
            Item, item_id, with_for_update=lock, populate_existing=refetch
        )
        if item is None:
            raise HTTPException(status_code=404, detail="Not found")
        return item

    async def _mark_excluded(session: AsyncSession, items: list[Item]) -> None:
        """Sets play_next_excluded on each item from its "never" events, and a
        comic's run summary.

        One query for the whole list. Both are plain attributes on the
        instance, not columns, so they are recomputed on every response.
        """
        if not items:
            return
        comic_ids = [i.id for i in items if i.type == ItemType.COMIC]
        holds = await load_holds_many(session, comic_ids)
        read = await read_numbers_many(session, comic_ids)
        comics = [i for i in items if i.type == ItemType.COMIC]
        runs = await run_for_items(session, comics, holds, read)
        for item in items:
            item.comic_run = (
                {
                    **runs[item.id],
                    **title_shape(holds[item.id], item.issues_owned),
                    "issues_read": len(read[item.id]),
                }
                if item.type == ItemType.COMIC
                else None
            )
        result = await session.execute(
            select(PickEvent.item_id)
            .where(PickEvent.action == PickAction.NEVER)
            .where(PickEvent.item_id.in_([item.id for item in items]))
        )
        excluded = set(result.scalars())
        runs = await playthroughs.runs_with_journal(
            session, [item.id for item in items]
        )
        for item in items:
            item.play_next_excluded = item.id in excluded
            item.playthroughs = [
                PlaythroughOut(
                    number=run.number,
                    started_on=run.started_on,
                    finished_on=run.finished_on,
                    paused_on=run.paused_on,
                    outcome=run.outcome,
                    journal_days=days,
                    journal_minutes=minutes,
                    note=run.note,
                )
                for run, days, minutes, _last in runs.get(item.id, [])
            ]

    @router.get("", response_model=list[ItemOut])
    async def list_items(
        session: AsyncSession = Depends(get_session),
        type: ItemType | None = Query(default=None),
        status: ItemStatus | None = Query(default=None),
    ) -> list[Item]:
        """Every item, newest first, optionally filtered by type and status."""
        statement = select(Item).order_by(Item.created_at.desc())
        if type is not None:
            statement = statement.where(Item.type == type)
        if status is not None:
            statement = statement.where(Item.status == status)
        result = await session.execute(statement)
        items = list(result.scalars())
        await _mark_excluded(session, items)
        return items

    @router.post("", response_model=ItemOut, status_code=201)
    async def create_item(
        payload: ItemIn,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Adds one item and returns it, including its generated id."""
        await _require_favorite_slots(session, int(payload.favorite))
        values = payload.model_dump()
        values.update(_copy_fields(payload.model_dump(exclude_unset=True), None))
        item = Item(**values)
        _retag_game(item)
        session.add(item)
        await _write_or_conflict(session, session.flush)
        await sync_marks(session, item)
        try:
            await playthroughs.seed_rows(session, item, playthroughs.server_today())
        except playthroughs.PlaythroughError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        await _write_or_conflict(session, session.commit)
        await session.refresh(item)
        await _mark_excluded(session, [item])
        return item

    @router.post("/visibility", response_model=VisibilityOut)
    async def set_visibility(
        payload: VisibilityIn,
        session: AsyncSession = Depends(get_session),
    ) -> VisibilityOut:
        """Publishes or hides items in one statement.

        A bulk route rather than a loop of PATCHes because publishing a
        collection is one decision: seventy-five sequential requests would be
        slow, and a partial failure has no useful story to tell -- "forty of
        seventy-five saved" is not something the page can act on.
        """
        statement = update(Item).values(is_public=payload.is_public)
        if payload.ids is not None:
            # Deliberately not short-circuiting on an empty list: the WHERE
            # below matches nothing, which is exactly what [] should mean.
            statement = statement.where(Item.id.in_(payload.ids))

        result = await session.execute(statement)
        await session.commit()
        _visibility_changed()

        logger.info(
            "visibility: set is_public=%s on %d matched items",
            payload.is_public,
            rowcount(result),
        )
        return VisibilityOut(updated=rowcount(result))

    # Declared before /{item_id}: FastAPI matches in order, and the typed id
    # would answer "bulk" with a 422 rather than let it through.
    @router.patch("/bulk", response_model=BulkSetOut)
    async def bulk_set(
        payload: BulkSetIn,
        session: AsyncSession = Depends(get_session),
    ) -> BulkSetOut:
        """Applies one copy-field change to many items, all or nothing.

        Every row goes through the same rules as a single PATCH. If any row
        refuses -- a Game-Key Card cart ID set to a cartridge, say -- the whole
        request is refused naming those items, and nothing is written, so the
        selection can be corrected and sent again as it was.
        """
        changes = payload.changes.model_dump(exclude_unset=True)
        if not changes:
            raise HTTPException(status_code=422, detail="Nothing to change.")

        result = await session.execute(select(Item).where(Item.id.in_(payload.ids)))
        rows = list(result.scalars())
        planned: list[tuple[Item, dict]] = []
        refused: list[str] = []
        for row in rows:
            try:
                planned.append((row, apply_copy_fields(changes, row)))
            except CopyFieldError as error:
                refused.append(f"{row.title} ({error})")
        if refused:
            raise HTTPException(
                status_code=422, detail=f"Couldn’t update: {'; '.join(refused)}"
            )

        for row, row_changes in planned:
            for field, value in row_changes.items():
                setattr(row, field, value)
        await session.commit()
        return BulkSetOut(updated=len(planned))

    @router.post("/delete-preview", response_model=DeletePreviewOut)
    async def delete_preview(
        payload: DeleteIdsIn,
        session: AsyncSession = Depends(get_session),
    ) -> DeletePreviewOut:
        """Read-only: counts what deleting these rows would take with them.
        Ids that match no row are ignored (the delete itself refuses them)."""
        ids = payload.ids
        found = await session.execute(
            select(Item.title).where(Item.id.in_(ids)).order_by(Item.title)
        )
        titles = list(found.scalars())

        async def count(model) -> int:
            return scalar_count(
                await session.scalar(
                    select(func.count())
                    .select_from(model)
                    .where(model.item_id.in_(ids))
                )
            )

        return DeletePreviewOut(
            items=len(titles),
            playthroughs=await count(Playthrough),
            play_sessions=await count(PlaySession),
            comic_issues=await count(ComicIssue),
            pick_events=await count(PickEvent),
            titles=titles[:3],
        )

    # A POST path, not DELETE /bulk: DELETE /{item_id} would answer "bulk"
    # with a 422 (see the route-order note on PATCH /bulk).
    @router.post("/bulk-delete", response_model=BulkDeleteOut)
    async def bulk_delete(
        payload: DeleteIdsIn,
        session: AsyncSession = Depends(get_session),
    ) -> BulkDeleteOut:
        """Deletes many items in one transaction. An unknown id is a 404
        naming it and nothing is deleted. Children go by cascade."""
        wanted = set(payload.ids)
        result = await session.execute(select(Item).where(Item.id.in_(wanted)))
        rows = list(result.scalars())
        missing = wanted - {row.id for row in rows}
        if missing:
            raise HTTPException(
                status_code=404,
                detail=f"No such item: {', '.join(sorted(str(i) for i in missing))}",
            )
        for row in rows:
            await session.delete(row)
        await session.commit()
        _visibility_changed()
        logger.info("bulk delete: removed %d items", len(rows))
        return BulkDeleteOut(deleted=len(rows))

    @router.post("/bulk", response_model=BulkOut, status_code=201)
    async def create_items_bulk(
        payload: BulkIn,
        session: AsyncSession = Depends(get_session),
    ) -> BulkOut:
        """Creates many items at once through commit_items, skipping ones
        already in the collection and reporting them as duplicates."""
        try:
            result = await commit_items(
                session, payload.items, today=playthroughs.server_today()
            )
        except RowRefused as refused:
            title = payload.items[refused.index].title
            raise HTTPException(
                status_code=422, detail=f"{title}: {refused.error}"
            ) from refused
        await session.commit()
        created = result.created

        enriched = await _enrich(session, registry, created)

        return BulkOut(
            created=len(created),
            skipped_duplicates=result.duplicates + result.existing,
            enriched=enriched,
            ids=created,
        )

    @router.post("/tags/backfill", response_model=TagsBackfillOut)
    async def backfill_tags(
        session: AsyncSession = Depends(get_session),
    ) -> TagsBackfillOut:
        """Works every game's tags out from the snapshot it already holds
        (no IGDB call), run once by hand after the deploy.

        Idempotent: a second run changes nothing. A game whose tags the owner
        saved (`tags_edited`) is skipped. Not a job route: signed in only.
        Answers what it did, and `by_tag` counts the public games' tags per
        group, which is what the Games page filters on."""
        games = (
            await session.scalars(select(Item).where(Item.type == ItemType.GAME))
        ).all()
        changed = skipped = 0
        by_tag: dict[str, dict[str, int]] = {}
        for game in games:
            if game.tags_edited:
                skipped += 1
            else:
                fresh = game_tags(game.source_metadata)
                if fresh != game.tags:
                    game.tags = fresh
                    changed += 1
            if game.is_public:
                for entry in game.tags:
                    group = by_tag.setdefault(entry["group"], {})
                    group[entry["tag"]] = group.get(entry["tag"], 0) + 1
        await session.commit()
        return TagsBackfillOut(
            games=len(games),
            changed=changed,
            skipped_edited=skipped,
            untagged=sum(1 for game in games if not game.tags),
            by_tag=by_tag,
        )

    # Declared before /{item_id}/refresh-metadata, for the same ordering reason
    # as /search-metadata below.
    @router.post("/refresh-metadata/bulk", response_model=RefreshBulkOut)
    async def refresh_metadata_bulk(
        type: ItemType = Query(),
        session: AsyncSession = Depends(get_session),
    ) -> RefreshBulkOut:
        """Re-fetches every linked game, comic or movie.

        Games go in batches through IGDB's fetch_many; comics and movies one
        fetch per item, since their sources have no batched call. A failed
        request is counted and the rest still land, so one bad answer never
        costs the whole refresh. A comic keeps its pull-list issue snapshot
        (`_apply_detail`). Synchronous: a shelf is a handful of requests, and
        Comic Vine's one-a-second throttle makes comics the slow part.
        """
        source_name = BULK_REFRESH_SOURCES.get(type)
        if source_name is None:
            raise HTTPException(
                status_code=422,
                detail="Only games, comics and movies can be refreshed in bulk.",
            )
        try:
            adapter = adapter_for(registry, type)
        except SourceError as error:
            raise _http_error_for(error) from error

        result = await session.execute(
            select(Item)
            .where(Item.type == type, Item.external_source == source_name)
            .where(Item.external_id.is_not(None))
            .order_by(Item.created_at)
        )
        targets = [
            (row.id, Link(row.type, row.external_source, row.external_id))
            for row in result.scalars()
            if row.external_id is not None
        ]
        # No transaction across the source requests (#942).
        await release_transaction(session)

        if type is ItemType.GAME:
            fetched, skipped, failed = await _fetch_in_batches(adapter, targets)
        else:
            fetched, skipped, failed = await _fetch_one_by_one(adapter, targets)
        updated = await _write_fetched(
            session, fetched, backfill_platform=type is ItemType.GAME
        )
        # A row relinked or deleted meanwhile was fetched but not written.
        skipped += len(fetched) - updated

        await session.commit()
        logger.info(
            "bulk refresh: %s updated, %s skipped, %s failed", updated, skipped, failed
        )
        return RefreshBulkOut(updated=updated, skipped=skipped, failed=failed)

    # Declared before /{item_id}. FastAPI matches in declaration order and
    # {item_id} is typed uuid.UUID, so a later /search-metadata would be
    # swallowed by it and answered 422 instead of reaching the picker.
    @router.get("/search-metadata", response_model=list[CandidateOut])
    async def search_metadata(
        type: ItemType = Query(),
        query: str = Query(min_length=1, max_length=200),
        year: int | None = Query(default=None, ge=1880, le=2100),
    ) -> list[CandidateOut]:
        """Candidate external records for a title.

        A server-side proxy rather than a call from the browser: the source
        credentials live here and must stay here.
        """
        try:
            adapter = adapter_for(registry, type)
            results = await adapter.search(query, year)
        except SourceError as error:
            raise _http_error_for(error) from error

        return [
            CandidateOut(
                external_source=adapter.source_name,
                external_id=result.external_id,
                title=result.title,
                year=result.year,
                thumbnail_url=result.thumbnail_url,
            )
            for result in results
        ]

    @router.post("/{item_id}/refresh-metadata", response_model=ItemOut)
    async def refresh_metadata(
        item_id: uuid.UUID,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Re-fetches the linked source record for one item.

        The title is deliberately left alone. The picker prefills it and the
        owner may have edited it since, so overwriting on refresh would be
        data loss rather than a refresh.
        """
        item = await _load(session, item_id)
        if not item.external_source or not item.external_id:
            raise HTTPException(
                status_code=409, detail="This item is not linked to a source"
            )
        link = Link(item.type, item.external_source, item.external_id)
        # No transaction across the source request (#942).
        await release_transaction(session)

        try:
            adapter = adapter_for(registry, link.type)
            detail = await adapter.fetch(link.external_id)
        except SourceError as error:
            raise _http_error_for(error) from error

        item = await _load(session, item_id, lock=True, refetch=True)
        if not link.holds_for(item):
            raise HTTPException(
                status_code=409, detail="This item was relinked meanwhile; try again"
            )
        _apply_detail(item, detail)
        await session.commit()
        await session.refresh(item)
        await _mark_excluded(session, [item])
        return item

    @router.get("/{item_id}", response_model=ItemOut)
    async def get_item(
        item_id: uuid.UUID,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """One item, or 404."""
        item = await _load(session, item_id)
        await _mark_excluded(session, [item])
        return item

    @router.patch("/{item_id}", response_model=ItemOut)
    async def update_item(
        item_id: uuid.UUID,
        payload: ItemPatch,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Partial update. Fields absent from the body are left alone."""
        body = payload.model_dump(exclude_unset=True)
        if any(field in body for field in STATUS_FIELDS):
            raise HTTPException(status_code=422, detail=STATUS_FIELDS_REFUSED)
        # A write that touches what the issue marks derive from takes the row
        # lock the mark route takes, so it can't interleave with a tap.
        item = await _load(
            session, item_id, lock=bool(MARK_FIELDS & body.keys() or "type" in body)
        )
        if "edition_id" in body:
            body["edition_format"] = await _edition_format(
                session, item, body["edition_id"]
            )
        given_tags = body.pop("tags", None)
        held = None
        if item.type == ItemType.COMIC and (
            "issues_owned" in body or "issues_skipped" in body
        ):
            held = held_ranges((await load_holds_many(session, [item.id]))[item.id])
        changes = _copy_fields(body, item, held)
        if given_tags is not None:
            try:
                changes["tags"] = clean_tags(
                    (changes.get("type") or item.type).value, given_tags
                )
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            changes["tags_edited"] = True
            changes["tag_attempts"] = 0
        elif "type" in changes and changes["type"] != item.type:
            # The old type's tags mean nothing to the new one: a game is
            # worked out again from its snapshot, any other type starts bare.
            changes["tags_edited"] = False
            changes["tags"] = (
                game_tags(item.source_metadata)
                if changes["type"] == ItemType.GAME
                else []
            )
        if changes.get("favorite") is True and not item.favorite:
            await _require_favorite_slots(session, 1)
        relinked = any(
            field in changes and changes[field] != getattr(item, field)
            for field in ("external_source", "external_id")
        )
        # Looked up before the fields are set: a query autoflushes, and a
        # colliding re-link must reach _write_or_conflict as a 409, not a 500.
        if changes.get("type", item.type) != item.type and item.type == ItemType.MOVIE:
            # A film retyped away leaves the watch log; its watches stay.
            await watch_log.unlink_item(session, item)
        watch_title = (
            await watch_log.title_for_item(session, item)
            if "rating" in changes
            else None
        )
        for field, value in changes.items():
            setattr(item, field, value)
        if watch_title is not None:
            # A film linked to the watch log has one rating, kept by watch_log
            # on the title and the item together (#1061).
            await _write_or_conflict(session, session.flush)
            await watch_log.set_rating(session, watch_title, item.rating)
        if MARK_FIELDS & changes.keys() or "type" in changes:
            # Flushed through the conflict rule first, so a re-link onto a
            # match another row holds is a 409, as for any other write.
            await _write_or_conflict(session, session.flush)
            # An explicit read_to marks every owned issue up to it read.
            await sync_marks(session, item, from_read_to="read_to" in changes)
        if relinked and item.source_metadata:
            # A comic's issue snapshot belongs to the volume it was fetched
            # for; _apply_detail keeps it across a refresh, so a re-link has
            # to drop it or the new volume shows the old one's issues.
            item.source_metadata = {
                key: value
                for key, value in item.source_metadata.items()
                if key not in ISSUE_SNAPSHOT_KEYS
            }
        await _write_or_conflict(session, session.commit)
        if "is_public" in payload.model_fields_set:
            _visibility_changed()
        await session.refresh(item)
        await _mark_excluded(session, [item])
        return item

    @router.post("/{item_id}/pin", response_model=ItemOut)
    async def pin_item(
        item_id: uuid.UUID,
        today: date | None = Query(
            None,
            description="The owner's local date (localToday()), which dates "
            "the run the pin opens; the server's UTC date when absent.",
        ),
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Commits to a game: Up next.

        One transaction: any other pin is cleared, this game is pinned and
        marked in progress (started today unless a start date exists), and a
        pinned event is recorded. A route of its own rather than a PATCH field,
        because it changes another row and writes an event.
        """
        server_today = playthroughs.server_today()
        if today is not None:
            # The status route dates its moves the same way, so the
            # misclick rule's "started today" compares like with like.
            try:
                playthroughs.check_today(today, server_today)
            except playthroughs.PlaythroughError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
        item = await _load(session, item_id)
        if item.owned_format == OwnedFormat.NONE:
            raise HTTPException(
                status_code=422,
                detail="Up next is for games you own; this one is on the want list.",
            )
        await session.execute(
            update(Item)
            .where(Item.pinned_at.is_not(None), Item.id != item_id)
            .values(pinned_at=None)
        )
        item.pinned_at = datetime.now(UTC)
        await playthroughs.apply_status(
            session, item, ItemStatus.ACTIVE, today or server_today
        )
        session.add(PickEvent(item_id=item_id, action=PickAction.PINNED))
        await session.commit()
        await session.refresh(item)
        await _mark_excluded(session, [item])
        logger.info("pinned %s as up next", item_id)
        return item

    async def _respond(session: AsyncSession, item: Item) -> Item:
        await session.commit()
        await session.refresh(item)
        await _mark_excluded(session, [item])
        return item

    def _refused(error: playthroughs.PlaythroughError) -> HTTPException:
        return HTTPException(status_code=422, detail=str(error))

    @router.post("/{item_id}/status", response_model=ItemOut)
    async def set_status(
        item_id: uuid.UUID,
        payload: StatusIn,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Moves the item to a status, writing its playthroughs.

        The one way a status changes after creation (playthroughs.py). The
        client's `today` dates the move, so a late-evening finish lands on
        the owner's day, within a day of the server's; `on` backdates a
        Wrap up to earlier in the week, and `note` is its one line.
        """
        try:
            playthroughs.check_today(payload.today, playthroughs.server_today())
        except playthroughs.PlaythroughError as error:
            raise _refused(error) from error
        item = await _load(session, item_id, lock=True)
        # A film linked to the watch log moves through watch_log, which logs
        # the run a finish writes (#1061); everything else as before.
        title = await watch_log.title_for_item(session, item)
        if title is not None:
            # Lock order everywhere: the item, then its title (#1062).
            title = await watch_log.lock_title_row(session, title)
        try:
            if title is not None:
                await watch_log.item_status(
                    session,
                    item,
                    title,
                    payload.status,
                    payload.today,
                    on=payload.on,
                    note=payload.note,
                )
            else:
                await playthroughs.apply_status(
                    session,
                    item,
                    payload.status,
                    payload.today,
                    on=payload.on,
                    note=payload.note,
                )
        except playthroughs.PlaythroughError as error:
            raise _refused(error) from error
        return await _respond(session, item)

    @router.post("/{item_id}/playthroughs", response_model=ItemOut, status_code=201)
    async def add_playthrough(
        item_id: uuid.UUID,
        payload: PastPlaythroughIn,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Records a past finished run, numbered below any open one."""
        item = await _load(session, item_id, lock=True)
        title = await watch_log.title_for_item(session, item)
        if title is not None:
            # Lock order everywhere: the item, then its title (#1062).
            title = await watch_log.lock_title_row(session, title)
        try:
            if title is not None:
                await watch_log.item_add_past(
                    session, item, title, payload.started_on, payload.finished_on
                )
            else:
                await playthroughs.add_past(
                    session, item, payload.started_on, payload.finished_on
                )
        except playthroughs.PlaythroughError as error:
            raise _refused(error) from error
        return await _respond(session, item)

    @router.patch("/{item_id}/playthroughs/{number}", response_model=ItemOut)
    async def edit_playthrough(
        item_id: uuid.UUID,
        number: int,
        payload: PlaythroughDatesIn,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Corrects a run's dates. Its outcome changes only by status."""
        changes = payload.model_dump(exclude_unset=True)
        if not changes:
            raise HTTPException(status_code=422, detail="Nothing to change.")
        item = await _load(session, item_id, lock=True)
        title = await watch_log.title_for_item(session, item)
        if title is not None:
            # Lock order everywhere: the item, then its title (#1062).
            title = await watch_log.lock_title_row(session, title)
        try:
            if title is not None:
                await watch_log.item_edit_dates(session, item, title, number, changes)
            else:
                await playthroughs.edit_dates(session, item, number, changes)
        except LookupError as error:
            raise HTTPException(status_code=404, detail=NO_RUN) from error
        except playthroughs.PlaythroughError as error:
            raise _refused(error) from error
        return await _respond(session, item)

    @router.delete("/{item_id}/playthroughs/{number}", response_model=ItemOut)
    async def delete_playthrough(
        item_id: uuid.UUID,
        number: int,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Deletes a closed run. Numbers are history: none is renumbered."""
        item = await _load(session, item_id, lock=True)
        title = await watch_log.title_for_item(session, item)
        if title is not None:
            # Lock order everywhere: the item, then its title (#1062).
            title = await watch_log.lock_title_row(session, title)
        try:
            if title is not None:
                await watch_log.item_delete_run(session, item, number)
            else:
                await playthroughs.delete_run(session, item, number)
        except LookupError as error:
            raise HTTPException(status_code=404, detail=NO_RUN) from error
        except playthroughs.PlaythroughError as error:
            raise _refused(error) from error
        return await _respond(session, item)

    @router.delete("/{item_id}/pin", response_model=ItemOut)
    async def unpin_item(
        item_id: uuid.UUID,
        session: AsyncSession = Depends(get_session),
    ) -> Item:
        """Clears Up next. The game keeps its status and start date."""
        item = await _load(session, item_id)
        item.pinned_at = None
        await session.commit()
        await session.refresh(item)
        await _mark_excluded(session, [item])
        return item

    @router.post("/{item_id}/redo", response_model=RedoOut)
    async def redo_item(
        item_id: uuid.UUID,
        session: AsyncSession = Depends(get_session),
    ) -> RedoOut:
        """Sends a row back through intake: one entry, asking for a check,
        in the newest shelf sitting of the item's kind (or a new one), and
        the item is deleted, all in one transaction. The entry carries the
        item's title and external match so it can be kept or changed."""
        item = await _load(session, item_id)
        kind = item.type.value
        sitting = (
            await session.scalars(
                select(IntakeSitting)
                .where(IntakeSitting.area == IntakeArea.SHELF)
                .where(IntakeSitting.kind == kind)
                .order_by(IntakeSitting.updated_at.desc(), IntakeSitting.id)
                .limit(1)
            )
        ).first()
        if sitting is None:
            sitting = IntakeSitting(area=IntakeArea.SHELF, kind=kind)
            session.add(sitting)
        # Open on Check, where the entry waits, and move the sitting to the
        # front so the next redo lands beside this one.
        sitting.step = "check"
        sitting.updated_at = func.now()
        chosen = None
        candidates: list[dict] = []
        if item.external_source and item.external_id:
            chosen = {
                "title": item.title,
                "external_source": item.external_source,
                "external_id": item.external_id,
                "year": item.year,
                "cover_url": item.cover_url,
                "creator": item.creator,
            }
            # Check builds its options from `candidates`, so the old match is
            # listed there too, in the importer's candidate shape.
            candidates = [{**chosen, "thumbnail_url": item.cover_url}]
        await session.flush()
        entry = IntakeEntry(
            sitting_id=sitting.id,
            kind=kind,
            state=IntakeEntryState.CHECK,
            payload={
                "detected_title": item.title,
                "detected_year": item.year,
                "reason": "Sent back to match again",
            },
            chosen=chosen,
            candidates=candidates,
        )
        session.add(entry)
        await session.delete(item)
        await session.commit()
        _visibility_changed()
        return RedoOut(sitting_id=sitting.id, entry_id=entry.id)

    # response_model=None: a bare 204 with no body.
    @router.delete("/{item_id}", status_code=204, response_model=None)
    async def delete_item(
        item_id: uuid.UUID,
        session: AsyncSession = Depends(get_session),
    ) -> Response:
        """Removes one item, or 404 if it never existed."""
        item = await _load(session, item_id)
        await session.delete(item)
        await session.commit()
        _visibility_changed()
        return Response(status_code=204)

    return router
