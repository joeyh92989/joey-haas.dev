"""Database models for the media collection tracker."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    CHAR,
    DDL,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    event,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import (
    DeclarativeBase,
    Mapped,
    Session,
    defer,
    mapped_column,
    object_session,
)

import item_slugs

if TYPE_CHECKING:
    from items import PlaythroughOut


class Base(DeclarativeBase):
    """Declarative base for all models."""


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


class PhysicalFormat(str, enum.Enum):
    """What a physical copy actually is.

    GAME_CARD is every full-game cartridge (Switch, Switch 2, N64). A Game-Key
    Card is a cartridge holding only a download key, and a code in a box is a
    printed code: neither holds the game, which is the whole reason this is
    recorded. NULL means unknown or not physical and is never defaulted.
    """

    GAME_CARD = "game_card"
    GAME_KEY_CARD = "game_key_card"
    CODE_IN_BOX = "code_in_box"
    DISC = "disc"


class FormatSource(str, enum.Enum):
    """How physical_format was decided; derived server-side, never accepted.

    The full set ships with migration 0003 so the physical catalogue (E7c)
    does not have to alter the type. E7b writes only CART_ID and MANUAL.
    """

    CART_ID = "cart_id"
    PHOTO = "photo"
    REGISTRY = "registry"
    STORE_TEXT = "store_text"
    STORE_POLICY = "store_policy"
    PLATFORM_POLICY = "platform_policy"
    MANUAL = "manual"


class Completeness(str, enum.Enum):
    """How complete a cartridge-era copy is: collector vocabulary, not price."""

    LOOSE = "loose"
    BOXED = "boxed"
    CIB = "cib"
    SEALED = "sealed"


class ComicShelfFormat(str, enum.Enum):
    """How a comic run sits on the shelf (migration 0010)."""

    SINGLES = "singles"
    TRADES = "trades"
    OMNIBUS = "omnibus"


def _enum_column(
    enum_class: type[enum.Enum],
    name: str,
    nullable: bool = True,
    primary_key: bool = False,
):
    return mapped_column(
        Enum(enum_class, name=name, values_callable=lambda e: [m.value for m in e]),
        nullable=nullable,
        primary_key=primary_key,
    )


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
        # Public shelf reads: where is_public and type = ? (public.py rank and
        # list queries).
        Index("ix_items_public_type", "is_public", "type"),
        # The pull list: where type = comic and following is true
        # (comics_routes.py). Partial, so the few followed rows are all it holds.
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
    # Comics (migration 0010). Range text in comics.py's canonical form,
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
        # Not columns: items.py sets these on the loaded row for ItemOut to
        # read (from_attributes). Declared for the type checker only.
        comic_run: dict | None
        play_next_excluded: bool
        playthroughs: list[PlaythroughOut]


class PickAction(str, enum.Enum):
    """What happened to a game in Play Next."""

    SHOWN = "shown"
    SKIPPED = "skipped"
    NEVER = "never"
    PINNED = "pinned"


class PickEvent(Base):
    """One thing Play Next did or was told about a game (migration 0004).

    `shown` feeds the staleness decay, `skipped` a seven-day exclusion,
    `never` a permanent one (undone by deleting the event), and `pinned`
    records what was committed to. `slot` (migration 0009) is the slot a
    `shown` game was offered in; null for older rows and other actions.
    Deleted with its item.
    """

    __tablename__ = "pick_events"
    __table_args__ = (
        Index("ix_pick_events_item_action_created", "item_id", "action", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    action: Mapped[PickAction] = mapped_column(
        Enum(
            PickAction,
            name="pick_action",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    slot: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PlaythroughOutcome(str, enum.Enum):
    """How a closed playthrough ended. An open one has no outcome."""

    FINISHED = "finished"
    ABANDONED = "abandoned"


class Playthrough(Base):
    """One run of a game, opened and closed by status changes (migration 0011,
    `note` from 0012).

    `playthroughs.py` is the only writer: the status route, create, bulk
    create and the pin route all go through it, and it keeps the item's
    `started_at` (first start), `finished_at` (last finish) and
    `times_completed` (finished runs) in step in the same transaction.
    `outcome` is null while the run is open, and an item has at most one
    open run. `paused_on` is set while the game is Paused. Numbers are
    history: deleting a run never renumbers the rest. Deleted with its item.
    """

    __tablename__ = "playthroughs"
    __table_args__ = (
        UniqueConstraint("item_id", "number", name="uq_playthroughs_item_number"),
        Index(
            "ux_playthroughs_one_open",
            "item_id",
            unique=True,
            postgresql_where=text("outcome IS NULL"),
        ),
        Index("ix_playthroughs_finished_on", "finished_on"),
        CheckConstraint("number > 0", name="playthroughs_number_positive"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    number: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    started_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    finished_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    paused_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    outcome: Mapped[PlaythroughOutcome | None] = mapped_column(
        Enum(
            PlaythroughOutcome,
            name="playthrough_outcome",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=True,
    )
    # One line written as the run was closed or paused (migration 0012).
    # The owner's, like a journal day's note: never published.
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PlaySession(Base):
    """One day a game was played (migration 0007): the play journal.

    `minutes` is optional, and `note` is the owner's and never public: the
    public diary carries the date, the game and the minutes only. Deleted
    with its item.
    """

    __tablename__ = "play_sessions"
    __table_args__ = (
        CheckConstraint(
            "minutes IS NULL OR minutes > 0", name="play_sessions_minutes_positive"
        ),
        Index("ix_play_sessions_item_played", "item_id", "played_on"),
        Index("ix_play_sessions_played_on", "played_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    played_on: Mapped[date] = mapped_column(Date, nullable=False)
    minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


# --- Analytics (migration 0008) ----------------------------------------------
#
# First-party page views from the public beacon (analytics_routes.py). No row
# holds an IP address or a user agent: a visitor is a hash salted per UTC day,
# so the same person cannot be followed from one day to the next.


class PageView(Base):
    """One accepted beacon: a public page viewed. Kept 90 days, then deleted
    by the nightly rollup once `daily_stats` holds its day."""

    __tablename__ = "page_views"
    __table_args__ = (
        CheckConstraint(
            "device IN ('desktop', 'phone', 'tablet')", name="page_views_device_known"
        ),
        Index("ix_page_views_day", "day"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    day: Mapped[date] = mapped_column(Date, nullable=False)
    path: Mapped[str] = mapped_column(Text, nullable=False)
    # A hostname only; NULL is a direct visit or a same-site navigation.
    referrer_host: Mapped[str | None] = mapped_column(Text, nullable=True)
    device: Mapped[str] = mapped_column(Text, nullable=False)
    visitor_hash: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DailyStat(Base):
    """A finished day's counts for one value of one dimension.

    `dimension` is total, path, referrer or device; `value` is the path, the
    referrer host ('' for direct), the device, or '' for the total. Visitors
    are counted per row, because distinct visitors do not add up across rows:
    the total row is the only true count of a day's visitors.
    """

    __tablename__ = "daily_stats"
    __table_args__ = (
        CheckConstraint(
            "dimension IN ('total', 'path', 'referrer', 'device')",
            name="daily_stats_dimension_known",
        ),
    )

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    dimension: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[str] = mapped_column(Text, primary_key=True)
    views: Mapped[int] = mapped_column(Integer, nullable=False)
    visitors: Mapped[int] = mapped_column(Integer, nullable=False)


# --- The physical catalogue (migration 0005) --------------------------------
#
# What exists physically, and as what, for games the owner does not own. Rows
# are written by physical_sources; nothing here is ever public.


class ReleasePrecision(str, enum.Enum):
    """How much of a release date is known: "Q4 2026" is not October 1st."""

    DAY = "day"
    MONTH = "month"
    QUARTER = "quarter"
    YEAR = "year"


class ListingAvailability(str, enum.Enum):
    """Whether a store listing can be bought now, later, or not at all.

    ARCHIVED is a listing a successful refresh no longer saw; it is kept, never
    deleted, so its match and format survive a store re-listing it.
    """

    PREORDER = "preorder"
    IN_STOCK = "in_stock"
    SOLD_OUT = "sold_out"
    ARCHIVED = "archived"


class MatchConfidence(str, enum.Enum):
    """How a catalogue title was matched to an IGDB game."""

    EXACT = "exact"
    PROBABLE = "probable"
    UNCERTAIN = "uncertain"
    MANUAL = "manual"


class MatchDecision(str, enum.Enum):
    """Who decided a catalogue match; PENDING rows are the Needs match queue."""

    AUTO = "auto"
    MANUAL = "manual"
    IGNORED = "ignored"
    PENDING = "pending"


def _now_column():
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CatalogueGame(Base):
    """One IGDB game the catalogue knows: the only place its IGDB data lives.

    Stored once per game rather than copied onto every edition and listing,
    because Discover scores per game.
    """

    __tablename__ = "catalogue_games"

    igdb_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    cover_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    release_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    hypes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # The E7b snapshot, as sources.igdb.fetch_many returns it.
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    fetched_at: Mapped[datetime] = _now_column()


class PhysicalEdition(Base):
    """One registry edition, or one platform-policy game. Stores never write it.

    Keyed by (source, source_ref); see physical_sources for how each source
    builds its ref. Absent from a successful, non-short run for its source it
    gets retired_at, and reappearing clears it; rows are never deleted.
    """

    __tablename__ = "physical_editions"
    __table_args__ = (
        UniqueConstraint("source", "source_ref", name="ux_physical_editions_source"),
        Index("ix_physical_editions_igdb_platform", "igdb_id", "platform_id"),
        # The resolver's join to catalogue_matches on the title key (resolve.py).
        Index("ix_physical_editions_title_platform", "title_normalized", "platform_id"),
        Index(
            "ix_physical_editions_live_platform_region",
            "platform_id",
            "region",
            postgresql_where=text("retired_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    source_ref: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    title_normalized: Mapped[str] = mapped_column(String(500), nullable=False)
    platform_id: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    platform: Mapped[str] = mapped_column(String(60), nullable=False)
    region: Mapped[str] = mapped_column(String(4), nullable=False)
    # NULL is "announced, card type not listed yet" and is never defaulted:
    # every pool filters IS DISTINCT FROM false.
    is_physical: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    physical_format: Mapped[PhysicalFormat | None] = _enum_column(
        PhysicalFormat, "physical_format"
    )
    format_source: Mapped[FormatSource | None] = _enum_column(
        FormatSource, "format_source"
    )
    cart_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    publisher: Mapped[str | None] = mapped_column(Text, nullable=True)
    editions: Mapped[str | None] = mapped_column(Text, nullable=True)
    ns1_compatible: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    release_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    release_precision: Mapped[ReleasePrecision | None] = _enum_column(
        ReleasePrecision, "release_precision"
    )
    igdb_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("catalogue_games.igdb_id", ondelete="SET NULL"),
        nullable=True,
    )
    first_seen_at: Mapped[datetime] = _now_column()
    last_seen_at: Mapped[datetime] = _now_column()
    retired_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class StoreListing(Base):
    """One platform variant of one product on one store.

    Keyed on the variant, never the handle (Premium Edition reuses handles).
    Unseen in a successful, non-short run for its store it becomes ARCHIVED;
    rows are never deleted.
    """

    __tablename__ = "store_listings"
    __table_args__ = (
        UniqueConstraint("store", "variant_id", name="ux_store_listings_variant"),
        Index("ix_store_listings_igdb_platform", "igdb_id", "platform_id"),
        # The resolver's join to catalogue_matches on the title key (resolve.py).
        Index("ix_store_listings_title_platform", "title_normalized", "platform_id"),
        Index("ix_store_listings_store_availability", "store", "availability"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    store: Mapped[str] = mapped_column(String(40), nullable=False)
    store_product_id: Mapped[str] = mapped_column(String(40), nullable=False)
    variant_id: Mapped[str] = mapped_column(String(40), nullable=False)
    handle: Mapped[str] = mapped_column(Text, nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    region: Mapped[str] = mapped_column(String(4), nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    title_normalized: Mapped[str] = mapped_column(String(500), nullable=False)
    edition_label: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # NULL means the platform could not be read: the row goes to Needs match.
    platform_id: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    platform: Mapped[str | None] = mapped_column(String(60), nullable=True)
    is_game: Mapped[bool] = mapped_column(Boolean, nullable=False)
    collections_seen: Mapped[list] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    price: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    currency: Mapped[str] = mapped_column(CHAR(3), nullable=False)
    availability: Mapped[ListingAvailability] = _enum_column(
        ListingAvailability, "listing_availability", nullable=False
    )
    preorder_closes_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    release_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    release_precision: Mapped[ReleasePrecision | None] = _enum_column(
        ReleasePrecision, "release_precision"
    )
    release_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    format_hint: Mapped[PhysicalFormat | None] = _enum_column(
        PhysicalFormat, "physical_format"
    )
    format_tier: Mapped[FormatSource | None] = _enum_column(
        FormatSource, "format_source"
    )
    format_evidence: Mapped[str | None] = mapped_column(Text, nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    igdb_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("catalogue_games.igdb_id", ondelete="SET NULL"),
        nullable=True,
    )
    # Enough to re-classify without refetching: product_type, tags, options,
    # this variant's fields, a body excerpt, html_checked_at.
    raw: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    first_seen_at: Mapped[datetime] = _now_column()
    last_seen_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class CatalogueMatch(Base):
    """The title-to-game decision, shared by every row with the same key.

    platform_id is 0 for rows with no platform, so the key is total. A manual
    link or an ignore survives the store re-listing the product.
    """

    __tablename__ = "catalogue_matches"
    __table_args__ = (
        # Needs-match queue: where decided_by = pending (physical_routes.py).
        Index("ix_catalogue_matches_decided_by", "decided_by"),
        # The resolver's join and anti-join on igdb_id (resolve.py).
        Index("ix_catalogue_matches_igdb", "igdb_id"),
    )

    title_normalized: Mapped[str] = mapped_column(String(500), primary_key=True)
    platform_id: Mapped[int] = mapped_column(
        SmallInteger, primary_key=True, autoincrement=False
    )
    # No foreign key: an auto match is decided before its game row is fetched.
    igdb_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    match_confidence: Mapped[MatchConfidence | None] = _enum_column(
        MatchConfidence, "match_confidence"
    )
    decided_by: Mapped[MatchDecision] = _enum_column(
        MatchDecision, "match_decision", nullable=False
    )
    # The top three SourceResults of the last search, so Needs match
    # pre-selects without a new IGDB call.
    candidates: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    decided_at: Mapped[datetime] = _now_column()


class CatalogueRun(Base):
    """One refresh of one source, or one resolve batch: what the status page reads."""

    __tablename__ = "catalogue_runs"
    __table_args__ = (
        Index("ix_catalogue_runs_source_started", "source", text("started_at DESC")),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    source: Mapped[str] = mapped_column(String(40), nullable=False)
    started_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # NULL while the run is in progress.
    ok: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    rows_seen: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    rows_changed: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    rows_retired: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    items_synced: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    unresolved_remaining: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    short_run: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    # A list of {code, detail}: robots_disallowed, empty_collection, ...
    errors: Mapped[list] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )


class RecommendationKind(str, enum.Enum):
    DISCOVER = "discover"
    RADAR = "radar"


class ReasonSource(str, enum.Enum):
    MODEL = "model"
    TEMPLATE = "template"


class RecommendationStatus(str, enum.Enum):
    PENDING = "pending"
    WANTED = "wanted"
    DISMISSED = "dismissed"
    OWNED = "owned"
    SKIPPED = "skipped"


class Recommendation(Base):
    """A suggestion from Radar (E8c) or Discover (E8b), and what the owner
    decided about it. Dismissed, wanted and owned exclude the game from both
    kinds; skipped never does."""

    __tablename__ = "recommendations"
    __table_args__ = (
        UniqueConstraint(
            "kind",
            "external_source",
            "external_id",
            "platform_id",
            name="ux_recommendations_game",
        ),
        Index("ix_recommendations_kind_status", "kind", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    kind: Mapped[RecommendationKind] = _enum_column(
        RecommendationKind, "recommendation_kind", nullable=False
    )
    type: Mapped[ItemType] = mapped_column(
        Enum(
            ItemType, name="item_type", values_callable=lambda e: [m.value for m in e]
        ),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    year: Mapped[int | None] = mapped_column(SmallInteger)
    release_date: Mapped[date | None] = mapped_column(Date)
    external_source: Mapped[str] = mapped_column(String(20), nullable=False)
    external_id: Mapped[str] = mapped_column(String(50), nullable=False)
    cover_url: Mapped[str | None] = mapped_column(Text)
    # The reasons, one per line.
    reason: Mapped[str | None] = mapped_column(Text)
    reason_source: Mapped[ReasonSource] = _enum_column(
        ReasonSource, "reason_source", nullable=False
    )
    # The owner's item ids behind the reasons.
    based_on: Mapped[list] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    score: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    batch_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    generated_at: Mapped[datetime] = _now_column()
    status: Mapped[RecommendationStatus] = _enum_column(
        RecommendationStatus, "recommendation_status", nullable=False
    )
    platform_id: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    platform: Mapped[str | None] = mapped_column(String(60))
    physical_format: Mapped[PhysicalFormat | None] = _enum_column(
        PhysicalFormat, "physical_format"
    )
    format_source: Mapped[FormatSource | None] = _enum_column(
        FormatSource, "format_source"
    )
    format_note: Mapped[str | None] = mapped_column(Text)
    listing_ids: Mapped[list] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    # Radar: lane, section, release precision, hype, store lines (admin only).
    source_metadata: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )


# --- The forecast (migration 0013) -------------------------------------------


class WeatherHour(Base):
    """One forecast hour for a gridpoint (migration 0013), written only by
    the weather job (`weather_routes.py`) and read by the Closet's Today
    (`weather.hours_for_day`). `precip_pct` is NULL when the forecast gives
    no probability."""

    __tablename__ = "weather_hours"
    __table_args__ = (
        UniqueConstraint("gridpoint", "starts_at", name="ux_weather_hours_slot"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    gridpoint: Mapped[str] = mapped_column(String(40), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    temp_f: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    precip_pct: Mapped[int | None] = mapped_column(SmallInteger)
    wind_mph: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    short: Mapped[str] = mapped_column(String(120), nullable=False)
    fetched_at: Mapped[datetime] = _now_column()


# --- Closet (migration 0014, docs/planning/2026-11-09-outfit-design.md). ---


class GarmentCategory(str, enum.Enum):
    """The slot a garment fills in an outfit. Fixed in code, as the spec says."""

    OUTER = "outer"
    MID = "mid"
    TOP = "top"
    BOTTOM = "bottom"
    SHOES = "shoes"
    ACCESSORY = "accessory"


class GarmentStatus(str, enum.Enum):
    """Where a garment is. `untagged` until its details are set, by the model
    or by hand; `packed` is out of season with a `back_on` month."""

    UNTAGGED = "untagged"
    ACTIVE = "active"
    PACKED = "packed"
    LISTED = "listed"
    GONE = "gone"


class OutfitSource(str, enum.Enum):
    """How a worn outfit was chosen: the plan's lead, a swap, an alternative,
    or the owner's own."""

    PLANNED = "planned"
    SWAPPED = "swapped"
    ALTERNATIVE = "alternative"
    OWN = "own"


