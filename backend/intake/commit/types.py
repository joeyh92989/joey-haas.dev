from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import (
    format_ranges,
    held_ranges,
    owned_set,
)
from comics.store import load_holds, load_holds_many, run_for_items
from models import (
    IntakeEntryState,
    IntakePhotoState,
    Item,
)

S = IntakeEntryState
WRITTEN = frozenset({S.EXACT, S.READY, S.TYPED})
KEPT = frozenset({S.CHECK, S.PROBABLE, S.READING})
P = IntakePhotoState
WAITING_PHOTOS = frozenset({P.UPLOADED, P.READING, P.FAILED})

# Intake's own words for a 409 (spec: never the catalogue-lock wording).
SITTING_GONE = (
    "This sitting has already been added or discarded, perhaps on another device."
)
NOTHING_TO_ADD = (
    "Nothing in this sitting is ready to add yet; the rest is still to check."
)
PHOTOS_STILL_WAITING = (
    "Nothing in this sitting is ready to add yet; its photos are still being read."
)


class SittingGone(Exception):
    """The sitting was committed or discarded already (a second device)."""


class NothingToAdd(Exception):
    """Every entry left is still to check: a commit would change nothing."""

    detail = NOTHING_TO_ADD


class PhotosStillWaiting(NothingToAdd):
    """No entry to add yet while photos still wait to be read."""

    detail = PHOTOS_STILL_WAITING


@dataclass(frozen=True)
class Refusal:
    """A row the write rules refuse, mapped to its entry and, when one field
    alone is at fault, that field."""

    entry_id: uuid.UUID
    field: str | None
    message: str

    def as_json(self) -> dict[str, Any]:
        """The page's view: the entry's id as text."""
        return {
            "entry_id": str(self.entry_id),
            "field": self.field,
            "message": self.message,
        }


@dataclass
class SeriesGrew:
    """One series already on the shelf that a commit wrote issues to: the
    issues it gained and those it held already (loose or in an edition),
    against its run before the write. Made before the write; `after` is
    filled in once Got it's rule has run."""

    item: Item
    before: dict[str, Any]
    added: list[int]
    already: list[int]
    # The issues held before the write: what a caller judges gains against.
    held: set[int] = field(default_factory=set)
    books_added: list[dict] = field(default_factory=list)
    after_owned_text: str = ""

    @classmethod
    async def before_write(
        cls, session: AsyncSession, item: Item, issues: set[int]
    ) -> SeriesGrew:
        """The run is the owned volumes', as the row stood before this write."""
        holds = await load_holds(session, item.id)
        ranges = held_ranges(holds)
        held = owned_set(item.issues_owned, ranges)
        return cls(
            item=item,
            before=(await run_for_items(session, [item], {item.id: holds}))[item.id],
            added=sorted(issues - held),
            already=sorted(issues & held),
            held=held,
        )

    @staticmethod
    async def after_write_many(session: AsyncSession, grown: list[SeriesGrew]) -> None:
        """Called after `sync_marks`, so the volumes carry what was written.
        One holds read for every series."""
        holds = await load_holds_many(session, [g.item.id for g in grown])
        for grew in grown:
            ranges = held_ranges(holds[grew.item.id])
            grew.after_owned_text = format_ranges(
                owned_set(grew.item.issues_owned, ranges)
            )

    async def after_write(self, session: AsyncSession) -> None:
        """`after_write_many` for one series."""
        await self.after_write_many(session, [self])

    def as_json(self) -> dict[str, Any]:
        return {
            "item_id": str(self.item.id),
            "title": self.item.title,
            "is_public": self.item.is_public,
            "cover_url": self.item.cover_url,
            "before": {
                "owned": self.before["owned"],
                "released": self.before["released"],
            },
            "ongoing": self.before["ongoing"],
            "added": self.added,
            "already": self.already,
            "books_added": self.books_added,
            "after_owned_text": self.after_owned_text,
        }


@dataclass
class SittingCommit:
    """What a commit did, as Done shows it (AC 8), and the new item ids."""

    added: int = 0
    already_owned: int = 0
    issues_added: int = 0
    skipped_kept: int = 0
    photos_empty: int = 0
    photos_waiting: int = 0
    # Seed-file pieces written without a photograph (never fetched, or the
    # fetch failed), and the file's own counts for Done (None: no file).
    images_missing: int = 0
    file_import: dict[str, int] | None = None
    refused: list[Refusal] = field(default_factory=list)
    created: list[uuid.UUID] = field(default_factory=list)
    series_grew: list[SeriesGrew] = field(default_factory=list)
    # Comic series this commit created that brought issues or typed books:
    # {title, cover_url, issues, books}, for Done's "adds #1-4" lines.
    series_new: list[dict[str, Any]] = field(default_factory=list)
    # Volumes this commit wrote (a collected book is a volume), and the
    # titles it made to hold them (a book with no series on the shelf).
    volumes_new: list[dict[str, Any]] = field(default_factory=list)
    titles_created: list[dict[str, Any]] = field(default_factory=list)

    def as_json(self) -> dict[str, Any]:
        """The route's answer."""
        return {
            "series_new": self.series_new,
            "volumes_new": self.volumes_new,
            "titles_created": self.titles_created,
            "added": self.added,
            "already_owned": self.already_owned,
            "issues_added": self.issues_added,
            "series_grew": [grew.as_json() for grew in self.series_grew],
            "skipped_kept": self.skipped_kept,
            "photos_empty": self.photos_empty,
            "photos_waiting": self.photos_waiting,
            "images_missing": self.images_missing,
            "file_import": self.file_import,
            "refused": [refusal.as_json() for refusal in self.refused],
        }
