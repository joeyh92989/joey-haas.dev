"""The shelf tables: `items` and the slug listeners that fill it."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    event,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, Session, mapped_column, object_session

import item_slugs
from core.db_base import Base
from core.model_types import (
    ComicShelfFormat,
    FormatSource,
    PhysicalFormat,
    _enum_column,
)

if TYPE_CHECKING:
    from shelf.schemas import PlaythroughOut


class ItemType(str, enum.Enum):
    """What kind of thing an item is."""

    GAME = "game"
    MOVIE = "movie"
    COMIC = "comic"
    BOARDGAME = "boardgame"


class ItemStatus(str, enum.Enum):
    """Where the owner is with an item.

    There is deliberately no wishlist state: ownership is implied by the row
    existing. Adding one later means adding an explicit `owned` column, which is
    a clean migration rather than a reinterpretation of every existing row.
    """

    BACKLOG = "backlog"
    ACTIVE = "active"
    # Set aside, intend to return (migration 0011). Not an opinion about the
    # game: Play Next gives it no taste weight either way.
    PAUSED = "paused"
    FINISHED = "finished"
    ABANDONED = "abandoned"


class OwnedFormat(str, enum.Enum):
    """How a copy is held, orthogonal to progress status.

    NONE is the want list: tracked but not owned. Keeping this separate from
    ItemStatus is what lets the status enum go on meaning progress and nothing
    else -- the alternative, a `wishlist` status, would make every other status
    silently also mean "owned".
    """

    PHYSICAL = "physical"
    DIGITAL = "digital"
    SUBSCRIPTION = "subscription"
    BORROWED = "borrowed"
    NONE = "none"


class Completeness(str, enum.Enum):
    """How complete a cartridge-era copy is: collector vocabulary, not price."""

    LOOSE = "loose"
    BOXED = "boxed"
    CIB = "cib"
    SEALED = "sealed"


class MovieDiscFormat(str, enum.Enum):
    """A movie's best disc on the shelf (migration 0015)."""

    DVD = "dvd"
    BLURAY = "bluray"
    UHD = "uhd"