class GarmentTagSource(str, enum.Enum):
    """Who set a garment's details. NULL until either has: the tag queue takes
    only NULL, so a garment edited by hand is never retagged."""

    MODEL = "model"
    MANUAL = "manual"


class GarmentColorSource(str, enum.Enum):
    """Where a garment's `color_name` came from (migration 0020): the store's
    own wording, a hand edit, or the tagger's guess."""

    VENDOR = "vendor"
    MANUAL = "manual"
    MODEL = "model"


class GarmentProductSource(str, enum.Enum):
    """Where a garment's product record came from (migration 0020)."""

    STITCHFIX = "stitchfix"
    NORDSTROMRACK = "nordstromrack"
    MARINELAYER = "marinelayer"
    DUER = "duer"
    LINK = "link"
    MANUAL = "manual"


class GarmentOutcome(str, enum.Enum):
    """A Review decision (PR D)."""

    KEPT = "kept"
    PACKED = "packed"
    LISTED = "listed"
    SOLD = "sold"
    DONATED = "donated"


class GarmentFeedbackKind(str, enum.Enum):
    """Why a piece was turned down (migration 0033). `not_today`, `too_cold` and
    `too_warm` apply to one day; `never_for_occasion` to an occasion until
    removed."""

    NOT_TODAY = "not_today"
    NEVER_FOR_OCCASION = "never_for_occasion"
    TOO_COLD = "too_cold"
    TOO_WARM = "too_warm"


