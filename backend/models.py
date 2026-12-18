"""Database models for the media collection tracker."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    CHAR,
    DDL,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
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
    text,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import (
    Mapped,
    defer,
    mapped_column,
)

from closet.models import ClosetDayOverride as ClosetDayOverride
from closet.models import ClosetProfile as ClosetProfile
from closet.models import ClosetSetting as ClosetSetting
from closet.models import ClosetTrip as ClosetTrip
from closet.models import Garment as Garment
from closet.models import GarmentCategory as GarmentCategory
from closet.models import GarmentColorSource as GarmentColorSource
from closet.models import GarmentDecision as GarmentDecision
from closet.models import GarmentFeedback as GarmentFeedback
from closet.models import GarmentFeedbackKind as GarmentFeedbackKind
from closet.models import GarmentImage as GarmentImage
from closet.models import GarmentOutcome as GarmentOutcome
from closet.models import GarmentProduct as GarmentProduct
from closet.models import GarmentProductSource as GarmentProductSource
from closet.models import GarmentStatus as GarmentStatus
from closet.models import GarmentTagSource as GarmentTagSource
from closet.models import Look as Look
from closet.models import LookGarment as LookGarment
from closet.models import Outfit as Outfit
from closet.models import OutfitGarment as OutfitGarment
from closet.models import OutfitPlan as OutfitPlan
from closet.models import OutfitPlanQueue as OutfitPlanQueue
from closet.models import OutfitPlanState as OutfitPlanState
from closet.models import OutfitSource as OutfitSource
from closet.models import Wear as Wear
from comics.models import ComicIssue as ComicIssue
from comics.models import ComicVolume as ComicVolume
from comics.models import ComicVolumeCollect as ComicVolumeCollect
from core.db_base import Base as Base
from core.model_types import ComicShelfFormat as ComicShelfFormat
from core.model_types import FormatSource as FormatSource
from core.model_types import PhysicalFormat as PhysicalFormat
from core.model_types import _enum_column as _enum_column
from core.model_types import _now_column as _now_column
from core.model_types import _updated_column as _updated_column
from shelf.models import Completeness as Completeness
from shelf.models import Item as Item
from shelf.models import ItemStatus as ItemStatus
from shelf.models import ItemType as ItemType
from shelf.models import MovieDiscFormat as MovieDiscFormat
from shelf.models import OwnedFormat as OwnedFormat
from shelf.models import _fill_item_slug as _fill_item_slug
from shelf.models import _forget_pending_slugs as _forget_pending_slugs
from shelf.models import (
    _forget_pending_slugs_on_rollback as _forget_pending_slugs_on_rollback,
)

if TYPE_CHECKING:
    pass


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

    `shelf/playthroughs.py` is the only writer: the status route, create, bulk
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
# First-party page views from the public beacon (analytics/routes.py). No row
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


class WeatherSnapshot(Base):
    """One successful forecast fetch, whole (migration 0047, #826): `hours` is
    the list of `{starts_at, temp_f, precip_pct, wind_mph, short}` the fetch
    returned. Written and pruned only by the weather job; read by the replay
    of the re-plan threshold against recorded forecasts."""

    __tablename__ = "weather_snapshots"
    __table_args__ = (Index("ix_weather_snapshots_fetched_at", "fetched_at"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    gridpoint: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at: Mapped[datetime] = _now_column()
    hours: Mapped[list] = mapped_column(JSONB, nullable=False)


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


class ShelfList(Base):
    """A ranked, titled list of items (migration 0036), written by
    `shelf/lists.py`. Private until `is_public`; the public reads show only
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
    `is_public` gates the public diary and is false for a new title (#1153); a
    title linked to a private item is hidden whatever it says. A link to a
    private item, an unlink of one and the delete of one (the `Item`
    `before_delete` hook below) all leave the title private, so a film that
    was private never turns public when its link breaks.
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
        Boolean, nullable=False, default=False, server_default=text("true")
    )
    snapshot_fetched_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _updated_column()


class StreamingPool(Base):
    """A film or show on one of Joey's streaming services (migration 0049, #1068).

    Rebuilt weekly by `watching_pool.py` from TMDB discover (`flatrate`, US),
    keyed by `(media_type, tmdb_id)`. `services` lists the service keys whose
    discover result held the title this build. `snapshot` starts as the
    discover row's fields and gains the detail call's once it is fetched
    (`detail_fetched_at`; null means the title still waits for its detail).
    """

    __tablename__ = "streaming_pool"
    __table_args__ = (
        CheckConstraint(
            _in_check("media_type", WATCH_MEDIA_TYPES),
            name="streaming_pool_media_type",
        ),
    )

    media_type: Mapped[str] = mapped_column(String(5), primary_key=True)
    tmdb_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    snapshot: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    services: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    detail_fetched_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


WATCH_QUEUE_KINDS = ("carry", "new")
WATCH_QUEUE_STATUSES = ("open", "watched", "stopped", "swapped", "skipped")


class WatchQueueSlot(Base):
    """One entry of this week's Watching queue (migration 0050, #1069).

    Rebuilt weekly by `watching_queue.py`: three 60-minute slots in all, each
    entry using `slots_used` of them, in `position` order. `kind` is `carry` (a
    film stopped part-way or a show being watched) or `new` (from the streaming
    pool). A show's `season`/`episode`/`episodes` are the next episode and how
    many the slot takes. `services` come from the pool and are admin only,
    never public. `status` moves belong to the queue's UI (story 11).
    `title_id` clears when the log title is deleted.
    """

    __tablename__ = "watch_queue_slots"
    __table_args__ = (
        CheckConstraint(
            _in_check("kind", WATCH_QUEUE_KINDS), name="watch_queue_slots_kind"
        ),
        CheckConstraint(
            _in_check("media_type", WATCH_MEDIA_TYPES),
            name="watch_queue_slots_media_type",
        ),
        CheckConstraint(
            "slots_used >= 1 AND slots_used <= 3", name="watch_queue_slots_used"
        ),
        CheckConstraint(
            _in_check("status", WATCH_QUEUE_STATUSES), name="watch_queue_slots_status"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    position: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    kind: Mapped[str] = mapped_column(String(5), nullable=False)
    media_type: Mapped[str] = mapped_column(String(5), nullable=False)
    tmdb_id: Mapped[int] = mapped_column(Integer, nullable=False)
    title_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("watch_titles.id", ondelete="SET NULL"),
        nullable=True,
    )
    slots_used: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    season: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    episode: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    episodes: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    score: Mapped[float] = mapped_column(Float, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    services: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    snapshot: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    status: Mapped[str] = mapped_column(
        String(7), nullable=False, default="open", server_default="open"
    )
    built_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


@event.listens_for(Item, "before_delete")
def _keep_a_private_items_title_private(mapper, connection, target) -> None:
    """The DB's ON DELETE SET NULL unlinks a title without the ORM seeing it,
    and an unlinked public title shows on /api/public/watched (#1153). So a
    private item makes its title private in the same transaction, before the
    DELETE. Every ORM delete of an item runs this; a Core delete would not
    (tests/test_item_slugs.py fails on one). The UPDATE is Core, so a
    WatchTitle already loaded in this session keeps its stale `is_public`
    until it is refreshed or expired (the commit expires it)."""
    if not target.is_public:
        connection.execute(
            update(WatchTitle)
            .where(WatchTitle.item_id == target.id)
            .values(is_public=False)
        )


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
