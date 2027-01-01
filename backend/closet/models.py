"""The closet tables: garments, outfits, looks, trips, wears, plans and settings."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    REAL,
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
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from core.db_base import Base
from core.model_types import _enum_column, _now_column, _updated_column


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


class Garment(Base):
    """One piece of clothing (migration 0014), written by `closet/wardrobe/`
    and the tag job (`closet/tag.py`).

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
    # The formality scale this piece was tagged on (closet.tag.SCALE_VERSION);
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
    """A garment's photo as a WebP, long edge at most 800px (migration 0014,
    `closet/images.py`). The original is never kept.

    `cutout` (migration 0048, #850) is an optional background-free WebP
    (with alpha) of the same photo, and `cutout_state` says what it is:
    `none` (no cutout, the default), `ready` (served by `?variant=cutout`),
    `rejected` (made but not good enough) or `off` (the owner switched it
    off). Replacing the photo resets both."""

    __tablename__ = "garment_images"
    __table_args__ = (
        CheckConstraint(
            "cutout_state IN ('none', 'ready', 'rejected', 'off')",
            name="ck_garment_images_cutout_state",
        ),
        CheckConstraint(
            "cutout_state <> 'ready' OR cutout IS NOT NULL",
            name="ck_garment_images_cutout_ready_has_bytes",
        ),
    )

    garment_id: Mapped[uuid.UUID] = _garment_fk(primary_key=True)
    webp: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    width: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    height: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    # Deferred: ordinary reads of the photo must not pull the second blob.
    cutout: Mapped[bytes | None] = mapped_column(
        LargeBinary, nullable=True, deferred=True
    )
    cutout_state: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="none"
    )
    # Migration 0051 (#1253): mean luma (0..1) of the cutout's opaque pixels,
    # computed by the API; NULL until stored or backfilled. -1
    # (`UNMEASURABLE_LUMA`) marks a cutout that cannot be measured: filter with
    # >= 0 or read it through `cutout_luma_of`.
    cutout_luma: Mapped[float | None] = mapped_column(REAL, nullable=True)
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
        # queue_state (closet/today/).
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
    """A Review outcome for a garment (migration 0014; written from PR D), plus
    the `kept` a hand save writes when a `gone` garment comes back."""

    __tablename__ = "garment_decisions"
    __table_args__ = (
        CheckConstraint(
            "sold_price IS NULL OR (outcome = 'sold' AND sold_price > 0)",
            name="garment_decisions_sold_price",
        ),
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
    # What a sale brought back, USD (migration 0053): only on a `sold` row.
    sold_price: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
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