def _garment_fk(**kwargs):
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("garments.id", ondelete="CASCADE"),
        nullable=False,
        **kwargs,
    )


def _updated_column():
    return mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class Garment(Base):
    """One piece of clothing (migration 0014), written by `closet_routes.py`
    and the tag job (`closet_tag.py`).

    Every attribute is nullable because an upload creates the row before
    anything is known about it; `status` stays `untagged` until a hand save
    or the model fills the details. `seasons` is a list of month numbers
    (1-12) the garment is in season. The photo lives in `garment_images`, so
    no query here ever loads its bytes.
    """

    __tablename__ = "garments"
    __table_args__ = (
        CheckConstraint(
            "warmth IS NULL OR warmth BETWEEN 1 AND 5", name="garments_warmth_range"
        ),
        CheckConstraint(
            "formality IS NULL OR formality BETWEEN 1 AND 5",
            name="garments_formality_range",
        ),
        Index("ix_garments_status_created", "status", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    name: Mapped[str | None] = mapped_column(String(120))
    category: Mapped[GarmentCategory | None] = _enum_column(
        GarmentCategory, "garment_category"
    )
    subtype: Mapped[str | None] = mapped_column(String(60))
    brand: Mapped[str | None] = mapped_column(String(80))
    # The colour family ("red"); duplicate detection and filters key on it.
    primary_color: Mapped[str | None] = mapped_column(String(40))
    primary_hex: Mapped[str | None] = mapped_column(String(7))
    secondary_color: Mapped[str | None] = mapped_column(String(40))
    secondary_hex: Mapped[str | None] = mapped_column(String(7))
    # The store's own colour wording, verbatim (migration 0020), and who set it.
    color_name: Mapped[str | None] = mapped_column(String(80))
    color_source: Mapped[GarmentColorSource | None] = _enum_column(
        GarmentColorSource, "garment_color_source"
    )
    size: Mapped[str | None] = mapped_column(String(40))
    pattern: Mapped[str | None] = mapped_column(String(40))
    material: Mapped[str | None] = mapped_column(String(60))
    warmth: Mapped[int | None] = mapped_column(SmallInteger)
    formality: Mapped[int | None] = mapped_column(SmallInteger)
    seasons: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    notes: Mapped[str | None] = mapped_column(Text)
    acquired_on: Mapped[date | None] = mapped_column(Date)
    status: Mapped[GarmentStatus] = mapped_column(
        Enum(
            GarmentStatus,
            name="garment_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=GarmentStatus.UNTAGGED,
        server_default=text("'untagged'"),
    )
    # The first of the month a packed garment comes back.
    back_on: Mapped[date | None] = mapped_column(Date)
    tag_source: Mapped[GarmentTagSource | None] = _enum_column(
        GarmentTagSource, "garment_tag_source"
    )
    # Failed tag batches this garment was in; the queue stops at three.
    tag_attempts: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    # The formality scale this piece was tagged on (closet_tag.SCALE_VERSION);
    # a model-tagged piece below it is queued for a formality re-tag (#548).
    tag_scale: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=1, server_default="1"
    )
    # A print, picture, slogan or large logo covers the front (#550). NULL is
    # "not known" and scores as plain.
    graphic: Mapped[bool | None] = mapped_column(Boolean)
    # Laundry (migration 0038, #829): when the piece went in the hamper (NULL
    # is clean) and the day it was last washed.
    in_hamper_since: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_washed_on: Mapped[date | None] = mapped_column(Date)
    # What the owner paid (migration 0040, #838); NULL is "not recorded", and the
    # product's price stands in. The product's own price is never overwritten.
    paid: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


class GarmentImage(Base):
    """A garment's photo as a WebP, long edge at most 400px (migration 0014,
    `closet_images.py`). The original is never kept."""

    __tablename__ = "garment_images"

    garment_id: Mapped[uuid.UUID] = _garment_fk(primary_key=True)
    webp: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    width: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    height: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = _now_column()


class GarmentProduct(Base):
    """Where a garment was bought (migration 0020): one row per garment, kept
    apart so list queries never load the snapshot. `snapshot` is the store's
    product data as fetched at `fetched_at`."""

    __tablename__ = "garment_products"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk(unique=True)
    source: Mapped[GarmentProductSource | None] = _enum_column(
        GarmentProductSource, "garment_product_source"
    )
    url: Mapped[str | None] = mapped_column(Text)
    order_ref: Mapped[str | None] = mapped_column(String(80))
    store_item_no: Mapped[str | None] = mapped_column(String(80))
    title: Mapped[str | None] = mapped_column(Text)
    price: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    snapshot: Mapped[dict | None] = mapped_column(JSONB)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_column()


class Outfit(Base):
    """One outfit worn on a day (migration 0014; written from PR C's Wore
    this). `occasion` is a slug from the closet's occasion list; `not_this`
    is the reason a plan was turned down, kept as feedback."""

    __tablename__ = "outfits"
    __table_args__ = (Index("ix_outfits_worn_on", "worn_on"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    worn_on: Mapped[date] = mapped_column(Date, nullable=False)
    occasion: Mapped[str] = mapped_column(String(20), nullable=False)
    bike: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    source: Mapped[OutfitSource] = _enum_column(
        OutfitSource, "outfit_source", nullable=False
    )
    not_this: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = _now_column()


class OutfitGarment(Base):
    """A garment in an outfit, in the slot it filled (migration 0014)."""

    __tablename__ = "outfit_garments"
    __table_args__ = (
        # The primary key leads with outfit_id; deleting a garment cascades here.
        Index("ix_outfit_garments_garment", "garment_id"),
    )

    outfit_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("outfits.id", ondelete="CASCADE"),
        primary_key=True,
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk(primary_key=True)
    slot: Mapped[GarmentCategory] = _enum_column(
        GarmentCategory, "garment_category", nullable=False
    )


class Look(Base):
    """A saved outfit (migration 0044, #835): a name, optional tags and the
    pieces in `LookGarment`. `last_applied_on` is the day the owner applied it,
    not the day it was applied to. Listed by it, newest first."""

    __tablename__ = "looks"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    occasion: Mapped[str | None] = mapped_column(String(20))
    bike: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    note: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = _now_column()
    last_applied_on: Mapped[date | None] = mapped_column(Date)


class LookGarment(Base):
    """A garment in a look, in its slot (migration 0044): one piece per slot.
    A hard garment delete removes the slot (ON DELETE CASCADE)."""

    __tablename__ = "look_garments"
    __table_args__ = (
        # The primary key leads with look_id; deleting a garment cascades here.
        Index("ix_look_garments_garment", "garment_id"),
    )

    look_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("looks.id", ondelete="CASCADE"),
        primary_key=True,
    )
    slot: Mapped[GarmentCategory] = _enum_column(
        GarmentCategory, "garment_category", nullable=False, primary_key=True
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk()


class ClosetTrip(Base):
    """A saved trip (migration 0046, #846): the dates, the per-day inputs in
    `days`, the optional laundry interval, the generated `plan`, the owner's
    `swaps` and the packing list's `checked` items. No foreign keys: garments
    are referenced by id inside the JSON."""

    __tablename__ = "closet_trips"
    __table_args__ = (
        CheckConstraint("ends_on >= starts_on", name="ck_closet_trips_dates_ordered"),
        CheckConstraint(
            "laundry_every IS NULL OR laundry_every >= 1",
            name="ck_closet_trips_laundry_every_positive",
        ),
        Index("ix_closet_trips_starts_on", "starts_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[date] = mapped_column(Date, nullable=False)
    days: Mapped[list] = mapped_column(JSONB, nullable=False)
    laundry_every: Mapped[int | None] = mapped_column(Integer)
    plan: Mapped[dict | None] = mapped_column(JSONB)
    swaps: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    checked: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = _now_column()


class Wear(Base):
    """A garment worn on a day (migration 0014): one row per garment per
    day, whatever the outfit. The repeat rules and the cull read these."""

    __tablename__ = "wears"
    __table_args__ = (
        UniqueConstraint("garment_id", "worn_on", name="ux_wears_garment_day"),
        Index("ix_wears_worn_on", "worn_on"),
        # ON DELETE SET NULL from outfits: deleting an outfit finds its wears.
        Index("ix_wears_outfit", "outfit_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk()
    worn_on: Mapped[date] = mapped_column(Date, nullable=False)
    outfit_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("outfits.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = _now_column()


class OutfitPlanState(str, enum.Enum):
    PROJECTED = "projected"
    PINNED = "pinned"
    WORN = "worn"


class OutfitPlanQueue(str, enum.Enum):
    NONE = "none"
    WAITING = "waiting"
    RUNNING = "running"
    FAILED = "failed"


class OutfitPlan(Base):
    """A stored day plan (migration 0014; written from PR C), one per day x
    occasion x bike, overwritten by a re-plan. `body` holds the lead, the
    alternatives, the reasons, `ranked_by`, `model_note` and `planned_at`.
    `state` (migration 0034) is projected, pinned or worn. `queue_state`,
    `queue_attempts` and `queue_note` (migration 0035) track the model queue:
    a row stored without a model answer waits; an answer sets none."""

    __tablename__ = "outfit_plans"
    __table_args__ = (
        # The model queue and the pin/projection sweeps filter on state and
        # queue_state (closet_today_routes.py).
        Index("ix_outfit_plans_state_queue_day", "state", "queue_state", "day"),
    )

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    occasion: Mapped[str] = mapped_column(String(20), primary_key=True)
    bike: Mapped[bool] = mapped_column(Boolean, primary_key=True)
    body: Mapped[dict] = mapped_column(JSONB, nullable=False)
    planned_at: Mapped[datetime] = _now_column()
    state: Mapped[OutfitPlanState] = mapped_column(
        Enum(
            OutfitPlanState,
            name="outfit_plan_state",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=OutfitPlanState.PROJECTED,
        server_default=OutfitPlanState.PROJECTED.value,
    )
    queue_state: Mapped[OutfitPlanQueue] = mapped_column(
        Enum(
            OutfitPlanQueue,
            name="outfit_plan_queue",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=OutfitPlanQueue.NONE,
        server_default=OutfitPlanQueue.NONE.value,
    )
    queue_attempts: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    queue_note: Mapped[str | None] = mapped_column(Text)


class ClosetDayOverride(Base):
    """A per-date override of the weekly pattern (migration 0034). NULL in a
    field means "use the weekly pattern" for that field."""

    __tablename__ = "closet_day_overrides"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    occasion: Mapped[str | None] = mapped_column(String(20))
    bike: Mapped[bool | None] = mapped_column(Boolean)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class ClosetProfile(Base):
    """The owner's closet profile (migration 0014): one row, `id = 1`.

    Nothing here is dated. `weekly_occasions` and `weekly_bike` are seven
    entries, Monday first; the turn dates are `MM-DD`. `tag_budget` is the
    tag job's model calls per night; `plan_budget` (0035) the plan queue's;
    `plan_day` (0037) the weekday the week starts on (Monday 0, Sunday 6);
    `wears_before_wash` (0039) the wears each category takes before a piece
    reads dirty, keyed by category (a missing key means never by itself).
    """

    __tablename__ = "closet_profile"
    __table_args__ = (CheckConstraint("id = 1", name="closet_profile_single_row"),)

    id: Mapped[int] = mapped_column(
        SmallInteger, primary_key=True, autoincrement=False, default=1
    )
    sizes: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    coloring: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    build_fit: Mapped[str | None] = mapped_column(Text)
    style_words: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    dislikes: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    weekly_occasions: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    weekly_bike: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    spring_turn: Mapped[str] = mapped_column(
        String(5), nullable=False, default="04-25", server_default=text("'04-25'")
    )
    autumn_turn: Mapped[str] = mapped_column(
        String(5), nullable=False, default="10-25", server_default=text("'10-25'")
    )
    repeat_top_days: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=5, server_default="5"
    )
    repeat_outfit_weeks: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=3, server_default="3"
    )
    tag_budget: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=5, server_default="5"
    )
    plan_budget: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=4, server_default="4"
    )
    plan_day: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=6, server_default="6"
    )
    wears_before_wash: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    updated_at: Mapped[datetime] = _updated_column()


class GarmentDecision(Base):
    """A Review outcome for a garment (migration 0014; written from PR D)."""

    __tablename__ = "garment_decisions"
    __table_args__ = (
        Index("ix_garment_decisions_garment", "garment_id", "decided_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk()
    outcome: Mapped[GarmentOutcome] = _enum_column(
        GarmentOutcome, "garment_outcome", nullable=False
    )
    decided_on: Mapped[date] = mapped_column(Date, nullable=False)
    back_on: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _now_column()


class GarmentFeedback(Base):
    """A piece turned down (migration 0033, #551): a hard exclusion from the
    day's picks, never a tag edit. Day-scoped kinds carry a `day` and no
    occasion; `never_for_occasion` carries an occasion and no day."""

    __tablename__ = "garment_feedback"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'never_for_occasion' AND occasion IS NOT NULL AND day IS NULL)"
            " OR (kind <> 'never_for_occasion' AND day IS NOT NULL"
            " AND occasion IS NULL)",
            name="garment_feedback_scope",
        ),
        Index(
            "ux_garment_feedback_scope",
            "garment_id",
            "kind",
            text("coalesce(occasion, '')"),
            text("coalesce(day, '0001-01-01'::date)"),
            unique=True,
        ),
        Index("ix_garment_feedback_day", "day"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    garment_id: Mapped[uuid.UUID] = _garment_fk()
    kind: Mapped[GarmentFeedbackKind] = _enum_column(
        GarmentFeedbackKind, "garment_feedback_kind", nullable=False
    )
    occasion: Mapped[str | None] = mapped_column(String(20))
    day: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = _now_column()


class ClosetSetting(Base):
    """One key/value blob for the closet's jobs (migration 0014), the
    `tag.last_run`, `plan.last_run`, `opinion.last_run` and the forecast
    job's `weather.last_run`, each `{at, state, note?}`, read by
    `GET /api/closet/status`."""

    __tablename__ = "closet_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONB, nullable=False)
    updated_at: Mapped[datetime] = _updated_column()


# Intake (migration 0015, docs/planning/2026-11-10-intake-design.md).


class IntakeArea(str, enum.Enum):
    SHELF = "shelf"
    CLOSET = "closet"


class IntakePhotoState(str, enum.Enum):
    UPLOADED = "uploaded"
    READING = "reading"
    READ = "read"
    EMPTY = "empty"
    FAILED = "failed"


class IntakeEntryState(str, enum.Enum):
    READING = "reading"
    EXACT = "exact"
    PROBABLE = "probable"
    CHECK = "check"
    OWNED = "owned"
    READY = "ready"
    IGNORED = "ignored"
    TYPED = "typed"


def _state_column(enum_class: type[enum.Enum], name: str, default: str):
    return mapped_column(
        Enum(enum_class, name=name, values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        server_default=text(f"'{default}'"),
    )


def _sitting_fk():
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("intake_sittings.id", ondelete="CASCADE"),
        nullable=False,
    )


class IntakeSitting(Base):
    """One go at adding things: the photos taken and the entries read from
    them or typed in. `kind` is a registry key (`intake/kinds.py`), text so a
    new kind needs no migration; `step` is where the page left off."""

    __tablename__ = "intake_sittings"
    __table_args__ = (Index("ix_intake_sittings_area_updated", "area", "updated_at"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    area: Mapped[IntakeArea] = _enum_column(IntakeArea, "intake_area", nullable=False)
    kind: Mapped[str | None] = mapped_column(String(40))
    label: Mapped[str | None] = mapped_column(String(120))
    step: Mapped[str] = mapped_column(
        String(20), nullable=False, default="shoot", server_default="shoot"
    )
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


class IntakePhoto(Base):
    """A photo in a sitting. `reading_jpeg` is the downscaled copy sent to
    the model and is dropped once read; `thumb_webp` stays for the page."""

    __tablename__ = "intake_photos"
    __table_args__ = (Index("ix_intake_photos_sitting_state", "sitting_id", "state"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    sitting_id: Mapped[uuid.UUID] = _sitting_fk()
    state: Mapped[IntakePhotoState] = _state_column(
        IntakePhotoState, "intake_photo_state", "uploaded"
    )
    attempts: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    error: Mapped[str | None] = mapped_column(Text)
    filename: Mapped[str | None] = mapped_column(String(255))
    reading_jpeg: Mapped[bytes | None] = mapped_column(LargeBinary)
    thumb_webp: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    width: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    height: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


def photo_blobs_deferred(*keep: str) -> tuple:
    """Loader options for a read that needs a photo's metadata, not its image
    bytes (#943): `reading_jpeg` runs to 1-2 MB a photo. Name the blob a route
    does serve (`"thumb_webp"`) to leave it loaded. Per query rather than on
    the mapping, so no async lazy load can ever fire on an unloaded column."""
    return tuple(
        defer(getattr(IntakePhoto, name))
        for name in ("reading_jpeg", "thumb_webp")
        if name not in keep
    )


class IntakeEntry(Base):
    """One thing read from a photo or typed in. A garment entry points at
    the untagged garment its upload created and is deleted with it."""

    __tablename__ = "intake_entries"
    __table_args__ = (
        Index("ix_intake_entries_sitting", "sitting_id"),
        # SET NULL from intake_photos and CASCADE from garments.
        Index("ix_intake_entries_photo", "photo_id"),
        Index("ix_intake_entries_garment", "garment_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    sitting_id: Mapped[uuid.UUID] = _sitting_fk()
    photo_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("intake_photos.id", ondelete="SET NULL")
    )
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    state: Mapped[IntakeEntryState] = _state_column(
        IntakeEntryState, "intake_entry_state", "typed"
    )
    payload: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    candidates: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    chosen: Mapped[dict | None] = mapped_column(JSONB)
    garment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("garments.id", ondelete="CASCADE")
    )
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


class IntakeSetting(Base):
    """One key/value blob for intake's nightly job (migration 0015), the
    `closet_settings` shape: `nightly.last_run`, `{at, state, ok, expired,
    read, waiting, note}`, read by `GET /api/intake/status`."""

    __tablename__ = "intake_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONB, nullable=False)
    updated_at: Mapped[datetime] = _updated_column()


class LlmUsage(Base):
    """Model calls per Pacific day and model, so the reader knows what is
    left of the free allowance (`intake/budget.py`)."""

    __tablename__ = "llm_usage"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    model: Mapped[str] = mapped_column(String(80), primary_key=True)
    calls: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    exhausted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    updated_at: Mapped[datetime] = _updated_column()


class ComicIssue(Base):
    """One issue of a followed series, as the public issue pages show it.

    The Comic Vine fields are written only by `comic_issues.upsert_issues`;
    the marks (`owned`, `read`, `skipped`) only by `comics.sync_marks`. A row
    with a null `cv_id` is a stub: a book I hold or skipped that Comic Vine
    has not synced. The rows go with their series. `description` is cleaned
    paragraphs, never HTML.
    """

    __tablename__ = "comic_issues"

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


class ShelfList(Base):
    """A ranked, titled list of items (migration 0036), written by
    `shelf_lists.py`. Private until `is_public`; the public reads show only
    its public items, renumbered."""

    __tablename__ = "shelf_lists"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = _updated_column()


class ShelfListEntry(Base):
    """One item's place in a list. The rows go with the list or the item."""

    __tablename__ = "shelf_list_entries"
    __table_args__ = (
        UniqueConstraint("list_id", "position", name="shelf_list_entries_position"),
        # The item side of the cascade: deleting an item finds its entries.
        Index("ix_shelf_list_entries_item", "item_id"),
    )

    list_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("shelf_lists.id", ondelete="CASCADE"),
        primary_key=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("items.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200), nullable=True)


class SubmissionKind(str, enum.Enum):
    GAME = "game"
    COMIC = "comic"
    GUESTBOOK = "guestbook"


class SubmissionStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class PublicSubmission(Base):
    """A visitor's suggestion or guestbook note (migration 0041), held for
    moderation: nothing publishes until `status` is approved. `ip_hash` is the
    daily-salted visitor hash, never a raw address. `request_id` is the
    client's idempotency key, so a double-submit or a retry stores one row."""

    __tablename__ = "public_submissions"
    __table_args__ = (
        Index("ix_public_submissions_status_created", "status", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kind: Mapped[SubmissionKind] = _enum_column(
        SubmissionKind, "submission_kind", nullable=False
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    by_name: Mapped[str | None] = mapped_column(String(60), nullable=True)
    message: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[SubmissionStatus] = mapped_column(
        Enum(
            SubmissionStatus,
            name="submission_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=SubmissionStatus.PENDING,
        server_default=SubmissionStatus.PENDING.value,
    )
    ip_hash: Mapped[str] = mapped_column(String(32), nullable=False)
    request_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, unique=True
    )
    created_at: Mapped[datetime] = _now_column()
    decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


# --- The watch log (#1061, spike #934). --------------------------------------
#
# A title is a film or a show by its TMDB id; a watch is one sitting with it.
# `watch_log.py` is the only writer of both, and keeps a linked disc's
# playthroughs and rating in step (docs/planning/2026-12-14-watch-log-tables-plan.md).

WATCH_MEDIA_TYPES = ("movie", "tv")
WATCH_STATES = ("watching", "finished", "dropped")
WATCH_WHERE = ("disc", "prime", "hbo_max", "disney_plus", "other")


def _in_check(column: str, values: tuple[str, ...]) -> str:
    listed = ", ".join(f"'{value}'" for value in values)
    return f"{column} IN ({listed})"


class WatchTitle(Base):
    """A film or show in the watch log (migration 0045).

    Keyed by `(media_type, tmdb_id)`: TMDB's film and TV ids overlap. A film
    may link to the disc item on the shelf (`item_id`, unique, cleared when
    the item is deleted); a show never does, since TV is not an item type.
    `rating` is the one rating: for a linked film `watch_log.set_rating`
    writes it and the item's together. `seen_before` marks a title rated
    with no dated watch. `state` is a show's (watching, finished, dropped).
    `is_public` gates the public diary; a title linked to a private item is
    hidden whatever it says.
    """

    __tablename__ = "watch_titles"
    __table_args__ = (
        UniqueConstraint("media_type", "tmdb_id", name="ux_watch_titles_tmdb"),
        CheckConstraint(
            _in_check("media_type", WATCH_MEDIA_TYPES),
            name="watch_titles_media_type",
        ),
        CheckConstraint(
            "state IS NULL OR " + _in_check("state", WATCH_STATES),
            name="watch_titles_state",
        ),
        CheckConstraint(
            "rating IS NULL OR (rating >= 1 AND rating <= 10)",
            name="watch_titles_rating_range",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    media_type: Mapped[str] = mapped_column(String(5), nullable=False)
    tmdb_id: Mapped[int] = mapped_column(Integer, nullable=False)
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("items.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    title: Mapped[str] = mapped_column(Text, nullable=False)
    year: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    poster_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    snapshot: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    rating: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    seen_before: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    state: Mapped[str | None] = mapped_column(String(10), nullable=True)
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    snapshot_fetched_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


class Watch(Base):
    """One sitting with a title (migration 0045).

    `minutes_in` is null for a finished watch and the minutes reached for a
    stopped film; a title has at most one stopped watch
    (`ux_watches_one_open`), which the next finish closes. `season` and
    `episode` are a show's. `where_watched` and `note` are private.
    `playthrough_id` is the linked disc's run this watch is, so the two stay
    in step without matching dates. `watch_log.item_delete_run` deletes the
    watch with its run; the key only clears when the disc itself is deleted
    (its runs go with it), so deleting a disc never deletes watch history.
    """

    __tablename__ = "watches"
    __table_args__ = (
        Index(
            "ux_watches_one_open",
            "title_id",
            unique=True,
            postgresql_where=text("minutes_in IS NOT NULL"),
        ),
        Index("ix_watches_title_watched_on", "title_id", "watched_on"),
        CheckConstraint(
            "where_watched IS NULL OR " + _in_check("where_watched", WATCH_WHERE),
            name="watches_where_watched",
        ),
        CheckConstraint(
            "minutes_in IS NULL OR minutes_in > 0", name="watches_minutes_in_positive"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("watch_titles.id", ondelete="CASCADE"),
        nullable=False,
    )
    watched_on: Mapped[date] = mapped_column(Date, nullable=False)
    where_watched: Mapped[str | None] = mapped_column(String(12), nullable=True)
    minutes_in: Mapped[int | None] = mapped_column(Integer, nullable=True)
    season: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    episode: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    playthrough_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("playthroughs.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    created_at: Mapped[datetime] = _now_column()


# --- The public revision counter (#1008). ------------------------------------
#
# One row, bumped by triggers on every table GET /api/public/next and
# /pick-for-me read, so public_next_cache can tell "unchanged" with one
# primary-key read. The triggers are DDL attached to the metadata below, so a
# `create_all` test database has them too; migration 0043 holds the same SQL
# (test_public_revision.py asserts the two agree).

# Every table either body is built from. test_public_revision.py checks this
# against the tables the old xmin fingerprint covered, and writes to each.
PUBLIC_REVISION_TABLES = (
    "catalogue_runs",
    "comic_issues",
    "comic_volume_collects",
    "comic_volumes",
    "items",
    "play_sessions",
    "playthroughs",
    "recommendations",
)


class PublicRevision(Base):
    """The single counter row: `rev` moves whenever a covered table changes.

    `bumped_txid` makes the bump once per transaction: a bulk statement fires
    the row trigger once per row at commit, and only the first one writes.
    """

    __tablename__ = "public_revision"
    __table_args__ = (CheckConstraint("id = 1", name="ck_public_revision_single"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    rev: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    bumped_txid: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


# The bump. An upsert, so a missing row comes back instead of the bump
# silently doing nothing (the table is schema-qualified so a caller's
# search_path cannot redirect it). Never delete the row on purpose: rev would
# restart and could repeat a key a cache still holds.
# `WHERE bumped_txid IS DISTINCT FROM txid_current()` skips the second and
# later calls in one transaction.
PUBLIC_REVISION_FUNCTION = """
CREATE OR REPLACE FUNCTION public_revision_bump() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.public_revision (id, rev, bumped_txid)
    VALUES (1, 1, txid_current())
    ON CONFLICT (id) DO UPDATE
    SET rev = public_revision.rev + 1, bumped_txid = txid_current()
    WHERE public_revision.bumped_txid IS DISTINCT FROM txid_current();
    RETURN NULL;
END
$$
"""

PUBLIC_REVISION_SEED = (
    "INSERT INTO public_revision (id, rev) VALUES (1, 0) ON CONFLICT (id) DO NOTHING"
)


def public_revision_trigger_sql(table: str) -> tuple[str, str]:
    """The two triggers for one covered table.

    The row trigger is a deferrable constraint trigger, deferred to commit:
    the counter row is then locked only at the commit instant, so two
    transactions writing different covered tables never queue on it while they
    work. It fires with the data change's own commit, so a reader that sees
    revision N sees every row committed up to N. TRUNCATE cannot carry a row
    trigger, so it gets an immediate statement trigger (TRUNCATE holds an
    exclusive lock on its table anyway).
    """
    return (
        f"CREATE CONSTRAINT TRIGGER public_revision_row AFTER INSERT OR UPDATE "
        f"OR DELETE ON {table} DEFERRABLE INITIALLY DEFERRED "
        f"FOR EACH ROW EXECUTE FUNCTION public_revision_bump()",
        f"CREATE TRIGGER public_revision_truncate AFTER TRUNCATE ON {table} "
        f"FOR EACH STATEMENT EXECUTE FUNCTION public_revision_bump()",
    )


event.listen(Base.metadata, "after_create", DDL(PUBLIC_REVISION_FUNCTION))
event.listen(Base.metadata, "after_create", DDL(PUBLIC_REVISION_SEED))
for _table in PUBLIC_REVISION_TABLES:
    # Dropped first so a second create_all on the same database does not fail.
    for _name in ("public_revision_row", "public_revision_truncate"):
        event.listen(
            Base.metadata,
            "after_create",
            DDL(f"DROP TRIGGER IF EXISTS {_name} ON {_table}"),
        )
    for _sql in public_revision_trigger_sql(_table):
        event.listen(Base.metadata, "after_create", DDL(_sql))
# drop_all drops the tables, and their triggers with them; the function is
# the one object left behind.
event.listen(
    Base.metadata,
    "after_drop",
    DDL("DROP FUNCTION IF EXISTS public_revision_bump()"),
)