class Item(Base):
    """One thing in the collection, of any media type.

    Games, films, comics, and board games share a table because they differ in
    their metadata but not in what is done with them: own it, track progress,
    rate it. Per-source metadata arrives in a later sub-project.
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint(
            "rating IS NULL OR (rating >= 1 AND rating <= 10)",
            name="items_rating_range",
        ),
        Index("ix_items_type", "type"),
        Index("ix_items_status", "status"),
        # Partial so that manually-entered rows -- which have NULL on both
        # columns -- stay out of the constraint entirely. Without the
        # predicate the second manual row would collide with the first.
        Index(
            "ux_items_external",
            "external_source",
            "external_id",
            unique=True,
            postgresql_where=text(
                "external_source IS NOT NULL AND external_id IS NOT NULL"
            ),
        ),
        Index("ix_items_finished_at", "finished_at"),
        # Public shelf reads: where is_public and type = ? (public/shaping.py rank and
        # list queries).
        Index("ix_items_public_type", "is_public", "type"),
        # The pull list: where type = comic and following is true
        # (comics/routes.py). Partial, so the few followed rows are all it holds.
        Index(
            "ix_items_following",
            "following",
            postgresql_where=text("following IS TRUE"),
        ),
        # Partial so a row inserted by older code (no slug yet) stays out of it.
        Index(
            "ux_items_slug",
            "slug",
            unique=True,
            postgresql_where=text("slug IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # The item page's URL key (/shelf/<slug>/), item_slugs.py. Set at insert
    # and never changed by a retitle (shared links), so it is not a function
    # of `title`. Filled for every ORM insert by the listener at the foot of
    # this module; the bulk importer fills it itself.
    slug: Mapped[str | None] = mapped_column(Text, nullable=True)
    type: Mapped[ItemType] = mapped_column(
        Enum(
            ItemType, name="item_type", values_callable=lambda e: [m.value for m in e]
        ),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    status: Mapped[ItemStatus] = mapped_column(
        Enum(
            ItemStatus,
            name="item_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    rating: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    year: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    # Denormalized on purpose: director, developer, writer, or designer
    # depending on type. A creators table would buy normalization nobody in
    # this application is asking for.
    creator: Mapped[str | None] = mapped_column(String(300), nullable=True)
    # A full URL at the source's CDN. Covers are hotlinked, which is what TMDB
    # and IGDB document; Render's free disk is ephemeral, so a local cache
    # would be lost on every restart while still being a retention surface.
    cover_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    external_source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    external_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    favorite: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    started_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    finished_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    times_completed: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    # Nullable with no server default, deliberately. The create form requires a
    # choice and the photo importer sets `physical` on the rows it commits, so
    # a want-list row means the owner said so -- it is never the residue of a
    # column default that happened to be wrong for most rows.
    owned_format: Mapped[OwnedFormat | None] = mapped_column(
        Enum(
            OwnedFormat,
            name="owned_format",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=True,
    )
    # Named source_metadata, never metadata: that attribute is reserved by
    # SQLAlchemy's declarative base and shadowing it breaks the mapper.
    source_metadata: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    # The copy on the shelf, as distinct from the game it is a copy of
    # (migration 0003). Written only through formats.apply_copy_fields.
    release_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # The Play Next commitment; no writer until E8a.
    pinned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Backfilled from created_at by the migration: the collection was bulk
    # imported, so created_at says nothing about how long a game has waited.
    acquired_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    platform_id: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    # Resolved from platform_id on the server; never taken from a request.
    platform: Mapped[str | None] = mapped_column(String(60), nullable=True)
    physical_format: Mapped[PhysicalFormat | None] = _enum_column(
        PhysicalFormat, "physical_format"
    )
    format_source: Mapped[FormatSource | None] = _enum_column(
        FormatSource, "format_source"
    )
    cart_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # NULL reads as the home region (formats.HOME_REGION).
    region: Mapped[str | None] = mapped_column(String(4), nullable=True)
    completeness: Mapped[Completeness | None] = _enum_column(
        Completeness, "completeness"
    )
    # Comics (migration 0010). Range text in comics/domain.py's canonical form,
    # validated there on every write. Books are `comic_volumes` rows.
    # Skipped issues stay gaps on the run and leave only the pull list.
    issues_owned: Mapped[str | None] = mapped_column(Text, nullable=True)
    issues_skipped: Mapped[str | None] = mapped_column(Text, nullable=True)
    read_to: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    shelf_format: Mapped[ComicShelfFormat | None] = _enum_column(
        ComicShelfFormat, "comic_shelf_format"
    )
    # Movies only (intake, D1): the best disc owned. Public, no filter chip.
    disc_format: Mapped[MovieDiscFormat | None] = _enum_column(
        MovieDiscFormat, "movie_disc_format"
    )
    # When the issue sync last walked this series (comic_issues); NULL = never.
    # The sync takes the stalest first.
    issues_synced_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    # On the pull list. Separate from owning: a followed-only series is a
    # private want row (owned_format none, is_public false).
    following: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Curated tags (migration 0018, tags.py): [{group, tag}] from the type's
    # vocabulary. tags_edited is set when the owner saves them; nothing
    # regenerates an edited row.
    tags: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    tags_edited: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # A one-line opinion shown on the item's page and as a list entry's
    # fallback (migration 0036). Public wherever the item is; 200 characters.
    take: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Unusable model answers the comic tag job got for this series (migration
    # 0019); at TAG_ATTEMPT_LIMIT it stops asking. Never public.
    tag_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    if TYPE_CHECKING:
        # Not columns: shelf/items_routes.py sets these on the loaded row for ItemOut to
        # read (from_attributes). Declared for the type checker only.
        comic_run: dict | None
        play_next_excluded: bool
        playthroughs: list[PlaythroughOut]


# --- Item slugs (migration 0029) ----------------------------------------------


@event.listens_for(Item, "before_insert")
def _fill_item_slug(mapper, connection, target: Item) -> None:
    """Gives every ORM-inserted item a slug, so no creation path can leave one
    NULL. `before_insert` runs for the whole flush before any row is written,
    so slugs handed out in this flush are remembered on the session; the rest
    are checked against the table."""
    if target.slug:
        return
    if target.id is None:
        target.id = uuid.uuid4()
    session = object_session(target)
    pending: set[str] = (
        session.info.setdefault("pending_item_slugs", set())
        if session is not None
        else set()
    )
    column = Item.__table__.c.slug

    def taken(candidate: str) -> bool:
        if candidate in pending:
            return True
        found = connection.execute(select(column).where(column == candidate))
        return found.first() is not None

    kind = target.type.value if isinstance(target.type, ItemType) else target.type
    slug = item_slugs.unique_slug(target.title, str(kind or "item"), target.id, taken)
    target.slug = slug
    pending.add(slug)


@event.listens_for(Session, "after_flush_postexec")
def _forget_pending_slugs(session, flush_context) -> None:
    session.info.pop("pending_item_slugs", None)


@event.listens_for(Session, "after_soft_rollback")
def _forget_pending_slugs_on_rollback(session, previous_transaction) -> None:
    """A flush that fails never reaches `after_flush_postexec`; its rolled-back
    slugs would stay marked taken for the rest of the session (#968). Fires for
    savepoint rollbacks too."""
    session.info.pop("pending_item_slugs", None)
