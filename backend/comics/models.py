"""The comics tables: followed-series issues, volumes and volume contents."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, validates

from core.db_base import Base


class ComicIssue(Base):
    """One issue of a followed series, as the public issue pages show it.

    The Comic Vine fields are written only by `comics.issues.upsert_issues`;
    the marks (`owned`, `read`, `skipped`) only by `comics.store.sync_marks`. A row
    with a null `cv_id` is a stub: a book I hold or skipped that Comic Vine
    has not synced. The rows go with their series. `description` is cleaned
    paragraphs, never HTML.
    """

    __tablename__ = "comic_issues"
    __table_args__ = (
        CheckConstraint("read OR read_on IS NULL", name="comic_issues_read_on"),
    )

    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("items.id", ondelete="CASCADE"),
        primary_key=True,
    )
    number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    cv_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    name: Mapped[str | None] = mapped_column(Text, nullable=True)
    store_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    cover_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    cover_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    large_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    fetched_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    owned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    skipped: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Migration 0052: the day it was read, when known; only on a read issue.
    read_on: Mapped[date | None] = mapped_column(Date, nullable=True)


class ComicVolume(Base):
    """One book of a title: a trade, hardcover, omnibus, compendium or OGN.

    Migration 0021 (docs/planning/2026-11-17-comics-book-first-design.md). A
    title is an `items` row; its volumes go with it. `slug` is unique per
    title (`ed-<from>-<to>` for rows copied from the legacy `items.editions`
    column, so old edition URLs keep working; `vol-<n>` for new ones). `kind` is
    the mapped format and `kind_raw` the original free text, never lost. The legacy
    `items.editions` column is unmapped and is dropped by a later migration (0026).
    """

    __tablename__ = "comic_volumes"
    __table_args__ = (
        UniqueConstraint("item_id", "slug", name="comic_volumes_item_slug"),
        CheckConstraint(
            "kind IN ('trade', 'hardcover', 'omnibus', 'compendium', 'ogn')",
            name="comic_volumes_kind",
        ),
        CheckConstraint("read OR read_on IS NULL", name="comic_volumes_read_on"),
        Index("ix_comic_volumes_item_position", "item_id", "position"),
        # Migration 0023: one volume per intake entry, so committing an entry
        # twice finds its volume. Volumes with no entry are left out.
        Index(
            "ux_comic_volumes_intake_entry",
            "intake_entry_id",
            unique=True,
            postgresql_where=text("intake_entry_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    slug: Mapped[str] = mapped_column(Text, nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    kind_raw: Mapped[str | None] = mapped_column(Text, nullable=True)
    line_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    isbn: Mapped[str | None] = mapped_column(Text, nullable=True)
    pages: Mapped[int | None] = mapped_column(Integer, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    cover_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    large_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    cv_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    owned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Migration 0052: the day it was read, when known; only on a read book.
    read_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Migration 0022: true once the admin edited the volume by hand; the
    # compat shim never overwrites, repositions or deletes such a volume.
    edited: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Migration 0023: the intake entry this volume was committed from. No
    # foreign key: the entry goes with its sitting, the volume stays.
    intake_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # The one choke point for every ORM write path: unread means no date.
    @validates("read")
    def _clear_read_on(self, _key: str, value: bool) -> bool:
        if value is False:
            self.read_on = None
        return value


class ComicVolumeCollect(Base):
    """One entry of a volume's contents: a series name and issue text as
    written (`#1-6, Annual 1`). The link to a synced run (`item_id` plus
    `from_number`/`to_number`) is optional; both numbers null means text
    only. Two volumes may collect the same issues: nothing is unique across
    volumes. The link goes null if the run is deleted; the text stays.
    """

    __tablename__ = "comic_volume_collects"
    __table_args__ = (
        CheckConstraint(
            "source IN ('migrated', 'typed', 'parsed', 'photo', 'metron')",
            name="comic_volume_collects_source",
        ),
        Index("ix_comic_volume_collects_volume_position", "volume_id", "position"),
        Index("ix_comic_volume_collects_item", "item_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    volume_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("comic_volumes.id", ondelete="CASCADE"),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    series_name: Mapped[str] = mapped_column(Text, nullable=False)
    issue_text: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("items.id", ondelete="SET NULL"), nullable=True
    )
    from_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    to_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
