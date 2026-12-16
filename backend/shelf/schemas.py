"""Request and response bodies for the items routes."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from models import (
    ComicShelfFormat,
    Completeness,
    FormatSource,
    Item,
    ItemStatus,
    ItemType,
    MovieDiscFormat,
    OwnedFormat,
    PhysicalFormat,
)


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
    # A comic series (comics/domain.py canonicalises the ranges and refuses them on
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
    # A comic series (comics/domain.py canonicalises the ranges and refuses them on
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
    # A comic's run against its snapshot (comics.domain.row_run); None otherwise.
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
